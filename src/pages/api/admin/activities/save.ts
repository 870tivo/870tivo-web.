/**
 * src/pages/api/admin/activities/save.ts
 * Endpoint para crear o actualizar actividades culturales en Supabase.
 * Aplica flujo editorial Borrador primero (consistente con Blog),
 * validaciones estrictas de campos/metadatos, manejo de zona horaria Colombia (UTC-5),
 * control RBAC y bitácora de auditoría.
 */
import type { APIRoute } from 'astro';
import { supabaseAdmin } from '../../../../lib/supabase';
import { hasPermission } from '../../../../lib/auth';
import { recordAuditLog } from '../../../../lib/auditLog';
import type { ActivityCategory, Json } from '../../../../types/database';
import { normalizeAuthorIds } from '../../../../lib/authorFormat';
import {
  RESERVED_ACTIVITY_SLUGS,
  isMissingSchemaError,
  sanitizeSpecificCategoryName,
  slugifyActivityCategory,
} from '../../../../lib/activityCategories';
import {
  fetchAuthorsMapForEntities,
  syncEntityAuthors,
  validateAndFetchAuthorsByIds,
} from '../../../../lib/authorsServer';

export const prerender = false;

const JSON_HEADERS = { 'Content-Type': 'application/json' };

const VALID_CATEGORIES: ActivityCategory[] = [
  'ciclos-cine',
  'club-lectura',
  'talleres',
  'encuentros',
];

const VALID_TALLER_LEVELS = new Set(['Todos', 'Principiante', 'Intermedio', 'Avanzado']);

function sanitizeSlug(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 80);
}

/**
 * Parsea event_date asegurando que fechas tipo datetime-local sin offset
 * se interpreten en hora oficial de Colombia (America/Bogota, UTC-05:00)
 * para evitar desfases de +5h en servidores UTC (Vercel).
 */
function parseColombiaEventDate(raw: unknown): Date | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const hasExplicitTz = /(?:[zZ]|[+-]\d{2}:?\d{2})$/.test(trimmed);
  const candidate =
    !hasExplicitTz && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?$/.test(trimmed)
      ? `${trimmed}-05:00`
      : trimmed;

  const parsed = new Date(candidate);
  return isNaN(parsed.getTime()) ? null : parsed;
}

function isValidHttpOrRelativeUrl(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) return true;
  if (trimmed.startsWith('/')) return !trimmed.startsWith('//');
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function isValidHttpUrl(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) return true;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function parseOptionalInt(
  raw: unknown,
  label: string,
  min: number,
  max: number
): { value?: number; error?: string } {
  if (raw === undefined || raw === null || raw === '') return {};
  const num = typeof raw === 'number' ? raw : Number(String(raw).trim());
  if (!Number.isInteger(num) || num < min || num > max) {
    return { error: `${label} debe ser un número entero entre ${min} y ${max}.` };
  }
  return { value: num };
}

function sanitizeOptionalText(raw: unknown, maxLen = 400): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  return trimmed.slice(0, maxLen);
}

