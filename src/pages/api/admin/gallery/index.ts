import type { APIRoute } from 'astro';
import { supabaseAdmin } from '../../../../lib/supabase';
import { hasPermission } from '../../../../lib/auth';
import { recordAuditLog } from '../../../../lib/auditLog';
import { GALLERY_BUCKET, getGalleryImages } from '../../../../types/gallery';
import type { GalleryUpdate } from '../../../../types/database';
import { normalizeAuthorIds } from '../../../../lib/authorFormat';
import {
  fetchAuthorsMapForEntities,
  syncEntityAuthors,
  validateAndFetchAuthorsByIds,
} from '../../../../lib/authorsServer';
import {
  extractGalleryFiles,
  GalleryUploadError,
  getGalleryAuthenticatedUser,
  removeGalleryStorageUrls,
  validateAndUploadGalleryFiles,
} from '../../../../lib/galleryServer';

export const prerender = false;

const JSON_HEADERS = { 'Content-Type': 'application/json' };

/**
 * GET: Obtener listado de items de la galería
 */
export const GET: APIRoute = async (context) => {
  try {
    const user = await getGalleryAuthenticatedUser(context);
    if (!user?.id) {
      return new Response(
        JSON.stringify({ success: false, error: 'Unauthorized', message: 'No autenticado.' }),
        { status: 401, headers: JSON_HEADERS }
      );
    }

    const isSuperAdmin = Boolean((context.locals as any).isSuperAdmin);
    const canRead = isSuperAdmin || (await hasPermission(user.id, 'galeria', 'read'));
    if (!canRead) {
      return new Response(
        JSON.stringify({
          success: false,
          error: 'Forbidden',
          message: 'Acceso denegado: No tienes permisos para consultar la galería.',
        }),
        { status: 403, headers: JSON_HEADERS }
      );
    }

    const { data, error } = await supabaseAdmin
      .from('gallery')
      .select('*')
      .order('created_at', { ascending: false });

    if (error) throw error;

    const rows = data || [];
    const authorsMap = await fetchAuthorsMapForEntities(
      'gallery_authors',
      'gallery_id',
      rows.map((r) => r.id)
    );

    const hydratedItems = rows.map((row) => {
      const authors = authorsMap.get(row.id) || [];
      return {
        ...row,
        authors,
        author_ids: authors.map((a) => a.id),
      };
    });

    return new Response(JSON.stringify({ success: true, items: hydratedItems }), {
      status: 200,
      headers: JSON_HEADERS,
    });
  } catch (err: any) {
    return new Response(
      JSON.stringify({ success: false, message: err?.message || 'Error al obtener la galería' }),
      { status: 500, headers: JSON_HEADERS }
    );
  }
};

/**
 * POST: Crear una nueva obra en la galería con una o múltiples imágenes.
 */
