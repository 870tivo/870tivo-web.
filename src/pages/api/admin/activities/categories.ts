import type { APIRoute } from 'astro';
import { supabaseAdmin } from '../../../../lib/supabase';
import { hasPermission } from '../../../../lib/auth';
import { recordAuditLog } from '../../../../lib/auditLog';
import {
  ACTIVITY_TYPE_SLUGS,
  DEFAULT_ACTIVITY_SUBCATEGORIES,
  isMissingSchemaError,
  isValidActivityType,
  sanitizeSpecificCategoryName,
  slugifyActivityCategory,
} from '../../../../lib/activityCategories';
import type { ActivityCategory } from '../../../../types/database';

export const prerender = false;

const JSON_HEADERS = { 'Content-Type': 'application/json' };

function buildFallbackList(filterType?: ActivityCategory | null) {
  const types = filterType ? [filterType] : [...ACTIVITY_TYPE_SLUGS];
  return types.flatMap((activity_type) =>
    DEFAULT_ACTIVITY_SUBCATEGORIES[activity_type].map((name) => {
      const slug = slugifyActivityCategory(name);
      return {
        id: `default-${activity_type}-${slug}`,
        activity_type,
        name,
        slug,
      };
    })
  );
}

/**
 * GET /api/admin/activities/categories
 * Lista categorías específicas de actividades (opcionalmente filtradas por ?activity_type=...).
 */
export const GET: APIRoute = async ({ url, locals }) => {
  try {
    const user = (locals as any).user;
    if (!user?.id) {
      return new Response(
        JSON.stringify({
          success: false,
          error: 'Unauthorized',
          message: 'Sesión no válida o no autorizada.',
          categories: [],
        }),
        { status: 401, headers: JSON_HEADERS }
      );
    }

    const canRead =
      Boolean((locals as any).isSuperAdmin) ||
      (await hasPermission(user.id, 'actividades', 'read')) ||
      (await hasPermission(user.id, 'actividades', 'create')) ||
      (await hasPermission(user.id, 'actividades', 'update'));

    if (!canRead) {
      return new Response(
        JSON.stringify({
          success: false,
          error: 'Forbidden',
          message: 'No tienes permisos para consultar categorías de actividades.',
          categories: [],
        }),
        { status: 403, headers: JSON_HEADERS }
      );
    }

    const rawType = (url.searchParams.get('activity_type') || '').trim().toLowerCase();
    const filterType: ActivityCategory | null = isValidActivityType(rawType) ? rawType : null;

    let query = supabaseAdmin
      .from('activity_categories')
      .select('id, activity_type, name, slug, created_at')
      .order('name', { ascending: true });

    if (filterType) {
      query = query.eq('activity_type', filterType);
    }

    const { data, error } = await query;

    if (error) {
      if (isMissingSchemaError(error)) {
        return new Response(
          JSON.stringify({
            success: true,
            categories: buildFallbackList(filterType),
            fallback: true,
          }),
          { status: 200, headers: JSON_HEADERS }
        );
      }
      throw error;
    }

    return new Response(
      JSON.stringify({ success: true, categories: data || [] }),
      { status: 200, headers: JSON_HEADERS }
    );
  } catch (err: any) {
    console.error('[GET /api/admin/activities/categories]:', err);
    return new Response(
      JSON.stringify({
        success: false,
        message: err?.message || 'Error al obtener categorías de actividades.',
        categories: [],
      }),
      { status: 500, headers: JSON_HEADERS }
    );
  }
};

/**
 * POST /api/admin/activities/categories
 * Crea una nueva categoría específica asociada a una Actividad principal,
 * evitando duplicados por (activity_type, slug).
 */
