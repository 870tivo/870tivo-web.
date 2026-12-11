import type { APIRoute } from 'astro';
import { supabaseAdmin } from '../../../../lib/supabase';
import { hasPermission } from '../../../../lib/auth';
import { recordAuditLog } from '../../../../lib/auditLog';

export const prerender = false;

const JSON_HEADERS = { 'Content-Type': 'application/json' };

/**
 * POST /api/admin/posts/delete
 * Elimina un artículo del Blog en Supabase.
 * REGLA ESTRICTA DE NEGOCIO: El artículo DEBE estar en estado 'borrador' o 'archivado'.
 * Si está en estado 'publicado', la solicitud es rechazada con código 400.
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

    const canDelete =
      Boolean(locals.isSuperAdmin) ||
      (await hasPermission(locals.user.id, 'publicaciones', 'delete'));

    if (!canDelete) {
      return new Response(
        JSON.stringify({
          success: false,
          error: 'Forbidden',
          message: 'Acceso denegado: No tienes permisos para eliminar artículos del Blog.',
        }),
        { status: 403, headers: JSON_HEADERS }
      );
    }

    const body = await request.json();
    const { slug } = body ?? {};

    if (!slug || typeof slug !== 'string' || !slug.trim()) {
      return new Response(
        JSON.stringify({ success: false, message: 'Se requiere el slug del artículo.' }),
        { status: 400, headers: JSON_HEADERS }
      );
    }

    const cleanSlug = slug.trim().toLowerCase();

    // 1. Consultar estado actual del artículo en Supabase
    const { data: existingPost, error: fetchError } = await supabaseAdmin
      .from('posts')
      .select('id, title, status')
      .eq('slug', cleanSlug)
      .maybeSingle();

    if (fetchError) {
      console.error('[delete.ts] Error al verificar estado del artículo:', fetchError);
      return new Response(
        JSON.stringify({ success: false, message: 'Error al consultar la base de datos.' }),
        { status: 500, headers: JSON_HEADERS }
      );
    }

    if (!existingPost) {
      return new Response(
        JSON.stringify({ success: false, message: 'No se encontró el artículo solicitado.' }),
        { status: 404, headers: JSON_HEADERS }
      );
    }

    // Si su estado es 'publicado', BLOQUEAR la eliminación
    if (existingPost.status === 'publicado' || (existingPost.status as string) === 'published') {
      return new Response(
        JSON.stringify({
          success: false,
          message: `El artículo «${existingPost.title}» está actualmente publicado en el Blog. Para eliminarlo, primero debes cambiar su estado a Borrador usando el interruptor.`,
        }),
        { status: 400, headers: JSON_HEADERS }
      );
    }

    // 2. Proceder con la eliminación en Supabase
    const { error: deleteError } = await supabaseAdmin
      .from('posts')
      .delete()
      .eq('slug', cleanSlug);

    if (deleteError) {
      console.error('[delete.ts] Error al eliminar artículo en Supabase:', deleteError);
      return new Response(
        JSON.stringify({ success: false, message: 'No se pudo eliminar el artículo de la base de datos.' }),
        { status: 500, headers: JSON_HEADERS }
      );
    }

    await recordAuditLog({
      userEmail: locals.user.email || 'Equipo Editorial',
      action: 'eliminó el artículo',
      target: `«${existingPost.title || cleanSlug}»`,
      entityType: 'post',
      details: { id: existingPost.id, slug: cleanSlug },
    });

    return new Response(
      JSON.stringify({
        success: true,
        message: `El borrador «${existingPost.title || cleanSlug}» ha sido eliminado definitivamente.`,
      }),
      { status: 200, headers: JSON_HEADERS }
    );
  } catch (err: any) {
    console.error('Error en /api/admin/posts/delete:', err);
    return new Response(
      JSON.stringify({ success: false, message: err?.message || 'Error del servidor al eliminar el artículo.' }),
      { status: 500, headers: JSON_HEADERS }
    );
  }
};