export const POST: APIRoute = async (context) => {
  const { request } = context;
  let uploadedStoragePaths: string[] = [];

  try {
    const user = await getGalleryAuthenticatedUser(context);
    if (!user?.id) {
      return new Response(
        JSON.stringify({ success: false, message: 'No autenticado.' }),
        { status: 401, headers: JSON_HEADERS }
      );
    }

    const isSuperAdmin = Boolean((context.locals as any).isSuperAdmin);
    const canCreate = isSuperAdmin || (await hasPermission(user.id, 'galeria', 'create'));
    if (!canCreate) {
      return new Response(
        JSON.stringify({ success: false, message: 'No tienes permisos para crear obras en la galería.' }),
        { status: 403, headers: JSON_HEADERS }
      );
    }

    const canToggle = isSuperAdmin || (await hasPermission(user.id, 'galeria', 'toggle_visibility'));

    const formData = await request.formData();
    const files = extractGalleryFiles(formData);
    const title = ((formData.get('title') as string) || '').trim();
    const description = ((formData.get('description') as string) || '').trim() || null;
    const category = ((formData.get('category') as string) || '').trim() || 'general';
    const status = ((formData.get('status') as string) || '').trim() || 'borrador';
    const rawAuthorIdsEntries = formData
      .getAll('author_ids')
      .filter((entry): entry is string => typeof entry === 'string' && entry.trim().length > 0);
    const rawAuthorIdsInput =
      rawAuthorIdsEntries.length > 1
        ? rawAuthorIdsEntries
        : rawAuthorIdsEntries[0] ?? undefined;
    const rawSingleAuthorId = formData.get('author_id');

    const normalizedAuthors = normalizeAuthorIds(rawAuthorIdsInput, rawSingleAuthorId);
    if (normalizedAuthors.invalid.length > 0) {
      return new Response(
        JSON.stringify({
          success: false,
          message: 'Uno o más identificadores de autor no tienen formato UUID válido.',
        }),
        { status: 400, headers: JSON_HEADERS }
      );
    }

    const authorCheck = await validateAndFetchAuthorsByIds(normalizedAuthors.ids);
    if (!authorCheck.valid) {
      return new Response(
        JSON.stringify({ success: false, message: authorCheck.message }),
        { status: 400, headers: JSON_HEADERS }
      );
    }
    const resolvedIds = normalizedAuthors.ids;
    const resolvedAuthors = authorCheck.authors;

    if (!title) {
      return new Response(
        JSON.stringify({ success: false, message: 'El título de la obra es obligatorio.' }),
        { status: 400, headers: JSON_HEADERS }
      );
    }

    if (!['publicado', 'borrador'].includes(status)) {
      return new Response(
        JSON.stringify({ success: false, message: 'Estado inválido. Debe ser "publicado" o "borrador".' }),
        { status: 400, headers: JSON_HEADERS }
      );
    }

    if (status === 'publicado' && !canToggle) {
      await recordAuditLog({
        userEmail: user.email || 'Equipo Galería',
        action: 'intentó publicar obra sin permiso',
        target: `«${title}»`,
        entityType: 'gallery',
        details: { requestedStatus: status },
      });
      return new Response(
        JSON.stringify({
          success: false,
          error: 'Forbidden',
          message: 'Acceso denegado: No tienes permisos para publicar obras en la galería. Guárdala como borrador en espera de aprobación.',
        }),
        { status: 403, headers: JSON_HEADERS }
      );
    }

    const { urls, storagePaths } = await validateAndUploadGalleryFiles(files);
    uploadedStoragePaths = storagePaths;

    const { data: insertedItem, error: insertError } = await supabaseAdmin
      .from('gallery')
      .insert({
        title,
        description,
        image_url: urls[0],
        images: urls,
        category,
        status: status as 'publicado' | 'borrador',
      })
      .select()
      .single();

    if (insertError) {
      if (uploadedStoragePaths.length > 0) {
        await supabaseAdmin.storage.from(GALLERY_BUCKET).remove(uploadedStoragePaths);
      }
      console.error('Error insertando en gallery:', insertError);
      throw new Error(`Error al registrar la obra: ${insertError.message}`);
    }

    if (resolvedIds.length > 0) {
      try {
        await syncEntityAuthors('gallery_authors', 'gallery_id', insertedItem.id, resolvedIds);
      } catch (bridgeErr: any) {
        await supabaseAdmin.from('gallery').delete().eq('id', insertedItem.id);
        if (uploadedStoragePaths.length > 0) {
          await supabaseAdmin.storage.from(GALLERY_BUCKET).remove(uploadedStoragePaths);
        }
        throw new GalleryUploadError(
          bridgeErr?.message || 'Error al asociar los autores de la obra.',
          500
        );
      }
    }

    await recordAuditLog({
      userEmail: user.email || 'Equipo Galería',
      action: status === 'publicado' ? 'publicó la obra' : 'añadió la obra',
      target: `«${insertedItem.title}»`,
      entityType: 'gallery',
      details: {
        id: insertedItem.id,
        category: insertedItem.category,
        status: insertedItem.status,
        imageCount: urls.length,
        authorIds: resolvedIds,
      },
    });

    return new Response(
      JSON.stringify({
        success: true,
        message: canToggle
          ? 'Obra registrada exitosamente.'
          : 'Obra guardada como borrador en espera de aprobación.',
        item: {
          ...insertedItem,
          author_ids: resolvedIds,
          authors: resolvedAuthors,
        },
      }),
      { status: 201, headers: JSON_HEADERS }
    );
  } catch (err: any) {
    const statusCode = err instanceof GalleryUploadError ? err.status : 500;
    console.error('Error en POST /api/admin/gallery:', err);
    return new Response(
      JSON.stringify({ success: false, message: err?.message || 'Error interno del servidor.' }),
      { status: statusCode, headers: JSON_HEADERS }
    );
  }
};