function buildValidatedMetadata(
  category: ActivityCategory,
  rawMeta: unknown
): { metadata?: Record<string, Json | undefined>; error?: string } {
  const src =
    rawMeta && typeof rawMeta === 'object' && !Array.isArray(rawMeta)
      ? (rawMeta as Record<string, unknown>)
      : {};

  if (category === 'ciclos-cine') {
    const year = parseOptionalInt(src.release_year, 'El año de estreno', 1888, 2100);
    if (year.error) return { error: year.error };

    const duration = parseOptionalInt(src.duration_min, 'La duración (minutos)', 1, 1000);
    if (duration.error) return { error: duration.error };

    const trailerUrl = sanitizeOptionalText(src.trailer_url, 500);
    if (trailerUrl && !isValidHttpUrl(trailerUrl)) {
      return { error: 'El enlace al tráiler debe ser una URL válida (https://...).' };
    }

    const out: Record<string, Json | undefined> = {};
    const director = sanitizeOptionalText(src.director, 160);
    const country = sanitizeOptionalText(src.country, 120);
    if (director) out.director = director;
    if (year.value !== undefined) out.release_year = year.value;
    if (duration.value !== undefined) out.duration_min = duration.value;
    if (country) out.country = country;
    if (trailerUrl) out.trailer_url = trailerUrl;
    return { metadata: out };
  }

  if (category === 'club-lectura') {
    const out: Record<string, Json | undefined> = {};
    const bookTitle = sanitizeOptionalText(src.book_title, 200);
    const bookAuthor = sanitizeOptionalText(src.book_author, 160);
    const assignedReadings = sanitizeOptionalText(src.assigned_readings, 400);
    if (bookTitle) out.book_title = bookTitle;
    if (bookAuthor) out.book_author = bookAuthor;
    if (assignedReadings) out.assigned_readings = assignedReadings;
    return { metadata: out };
  }

  if (category === 'talleres') {
    const capacity = parseOptionalInt(src.capacity, 'El aforo / cupos máximos', 1, 10000);
    if (capacity.error) return { error: capacity.error };

    const rawLevel = sanitizeOptionalText(src.level, 60) || 'Todos';
    const level = VALID_TALLER_LEVELS.has(rawLevel) ? rawLevel : 'Todos';

    const out: Record<string, Json | undefined> = { level };
    const facilitator = sanitizeOptionalText(src.facilitator, 160);
    const materials = sanitizeOptionalText(src.materials, 500);
    if (facilitator) out.facilitator = facilitator;
    if (capacity.value !== undefined) out.capacity = capacity.value;
    if (materials) out.materials = materials;
    return { metadata: out };
  }

  // encuentros
  const out: Record<string, Json | undefined> = {};
  const guests = sanitizeOptionalText(src.guests, 300);
  const eventFormat = sanitizeOptionalText(src.event_format, 300);
  if (guests) out.guests = guests;
  if (eventFormat) out.event_format = eventFormat;
  return { metadata: out };
}

