import type { APIRoute } from 'astro';
import { supabaseAdmin } from '../../../../lib/supabase';
import { hasPermission } from '../../../../lib/auth';
import { calculateReadingTime } from '../../../../lib/customPosts';
import { notifySubscribersOnPublish } from '../../../../lib/newsletter';
import { recordAuditLog } from '../../../../lib/auditLog';
import { formatAuthorsList, normalizeAuthorIds } from '../../../../lib/authorFormat';
import { syncEntityAuthors, validateAndFetchAuthorsByIds } from '../../../../lib/authorsServer';

export const prerender = false;

const JSON_HEADERS = { 'Content-Type': 'application/json' };

function normalizeSlug(raw: string): string {
  return raw
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '');
}

/**
 * POST /api/admin/posts/save
 * Crea o actualiza un artículo del Blog en Supabase con control RBAC
 * y notificación única de newsletter al publicar por primera vez.
 */
export const POST: APIRoute = async ({ request, locals }) => {
  try {
    if (!locals.user?.id) {
      return new Response(
        JSON.stringify({
          success: false,
          error: 'Unauthorized',
          message: 'No autorizado. Se requiere iniciar sesión.',
        }),
        { status: 401, headers: JSON_HEADERS }
      );
    }

    const body = await request.json();
    const {
      slug,
      title,
      subtitle,
      badge,
      author,
      author_id,
      author_ids,
      authorSocial,
      heroImage,
      content,
      status,
    } = body ?? {};

    if (!title || typeof title !== 'string' || !title.trim()) {
      return new Response(
        JSON.stringify({ success: false, message: 'El título del artículo es obligatorio.' }),
        { status: 400, headers: JSON_HEADERS }
      );
    }

    const cleanTitle = title.trim();
    const rawSlug = typeof slug === 'string' && slug.trim().length > 0 ? slug : cleanTitle;
    const finalSlug = normalizeSlug(rawSlug);

    if (!finalSlug) {
      return new Response(
        JSON.stringify({ success: false, message: 'No se pudo generar un slug válido para el artículo.' }),
        { status: 400, headers: JSON_HEADERS }
      );
    }

    const postStatus: 'publicado' | 'borrador' | 'archivado' =
      status === 'publicado' ? 'publicado' : status === 'archivado' ? 'archivado' : 'borrador';

    // Consultar si ya existe en Supabase para determinar permiso (create vs update) y estado de newsletter
    const { data: existingPost, error: existingError } = await supabaseAdmin
      .from('posts')
      .select('id, status, newsletter_sent_at')
      .eq('slug', finalSlug)
      .maybeSingle();

    if (existingError) {
      console.error('[save.ts] Error al consultar artículo existente en Supabase:', existingError);
      return new Response(
        JSON.stringify({ success: false, message: 'Error al consultar el artículo en la base de datos.' }),
        { status: 500, headers: JSON_HEADERS }
      );
    }

    const isUpdate = Boolean(existingPost?.id);
    const requiredAction = isUpdate ? 'update' : 'create';

    const canSave =
      Boolean(locals.isSuperAdmin) ||
      (await hasPermission(locals.user.id, 'publicaciones', requiredAction));

    if (!canSave) {
      return new Response(
        JSON.stringify({
          success: false,
          error: 'Forbidden',
          message: isUpdate
            ? 'Acceso denegado: No tienes permisos para editar artículos del Blog.'
            : 'Acceso denegado: No tienes permisos para crear artículos en el Blog.',
        }),
        { status: 403, headers: JSON_HEADERS }
      );
    }

    const canPublish =
      Boolean(locals.isSuperAdmin) ||
      (await hasPermission(locals.user.id, 'publicaciones', 'toggle_visibility'));

    // Regla editorial: ningún artículo nuevo ni borrador/archivado puede pasar directo a 'publicado' desde save.ts.
    // La publicación se autoriza exclusivamente desde /api/admin/posts/toggle-visibility en la tabla principal.
    if (postStatus === 'publicado' && existingPost?.status !== 'publicado') {
      await recordAuditLog({
        userEmail: locals.user.email || 'Usuario',
        action: 'intentó publicar artículo directamente sin usar aprobación',
        target: `«${cleanTitle}»`,
        entityType: 'post',
        details: { slug: finalSlug, requestedStatus: postStatus },
      });
      return new Response(
        JSON.stringify({
          success: false,
          error: 'Forbidden',
          message:
            'Flujo editorial: los artículos nuevos o en borrador deben guardarse primero como borrador y publicarse desde la tabla principal.',
        }),
        { status: 403, headers: JSON_HEADERS }
      );
    }

    // Impedir que un usuario sin permiso toggle_visibility oculte o archive un artículo ya publicado
    if (!canPublish && existingPost?.status === 'publicado' && postStatus !== 'publicado') {
      await recordAuditLog({
        userEmail: locals.user.email || 'Usuario',
        action: 'intentó ocultar o archivar artículo publicado sin permiso',
        target: `«${cleanTitle}»`,
        entityType: 'post',
        details: { slug: finalSlug, currentStatus: existingPost.status, requestedStatus: postStatus },
      });
      return new Response(
        JSON.stringify({
          success: false,
          error: 'Forbidden',
          message:
            'Acceso denegado: No tienes permisos para cambiar la visibilidad de un artículo publicado.',
        }),
        { status: 403, headers: JSON_HEADERS }
      );
    }

    const cleanSubtitle = typeof subtitle === 'string' && subtitle.trim() ? subtitle.trim() : null;
    const cleanCategory = (typeof badge === 'string' && badge.trim() ? badge.trim() : 'EDITORIAL').toUpperCase();
    const cleanAuthorSocial =
      typeof authorSocial === 'string' && authorSocial.trim() ? authorSocial.trim() : null;
    const cleanCoverImage =
      typeof heroImage === 'string' && heroImage.trim() ? heroImage.trim() : null;
    const cleanContent = typeof content === 'string' ? content : '';
    const readTime = calculateReadingTime(cleanContent);
    const nowIso = new Date().toISOString();

    // Resolver y validar múltiples autores (con fallback a author_id o nombre legacy)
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

    let resolvedIds = normalizedAuthors.ids;
    if (resolvedIds.length === 0 && author_ids === undefined && typeof author === 'string' && author.trim()) {
      const { data: legacyAuthor } = await supabaseAdmin
        .from('authors')
        .select('id')
        .ilike('name', author.trim())
        .maybeSingle();
      if (legacyAuthor?.id) {
        resolvedIds = [legacyAuthor.id];
      }
    }

    if (resolvedIds.length === 0) {
      return new Response(
        JSON.stringify({
          success: false,
          message: 'Debes seleccionar al menos un autor para esta publicación.',
        }),
        { status: 400, headers: JSON_HEADERS }
      );
    }

    const authorCheck = await validateAndFetchAuthorsByIds(resolvedIds);
    if (!authorCheck.valid) {
      return new Response(
        JSON.stringify({ success: false, message: authorCheck.message }),
        { status: 400, headers: JSON_HEADERS }
      );
    }

    const resolvedAuthors = authorCheck.authors;
    const primaryAuthor = resolvedAuthors[0];
    const cleanAuthor = formatAuthorsList(resolvedAuthors, 'Redactor 870tivo');
    const resolvedAuthorSocial = cleanAuthorSocial || primaryAuthor.social_url || null;

    const postPayload: {
      slug: string;
      title: string;
      subtitle: string | null;
      category: string;
      author: string;
      author_id?: string;
      author_social_url: string | null;
      cover_image: string | null;
      content: string;
      status: 'publicado' | 'borrador' | 'archivado';
      read_time: string;
      updated_at: string;
    } = {
      slug: finalSlug,
      title: cleanTitle,
      subtitle: cleanSubtitle,
      category: cleanCategory,
      author: cleanAuthor,
      author_social_url: resolvedAuthorSocial,
      cover_image: cleanCoverImage,
      content: cleanContent,
      status: postStatus,
      read_time: readTime,
      updated_at: nowIso,
    };

    // posts.author_id referencia al usuario autenticado (users), nunca a public.authors
    if (!isUpdate) {
      postPayload.author_id = locals.user.id;
    }

    const { data: savedPost, error: upsertError } = await supabaseAdmin
      .from('posts')
      .upsert(postPayload, { onConflict: 'slug' })
      .select('*')
      .single();

    if (upsertError || !savedPost) {
      console.error('[save.ts] Error al guardar artículo en Supabase:', upsertError);
      return new Response(
        JSON.stringify({
          success: false,
          message: upsertError?.message || 'Error al guardar el artículo en Supabase.',
        }),
        { status: 500, headers: JSON_HEADERS }
      );
    }

    try {
      await syncEntityAuthors('post_authors', 'post_id', savedPost.id, resolvedIds);
    } catch (bridgeErr: any) {
      console.error('[save.ts] Error sincronizando post_authors:', bridgeErr);
      return new Response(
        JSON.stringify({
          success: false,
          message: bridgeErr?.message || 'Error al asociar los autores del artículo.',
        }),
        { status: 500, headers: JSON_HEADERS }
      );
    }

    // Disparar newsletter únicamente la primera vez que el artículo pasa a 'publicado'
    if (postStatus === 'publicado' && !savedPost.newsletter_sent_at) {
      try {
        const notifyResult = await notifySubscribersOnPublish({
          title: savedPost.title,
          slug: savedPost.slug,
          subtitle: savedPost.subtitle,
          category: savedPost.category,
          author: savedPost.author,
          authors: resolvedAuthors.map((a) => a.name),
          coverImage: savedPost.cover_image,
        });

        if (notifyResult.success) {
          const sentAt = new Date().toISOString();
          const { error: markSentError } = await supabaseAdmin
            .from('posts')
            .update({ newsletter_sent_at: sentAt })
            .eq('slug', savedPost.slug);

          if (markSentError) {
            console.error('[save.ts] Error al registrar newsletter_sent_at:', markSentError);
          } else {
            savedPost.newsletter_sent_at = sentAt;
          }
        }
      } catch (notifyErr) {
        console.error('[save.ts] Error al despachar notificaciones:', notifyErr);
      }
    }

    const auditAction =
      postStatus === 'publicado'
        ? 'publicó el artículo'
        : postStatus === 'archivado'
          ? 'archivó el artículo'
          : isUpdate
            ? 'actualizó el borrador'
            : 'creó el borrador';

    await recordAuditLog({
      userEmail: locals.user.email || savedPost.author || 'Equipo Editorial',
      action: auditAction,
      target: `«${savedPost.title}»`,
      entityType: 'post',
      details: {
        slug: savedPost.slug,
        status: postStatus,
        category: savedPost.category,
        authorIds: resolvedIds,
      },
    });

    const successMessage =
      postStatus === 'publicado'
        ? `Cambios guardados en «${savedPost.title}».`
        : postStatus === 'archivado'
          ? `«${savedPost.title}» archivado correctamente.`
          : canPublish
            ? `Borrador de «${savedPost.title}» guardado correctamente.`
            : `Borrador guardado. Quedó en espera de aprobación para ser publicado.`;

    return new Response(
      JSON.stringify({
        success: true,
        message: successMessage,
        post: {
          ...savedPost,
          author_ids: resolvedIds,
          authors: resolvedAuthors,
        },
        status: postStatus,
      }),
      { status: 200, headers: JSON_HEADERS }
    );
  } catch (err: any) {
    console.error('[save.ts] Error al guardar artículo:', err);
    return new Response(
      JSON.stringify({ success: false, message: err?.message || 'Error del servidor al guardar el artículo.' }),
      { status: 500, headers: JSON_HEADERS }
    );
  }
};