/**
 * DELETE: Eliminar una obra de la galería y todas sus imágenes en Supabase Storage.
 */
export const DELETE: APIRoute = async (context) => {
  const { request } = context;
  try {
    const user = await getGalleryAuthenticatedUser(context);
    if (!user?.id) {
      return new Response(
        JSON.stringify({ success: false, message: 'No autenticado.' }),
        { status: 401, headers: JSON_HEADERS }
      );
    }

    const isSuperAdmin = Boolean((context.locals as any).isSuperAdmin);
    const canDelete = isSuperAdmin || (await hasPermission(user.id, 'galeria', 'delete'));
    if (!canDelete) {
      return new Response(
        JSON.stringify({ success: false, message: 'No tienes permisos para eliminar obras de la galería.' }),
        { status: 403, headers: JSON_HEADERS }
      );
    }

    let id: string | null = null;
    const url = new URL(request.url);
    if (url.searchParams.has('id')) {
      id = url.searchParams.get('id');
    }

    if (!id) {
      try {
        const body = await request.json();
        if (body && typeof body.id === 'string') {
          id = body.id;
        }
      } catch {
        // Sin body JSON
      }
    }

    if (!id || typeof id !== 'string' || !id.trim()) {
      return new Response(
        JSON.stringify({ success: false, message: 'El ID de la obra es obligatorio.' }),
        { status: 400, headers: JSON_HEADERS }
      );
    }
    id = id.trim();

    const { data: existingItem, error: fetchError } = await supabaseAdmin
      .from('gallery')
      .select('id, title, image_url, images')
      .eq('id', id)
      .single();

    if (fetchError || !existingItem) {
      return new Response(
        JSON.stringify({ success: false, message: 'La obra especificada no existe.' }),
        { status: 404, headers: JSON_HEADERS }
      );
    }

    const { error: deleteError } = await supabaseAdmin
      .from('gallery')
      .delete()
      .eq('id', id);

    if (deleteError) {
      console.error('Error eliminando de gallery:', deleteError);
      throw new Error(`Error al eliminar la obra: ${deleteError.message}`);
    }

    await removeGalleryStorageUrls(getGalleryImages(existingItem));

    await recordAuditLog({
      userEmail: user.email || 'Equipo Galería',
      action: 'eliminó la obra',
      target: `«${existingItem.title}»`,
      entityType: 'gallery',
      details: { id: existingItem.id },
    });

    return new Response(
      JSON.stringify({ success: true, message: 'Obra eliminada exitosamente.' }),
      { status: 200, headers: JSON_HEADERS }
    );
  } catch (err: any) {
    console.error('Error en DELETE /api/admin/gallery:', err);
    return new Response(
      JSON.stringify({ success: false, message: err?.message || 'Error interno del servidor.' }),
      { status: 500, headers: JSON_HEADERS }
    );
  }
};

/**
 * PATCH: Actualizar metadatos/imágenes de una obra o alternar su estado (publicado / borrador).
 */