export const POST: APIRoute = async ({ request, locals }) => {
  try {
    const user = (locals as any).user;
    if (!user?.id) {
      return new Response(
        JSON.stringify({
          success: false,
          error: 'Unauthorized',
          message: 'Sesión no válida o no autorizada.',
        }),
        { status: 401, headers: JSON_HEADERS }
      );
    }

    const canCreateCategory =
      Boolean((locals as any).isSuperAdmin) ||
      (await hasPermission(user.id, 'actividades', 'create')) ||
      (await hasPermission(user.id, 'actividades', 'update'));

    if (!canCreateCategory) {
      return new Response(
        JSON.stringify({
          success: false,
          error: 'Forbidden',
          message: 'No tienes permisos para crear categorías de actividades.',
        }),
        { status: 403, headers: JSON_HEADERS }
      );
    }

    const body = await request.json().catch(() => ({}));
    const rawType = String(body?.activity_type || '').trim().toLowerCase();
    if (!isValidActivityType(rawType)) {
      return new Response(
        JSON.stringify({
          success: false,
          message: `Tipo de actividad inválido (${rawType}). Debe ser uno de: ${ACTIVITY_TYPE_SLUGS.join(', ')}.`,
        }),
        { status: 400, headers: JSON_HEADERS }
      );
    }

    const cleanName = sanitizeSpecificCategoryName(body?.name);
    if (!cleanName || cleanName.length < 2) {
      return new Response(
        JSON.stringify({
          success: false,
          message: 'El nombre de la categoría específica debe tener al menos 2 caracteres.',
        }),
        { status: 400, headers: JSON_HEADERS }
      );
    }

    const slug = slugifyActivityCategory(cleanName);
    if (!slug) {
      return new Response(
        JSON.stringify({
          success: false,
          message: 'El nombre de la categoría específica no contiene caracteres válidos.',
        }),
        { status: 400, headers: JSON_HEADERS }
      );
    }

    // Verificar duplicado por (activity_type, slug)
    const { data: existing, error: searchError } = await supabaseAdmin
      .from('activity_categories')
      .select('id, activity_type, name, slug, created_at')
      .eq('activity_type', rawType)
      .eq('slug', slug)
      .maybeSingle();

    if (searchError && !isMissingSchemaError(searchError)) {
      console.warn('[POST /api/admin/activities/categories] Error buscando duplicado:', searchError.message);
    }

    if (searchError && isMissingSchemaError(searchError)) {
      return new Response(
        JSON.stringify({
          success: true,
          category: { id: `local-${slug}`, activity_type: rawType, name: cleanName, slug },
          pendingMigration: true,
          message:
            'Categoría agregada en sesión. Ejecuta supabase/add-activity-subcategories.sql para persistir el catálogo.',
        }),
        { status: 201, headers: JSON_HEADERS }
      );
    }

    if (existing) {
      return new Response(
        JSON.stringify({
          success: true,
          category: existing,
          alreadyExists: true,
          message: `La categoría «${existing.name}» ya existe en esta actividad.`,
        }),
        { status: 200, headers: JSON_HEADERS }
      );
    }

    const { data: inserted, error: insertError } = await supabaseAdmin
      .from('activity_categories')
      .insert({
        activity_type: rawType,
        name: cleanName,
        slug,
      })
      .select('id, activity_type, name, slug, created_at')
      .single();

    if (insertError) {
      if (insertError.code === '23505') {
        const { data: duplicate } = await supabaseAdmin
          .from('activity_categories')
          .select('id, activity_type, name, slug, created_at')
          .eq('activity_type', rawType)
          .eq('slug', slug)
          .maybeSingle();

        if (duplicate) {
          return new Response(
            JSON.stringify({
              success: true,
              category: duplicate,
              alreadyExists: true,
              message: `La categoría «${duplicate.name}» ya existe en esta actividad.`,
            }),
            { status: 200, headers: JSON_HEADERS }
          );
        }
      }

      if (isMissingSchemaError(insertError)) {
        return new Response(
          JSON.stringify({
            success: true,
            category: { id: `local-${slug}`, activity_type: rawType, name: cleanName, slug },
            pendingMigration: true,
            message:
              'Categoría agregada en sesión. Ejecuta supabase/add-activity-subcategories.sql para persistir el catálogo.',
          }),
          { status: 201, headers: JSON_HEADERS }
        );
      }

      throw insertError;
    }

    await recordAuditLog({
      userEmail: user.email || 'Equipo Editorial',
      action: 'creó categoría específica de actividad',
      target: `«${inserted.name}» (${rawType})`,
      entityType: 'activity',
      details: { id: inserted.id, activity_type: rawType, slug: inserted.slug },
    });

    return new Response(
      JSON.stringify({
        success: true,
        category: inserted,
        message: `Categoría «${inserted.name}» creada correctamente.`,
      }),
      { status: 201, headers: JSON_HEADERS }
    );
  } catch (err: any) {
    console.error('[POST /api/admin/activities/categories]:', err);
    return new Response(
      JSON.stringify({
        success: false,
        message: err?.message || 'Error al guardar la categoría específica.',
      }),
      { status: 500, headers: JSON_HEADERS }
    );
  }
};