export const POST: APIRoute = async (context) => {
  try {
    const user = (context.locals as any).user;
    if (!user?.id) {
      return new Response(
        JSON.stringify({ success: false, message: 'Sesión no válida o no autorizada.' }),
        { status: 401, headers: JSON_HEADERS }
      );
    }

    const body = await context.request.json();
    const {
      id,
      title,
      slug,
      category,
      specific_category,
      event_date,
      location,
      cover_url,
      description,
      content,
      tags,
      author_ids,
      author_id,
      status,
      is_published,
      metadata,
    } = body ?? {};

    const isUpdate = Boolean(id && typeof id === 'string' && id.trim());
    const allowed =
      Boolean((context.locals as any).isSuperAdmin) ||
      (await hasPermission(user.id, 'actividades', isUpdate ? 'update' : 'create'));

    if (!allowed) {
      return new Response(
        JSON.stringify({
          success: false,
          error: 'Forbidden',
          message: isUpdate
            ? 'No tienes permisos para actualizar actividades.'
            : 'No tienes permisos para crear actividades.',
        }),
        { status: 403, headers: JSON_HEADERS }
      );
    }

    const canToggle =
      Boolean((context.locals as any).isSuperAdmin) ||
      (await hasPermission(user.id, 'actividades', 'toggle_visibility'));

    // 1. Validaciones requeridas
    if (!title || typeof title !== 'string' || !title.trim()) {
      return new Response(
        JSON.stringify({ success: false, message: 'El título de la actividad es obligatorio.' }),
        { status: 400, headers: JSON_HEADERS }
      );
    }

    if (!category || !VALID_CATEGORIES.includes(category as ActivityCategory)) {
      return new Response(
        JSON.stringify({
          success: false,
          message: `Categoría inválida (${category}). Debe ser una de: ${VALID_CATEGORIES.join(', ')}.`,
        }),
        { status: 400, headers: JSON_HEADERS }
      );
    }

    if (!event_date) {
      return new Response(
        JSON.stringify({ success: false, message: 'La fecha y hora del evento son obligatorias.' }),
        { status: 400, headers: JSON_HEADERS }
      );
    }

    const parsedDate = parseColombiaEventDate(event_date);
    if (!parsedDate) {
      return new Response(
        JSON.stringify({ success: false, message: 'El formato de fecha y hora no es válido.' }),
        { status: 400, headers: JSON_HEADERS }
      );
    }

    const cleanLocation = typeof location === 'string' ? location.trim() : '';
    if (!cleanLocation) {
      return new Response(
        JSON.stringify({ success: false, message: 'El lugar o ubicación del evento es obligatorio.' }),
        { status: 400, headers: JSON_HEADERS }
      );
    }

    const cleanCoverUrl = typeof cover_url === 'string' ? cover_url.trim() : '';
    if (cleanCoverUrl && !isValidHttpOrRelativeUrl(cleanCoverUrl)) {
      return new Response(
        JSON.stringify({
          success: false,
          message: 'La URL de portada no es válida. Usa una URL https:// o sube una imagen.',
        }),
        { status: 400, headers: JSON_HEADERS }
      );
    }

    const metaValidation = buildValidatedMetadata(category as ActivityCategory, metadata);
    if (metaValidation.error) {
      return new Response(
        JSON.stringify({ success: false, message: metaValidation.error }),
        { status: 400, headers: JSON_HEADERS }
      );
    }

    const hasAuthorUpdate = author_ids !== undefined || author_id !== undefined;
    let resolvedAuthorIds: string[] = [];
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
      resolvedAuthorIds = normalizedAuthors.ids;
    }

    // 2. Generar / Sanitizar slug y categoría específica
    const cleanTitle = title.trim();
    let finalSlug = typeof slug === 'string' && slug.trim() ? sanitizeSlug(slug) : sanitizeSlug(cleanTitle);
    if (!finalSlug) {
      finalSlug = `actividad-${Date.now()}`;
    }

    if (RESERVED_ACTIVITY_SLUGS.has(finalSlug)) {
      return new Response(
        JSON.stringify({
          success: false,
          message: `El slug «/${finalSlug}» está reservado para una sección principal de Actividades. Elige uno distinto.`,
        }),
        { status: 400, headers: JSON_HEADERS }
      );
    }

    const cleanSpecificCategory = sanitizeSpecificCategoryName(specific_category);

    // 3. Resolver estado solicitado
    const requestedStatus: 'publicado' | 'borrador' | 'archivado' =
      status === 'publicado'
        ? 'publicado'
        : status === 'archivado'
          ? 'archivado'
          : status === 'borrador'
            ? 'borrador'
            : is_published === true
              ? 'publicado'
              : 'borrador';

    const requestedPublished =
      requestedStatus === 'publicado' || (status === undefined && is_published === true);

    // 4. Tags limpios (sin duplicados ni vacíos)
    let finalTags: string[] = [];
    if (Array.isArray(tags)) {
      finalTags = Array.from(
        new Set(tags.map((t) => String(t).replace(/#/g, '').trim()).filter(Boolean))
      ).slice(0, 20);
    } else if (typeof tags === 'string') {
      finalTags = Array.from(
        new Set(
          tags
            .split(',')
            .map((t) => t.replace(/#/g, '').trim())
            .filter(Boolean)
        )
      ).slice(0, 20);
    }

    // 5. Flujo editorial obligatorio (Borrador primero, consistente con Blog)
    if (isUpdate) {
      const targetId = String(id).trim();
      const { data: existingAct, error: fetchActErr } = await supabaseAdmin
        .from('activities')
        .select('id, title, slug, status, is_published')
        .eq('id', targetId)
        .maybeSingle();

      if (fetchActErr || !existingAct) {
        return new Response(
          JSON.stringify({ success: false, message: 'La actividad especificada no existe.' }),
          { status: 404, headers: JSON_HEADERS }
        );
      }

      const wasPublished = existingAct.status === 'publicado' && Boolean(existingAct.is_published);

      // Ninguna actividad en borrador o archivada puede promoverse directo a publicado desde save.ts
      if (!wasPublished && (requestedStatus === 'publicado' || requestedPublished)) {
        await recordAuditLog({
          userEmail: user.email || 'Equipo Editorial',
          action: 'intentó publicar actividad directamente sin usar aprobación',
          target: `«${cleanTitle}»`,
          entityType: 'activity',
          details: { id: existingAct.id, currentStatus: existingAct.status, requestedStatus },
        });
        return new Response(
          JSON.stringify({
            success: false,
            error: 'Forbidden',
            message:
              'Flujo editorial: las actividades en borrador o archivadas deben publicarse desde la tabla principal.',
          }),
          { status: 403, headers: JSON_HEADERS }
        );
      }

      let finalStatus: 'publicado' | 'borrador' | 'archivado' = requestedStatus;
      let finalIsPublished = finalStatus === 'publicado';

      // Un usuario sin permiso toggle_visibility no puede ocultar ni archivar una actividad ya publicada
      if (!canToggle && wasPublished) {
        const tryingToUnpublish =
          (status !== undefined && status !== 'publicado') ||
          (is_published !== undefined && is_published === false);

        if (tryingToUnpublish) {
          await recordAuditLog({
            userEmail: user.email || 'Equipo Editorial',
            action: 'intentó cambiar visibilidad de actividad sin permiso',
            target: `«${existingAct.title}»`,
            entityType: 'activity',
            details: {
              id: existingAct.id,
              currentStatus: existingAct.status,
              requestedStatus: status ?? null,
              requestedPublished: is_published ?? null,
            },
          });
          return new Response(
            JSON.stringify({
              success: false,
              error: 'Forbidden',
              message:
                'Acceso denegado: No tienes permisos para cambiar el estado de visibilidad de una actividad publicada.',
            }),
            { status: 403, headers: JSON_HEADERS }
          );
        }

        // Preservar estado publicado si solo editó contenido/datos
        finalStatus = 'publicado';
        finalIsPublished = true;
      }

      // Verificar unicidad de slug si cambió
      if (finalSlug !== existingAct.slug) {
        const { data: slugConflict } = await supabaseAdmin
          .from('activities')
          .select('id')
          .eq('slug', finalSlug)
          .neq('id', targetId)
          .maybeSingle();

        if (slugConflict) {
          return new Response(
            JSON.stringify({
              success: false,
              message: `El slug «/${finalSlug}» ya está en uso por otra actividad. Elige uno distinto.`,
            }),
            { status: 409, headers: JSON_HEADERS }
          );
        }
      }

      const payload = {
        title: cleanTitle,
        slug: finalSlug,
        category: category as ActivityCategory,
        specific_category: cleanSpecificCategory,
        event_date: parsedDate.toISOString(),
        location: cleanLocation,
        cover_url: cleanCoverUrl || null,
        description: typeof description === 'string' && description.trim() ? description.trim() : null,
        content: typeof content === 'string' && content.trim() ? content.trim() : null,
        tags: finalTags,
        status: finalStatus,
        is_published: finalIsPublished,
        metadata: (metaValidation.metadata ?? {}) as Json,
        updated_at: new Date().toISOString(),
      };

      let { data: updated, error: updateError } = await supabaseAdmin
        .from('activities')
        .update(payload)
        .eq('id', targetId)
        .select()
        .single();

      if (updateError && isMissingSchemaError(updateError)) {
        const { specific_category: _omit, ...fallbackPayload } = payload;
        const fallbackMetadata: Record<string, Json | undefined> = {
          ...(metaValidation.metadata ?? {}),
          ...(cleanSpecificCategory ? { specific_category: cleanSpecificCategory } : {}),
        };
        const retry = await supabaseAdmin
          .from('activities')
          .update({ ...fallbackPayload, metadata: fallbackMetadata as Json })
          .eq('id', targetId)
          .select()
          .single();
        updated = retry.data;
        updateError = retry.error;
      }

      if (updateError || !updated) {
        console.error('Error al actualizar actividad en Supabase:', updateError);
        return new Response(
          JSON.stringify({
            success: false,
            message: `Error al actualizar: ${updateError?.message || 'Error desconocido'}`,
          }),
          { status: 500, headers: JSON_HEADERS }
        );
      }

      if (cleanSpecificCategory) {
        const subcatSlug = slugifyActivityCategory(cleanSpecificCategory);
        if (subcatSlug) {
          const { error: catSyncErr } = await supabaseAdmin
            .from('activity_categories')
            .upsert(
              {
                activity_type: category as ActivityCategory,
                name: cleanSpecificCategory,
                slug: subcatSlug,
              },
              { onConflict: 'activity_type,slug' }
            );
          if (catSyncErr && !isMissingSchemaError(catSyncErr)) {
            console.warn('[activities/save] Aviso al sincronizar activity_categories:', catSyncErr.message);
          }
        }
      }

      if (hasAuthorUpdate) {
        await syncEntityAuthors('activity_authors', 'activity_id', updated.id, resolvedAuthorIds);
      }

      const authorsMap = await fetchAuthorsMapForEntities('activity_authors', 'activity_id', [updated.id]);
      const hydratedAuthors = authorsMap.get(updated.id) || [];

      const auditAction =
        finalStatus === 'archivado'
          ? 'archivó la actividad'
          : finalStatus === 'borrador' && wasPublished
            ? 'pasó a borrador la actividad'
            : 'actualizó la actividad';

      await recordAuditLog({
        userEmail: user.email || 'Equipo Editorial',
        action: auditAction,
        target: `«${updated.title}»`,
        entityType: 'activity',
        details: {
          id: updated.id,
          slug: updated.slug,
          category: updated.category,
          specific_category: updated.specific_category ?? cleanSpecificCategory ?? null,
          status: updated.status,
          ...(hasAuthorUpdate ? { authorIds: resolvedAuthorIds } : {}),
        },
      });

      const successMessage =
        finalStatus === 'archivado'
          ? `«${updated.title}» archivada correctamente.`
          : finalStatus === 'borrador' && wasPublished
            ? `«${updated.title}» pasada a borrador correctamente.`
            : `Cambios guardados en «${updated.title}».`;

      return new Response(
        JSON.stringify({
          success: true,
          message: successMessage,
          activity: {
            ...updated,
            author_ids: hydratedAuthors.map((a) => a.id),
            authors: hydratedAuthors,
          },
        }),
        { status: 200, headers: JSON_HEADERS }
      );
    }

    // MODO CREACIÓN — Flujo Borrador primero (bloquea 403 si intentan crear directo como publicado)
    if (requestedStatus === 'publicado' || requestedPublished) {
      await recordAuditLog({
        userEmail: user.email || 'Equipo Editorial',
        action: 'intentó publicar actividad directamente al crear',
        target: `«${cleanTitle}»`,
        entityType: 'activity',
        details: { requestedStatus, is_published: requestedPublished },
      });
      return new Response(
        JSON.stringify({
          success: false,
          error: 'Forbidden',
          message:
            'Flujo editorial: las actividades nuevas deben guardarse primero como borrador y publicarse desde la tabla principal.',
        }),
        { status: 403, headers: JSON_HEADERS }
      );
    }

    const createStatus: 'borrador' | 'archivado' =
      requestedStatus === 'archivado' ? 'archivado' : 'borrador';

    // Verificar unicidad de slug en creación
    const { data: existingSlug } = await supabaseAdmin
      .from('activities')
      .select('id')
      .eq('slug', finalSlug)
      .maybeSingle();

    if (existingSlug) {
      finalSlug = `${finalSlug}-${Date.now().toString().slice(-4)}`;
    }

    const insertPayload = {
      title: cleanTitle,
      slug: finalSlug,
      category: category as ActivityCategory,
      specific_category: cleanSpecificCategory,
      event_date: parsedDate.toISOString(),
      location: cleanLocation,
      cover_url: cleanCoverUrl || null,
      description: typeof description === 'string' && description.trim() ? description.trim() : null,
      content: typeof content === 'string' && content.trim() ? content.trim() : null,
      tags: finalTags,
      status: createStatus,
      is_published: false,
      metadata: (metaValidation.metadata ?? {}) as Json,
      updated_at: new Date().toISOString(),
    };

    let { data: inserted, error: insertError } = await supabaseAdmin
      .from('activities')
      .insert(insertPayload)
      .select()
      .single();

    if (insertError && isMissingSchemaError(insertError)) {
      const { specific_category: _omit, ...fallbackInsertPayload } = insertPayload;
      const fallbackMetadata: Record<string, Json | undefined> = {
        ...(metaValidation.metadata ?? {}),
        ...(cleanSpecificCategory ? { specific_category: cleanSpecificCategory } : {}),
      };
      const retry = await supabaseAdmin
        .from('activities')
        .insert({ ...fallbackInsertPayload, metadata: fallbackMetadata as Json })
        .select()
        .single();
      inserted = retry.data;
      insertError = retry.error;
    }

    if (insertError || !inserted) {
      console.error('Error al insertar actividad en Supabase:', insertError);
      return new Response(
        JSON.stringify({
          success: false,
          message: `Error al crear: ${insertError?.message || 'Error desconocido'}`,
        }),
        { status: 500, headers: JSON_HEADERS }
      );
    }

    if (cleanSpecificCategory) {
      const subcatSlug = slugifyActivityCategory(cleanSpecificCategory);
      if (subcatSlug) {
        const { error: catSyncErr } = await supabaseAdmin
          .from('activity_categories')
          .upsert(
            {
              activity_type: category as ActivityCategory,
              name: cleanSpecificCategory,
              slug: subcatSlug,
            },
            { onConflict: 'activity_type,slug' }
          );
        if (catSyncErr && !isMissingSchemaError(catSyncErr)) {
          console.warn('[activities/save] Aviso al sincronizar activity_categories:', catSyncErr.message);
        }
      }
    }

    if (resolvedAuthorIds.length > 0) {
      try {
        await syncEntityAuthors('activity_authors', 'activity_id', inserted.id, resolvedAuthorIds);
      } catch (bridgeErr: any) {
        await supabaseAdmin.from('activities').delete().eq('id', inserted.id);
        return new Response(
          JSON.stringify({
            success: false,
            message: bridgeErr?.message || 'Error al asociar los autores de la actividad.',
          }),
          { status: 500, headers: JSON_HEADERS }
        );
      }
    }

    const authorsMap = await fetchAuthorsMapForEntities('activity_authors', 'activity_id', [inserted.id]);
    const hydratedAuthors = authorsMap.get(inserted.id) || [];

    await recordAuditLog({
      userEmail: user.email || 'Equipo Editorial',
      action: createStatus === 'archivado' ? 'creó actividad archivada' : 'creó el borrador de actividad',
      target: `«${inserted.title}»`,
      entityType: 'activity',
      details: {
        id: inserted.id,
        slug: inserted.slug,
        category: inserted.category,
        specific_category: inserted.specific_category ?? cleanSpecificCategory ?? null,
        status: inserted.status,
        authorIds: resolvedAuthorIds,
      },
    });

    const createMessage =
      createStatus === 'archivado'
        ? `Actividad «${inserted.title}» guardada en archivo.`
        : canToggle
          ? `Borrador de «${inserted.title}» creado. Publícalo desde la tabla cuando esté listo.`
          : `Borrador de «${inserted.title}» guardado en espera de aprobación.`;

    return new Response(
      JSON.stringify({
        success: true,
        message: createMessage,
        activity: {
          ...inserted,
          author_ids: hydratedAuthors.map((a) => a.id),
          authors: hydratedAuthors,
        },
      }),
      { status: 201, headers: JSON_HEADERS }
    );
  } catch (err: any) {
    console.error('Error en /api/admin/activities/save:', err);
    return new Response(
      JSON.stringify({ success: false, message: err?.message || 'Error del servidor al procesar la actividad.' }),
      { status: 500, headers: JSON_HEADERS }
    );
  }
};