export const PATCH: APIRoute = async (context) => {
  const { request } = context;
  try {
    const user = await getGalleryAuthenticatedUser(context);
    if (!user?.id) {
      return new Response(
        JSON.stringify({ success: false, message: 'No autenticado.' }),
        { status: 401, headers: JSON_HEADERS }
      );
    }

    let body: {
      id?: string;
      status?: string;
      title?: string;
      description?: string;
      category?: string;
      images?: string[];
      author_ids?: string[];
      author_id?: string | null;
    };

    try {
      body = await request.json();
    } catch {
      return new Response(
        JSON.stringify({ success: false, message: 'Cuerpo de solicitud inválido.' }),
        { status: 400, headers: JSON_HEADERS }
      );
    }

    const { id, status, title, description, category, images, author_ids, author_id } = body;
    if (!id) {
      return new Response(
        JSON.stringify({ success: false, message: 'El ID de la obra es requerido.' }),
        { status: 400, headers: JSON_HEADERS }
      );
    }

    const hasAuthorUpdate = author_ids !== undefined || author_id !== undefined;

    const isStatusOnly =
      status !== undefined &&
      title === undefined &&
      description === undefined &&
      category === undefined &&
      images === undefined &&
      !hasAuthorUpdate;

    const isSuperAdmin = Boolean((context.locals as any).isSuperAdmin);
    const canToggle = isSuperAdmin || (await hasPermission(user.id, 'galeria', 'toggle_visibility'));
    const canUpdate = isSuperAdmin || (await hasPermission(user.id, 'galeria', 'update'));

    if (isStatusOnly && !canToggle) {
      await recordAuditLog({
        userEmail: user.email || 'Equipo Galería',
        action: 'intentó cambiar visibilidad de obra sin permiso',
        target: `ID ${id}`,
        entityType: 'gallery',
        details: { id, requestedStatus: status ?? null },
      });
      return new Response(
        JSON.stringify({
          success: false,
          error: 'Forbidden',
          message: 'Acceso denegado: No tienes permisos para aprobar o cambiar la visibilidad de obras en la galería.',
        }),
        { status: 403, headers: JSON_HEADERS }
      );
    }

    if (!isStatusOnly && !canUpdate) {
      return new Response(
        JSON.stringify({
          success: false,
          error: 'Forbidden',
          message: 'No tienes permisos para modificar obras de la galería.',
        }),
        { status: 403, headers: JSON_HEADERS }
      );
    }

    const updates: GalleryUpdate = {};

    if (status !== undefined) {
      if (status !== 'publicado' && status !== 'borrador') {
        return new Response(
          JSON.stringify({ success: false, message: 'Estado inválido.' }),
          { status: 400, headers: JSON_HEADERS }
        );
      }

      if (!canToggle) {
        const { data: existingItem, error: fetchErr } = await supabaseAdmin
          .from('gallery')
          .select('id, title, status')
          .eq('id', id)
          .maybeSingle();

        if (fetchErr || !existingItem) {
          return new Response(
            JSON.stringify({ success: false, message: 'La obra especificada no existe.' }),
            { status: 404, headers: JSON_HEADERS }
          );
        }

        if (status !== existingItem.status) {
          await recordAuditLog({
            userEmail: user.email || 'Equipo Galería',
            action: 'intentó cambiar visibilidad de obra sin permiso',
            target: `«${existingItem.title}»`,
            entityType: 'gallery',
            details: { id, currentStatus: existingItem.status, requestedStatus: status },
          });
          return new Response(
            JSON.stringify({
              success: false,
              error: 'Forbidden',
              message: 'Acceso denegado: No tienes permisos para cambiar el estado de publicación de obras.',
            }),
            { status: 403, headers: JSON_HEADERS }
          );
        }
      }

      updates.status = status;
    }

    if (title !== undefined && title.trim()) updates.title = title.trim();
    if (description !== undefined) updates.description = description.trim() || null;
    if (category !== undefined) updates.category = category.trim() || 'general';

    if (images !== undefined) {
      if (!Array.isArray(images)) {
        return new Response(
          JSON.stringify({ success: false, message: 'El campo images debe ser un arreglo de URLs.' }),
          { status: 400, headers: JSON_HEADERS }
        );
      }

      const cleanImages = images
        .map((u) => (typeof u === 'string' ? u.trim() : ''))
        .filter(Boolean);

      if (cleanImages.length === 0) {
        return new Response(
          JSON.stringify({ success: false, message: 'La obra debe conservar al menos una imagen.' }),
          { status: 400, headers: JSON_HEADERS }
        );
      }

      updates.images = cleanImages;
      updates.image_url = cleanImages[0];
    }

    let resolvedIds: string[] = [];
    if (hasAuthorUpdate) {
      const normalizedAuthors = normalizeAuthorIds(author_ids, author_id);
      if (normalizedAuthors.invalid.length > 0) {
        return new Response(
          JSON.stringify({
            success: false,
            message: 'Uno o más identificadores de autor no tienen formato UUID válido.',
          }),
          { status: 400, headers: JSON_HEADERS }
        );
      }

      const authorCheck = await validateAndFetchAuthorsByIds(normalizedAuthors.ids);
      if (!authorCheck.valid) {
        return new Response(
          JSON.stringify({ success: false, message: authorCheck.message }),
          { status: 400, headers: JSON_HEADERS }
        );
      }
      resolvedIds = normalizedAuthors.ids;
    }

    if (Object.keys(updates).length === 0 && !hasAuthorUpdate) {
      return new Response(
        JSON.stringify({ success: false, message: 'No se enviaron campos para actualizar.' }),
        { status: 400, headers: JSON_HEADERS }
      );
    }

    let updatedItem: any;
    if (Object.keys(updates).length > 0) {
      const { data, error } = await supabaseAdmin
        .from('gallery')
        .update(updates)
        .eq('id', id)
        .select()
        .single();

      if (error || !data) {
        console.error('Error actualizando obra en gallery:', error);
        throw new Error(`Error al actualizar obra: ${error?.message || 'Obra no encontrada'}`);
      }
      updatedItem = data;
    } else {
      const { data, error } = await supabaseAdmin
        .from('gallery')
        .select('*')
        .eq('id', id)
        .maybeSingle();

      if (error || !data) {
        return new Response(
          JSON.stringify({ success: false, message: 'La obra especificada no existe.' }),
          { status: 404, headers: JSON_HEADERS }
        );
      }
      updatedItem = data;
    }

    if (hasAuthorUpdate) {
      await syncEntityAuthors('gallery_authors', 'gallery_id', updatedItem.id, resolvedIds);
    }

    const authorsMap = await fetchAuthorsMapForEntities('gallery_authors', 'gallery_id', [updatedItem.id]);
    const hydratedAuthors = authorsMap.get(updatedItem.id) || [];

    await recordAuditLog({
      userEmail: user.email || 'Equipo Galería',
      action: isStatusOnly
        ? status === 'publicado'
          ? 'publicó la obra'
          : 'pasó a borrador la obra'
        : 'actualizó la obra',
      target: `«${updatedItem.title}»`,
      entityType: 'gallery',
      details: {
        id: updatedItem.id,
        updates,
        ...(hasAuthorUpdate ? { authorIds: resolvedIds } : {}),
      },
    });

    return new Response(
      JSON.stringify({
        success: true,
        message: 'Obra actualizada exitosamente.',
        item: {
          ...updatedItem,
          author_ids: hydratedAuthors.map((a) => a.id),
          authors: hydratedAuthors,
        },
      }),
      { status: 200, headers: JSON_HEADERS }
    );
  } catch (err: any) {
    console.error('Error en PATCH /api/admin/gallery:', err);
    return new Response(
      JSON.stringify({ success: false, message: err?.message || 'Error interno del servidor.' }),
      { status: 500, headers: JSON_HEADERS }
    );
  }
};
