/**
 * src/pages/api/admin/activities/delete.ts
 * Endpoint para eliminar una actividad (solo si está en borrador o archivada)
 * y limpiar su afiche de Supabase Storage.
 */
import type { APIRoute } from 'astro';
import { supabaseAdmin } from '../../../../lib/supabase';
import { hasPermission } from '../../../../lib/auth';
import { deleteActivityCover } from '../../../../lib/supabase-storage';
import { recordAuditLog } from '../../../../lib/auditLog';

export const prerender = false;

const JSON_HEADERS = { 'Content-Type': 'application/json' };

export const DELETE: APIRoute = async (context) => {
  try {
    const user = (context.locals as any).user;
    if (!user?.id) {
      return new Response(
        JSON.stringify({ success: false, message: 'Sesión no válida o no autorizada.' }),
        { status: 401, headers: JSON_HEADERS }
      );
    }

    const canDelete =
      Boolean((context.locals as any).isSuperAdmin) ||
      (await hasPermission(user.id, 'actividades', 'delete'));

    if (!canDelete) {
      return new Response(
        JSON.stringify({
          success: false,
          error: 'Forbidden',
          message: 'No tienes permisos para eliminar actividades.',
        }),
        { status: 403, headers: JSON_HEADERS }
      );
    }

    const body = await context.request.json();
    const { id, slug, cover_url } = body ?? {};

    if ((!id || typeof id !== 'string') && (!slug || typeof slug !== 'string')) {
      return new Response(
        JSON.stringify({ success: false, message: 'Se requiere el ID o slug de la actividad a eliminar.' }),
        { status: 400, headers: JSON_HEADERS }
      );
    }

    // 1. Verificar existencia y estado antes de eliminar
    let query = supabaseAdmin
      .from('activities')
      .select('id, title, slug, cover_url, status, is_published');
    if (id && typeof id === 'string' && id.trim()) {
      query = query.eq('id', id.trim());
    } else if (slug && typeof slug === 'string' && slug.trim()) {
      query = query.eq('slug', slug.trim());
    }

    const { data: existingActivity, error: fetchError } = await query.maybeSingle();
    if (fetchError) {
      console.error('Error al buscar actividad antes de eliminar:', fetchError);
      return new Response(
        JSON.stringify({ success: false, message: 'Error al consultar la actividad en Supabase.' }),
        { status: 500, headers: JSON_HEADERS }
      );
    }

    if (!existingActivity) {
      return new Response(
        JSON.stringify({ success: false, message: 'La actividad especificada no existe o ya fue eliminada.' }),
        { status: 404, headers: JSON_HEADERS }
      );
    }

    // Protección editorial: no eliminar actividades publicadas directamente
    if (existingActivity.status === 'publicado' || existingActivity.is_published) {
      return new Response(
        JSON.stringify({
          success: false,
          message:
            'No puedes eliminar una actividad publicada. Pásala primero a Borrador o Archivado antes de eliminarla.',
        }),
        { status: 400, headers: JSON_HEADERS }
      );
    }

    const targetCoverUrl = existingActivity.cover_url || cover_url || '';
    const targetTitle = existingActivity.title || 'Actividad';

    // 2. Eliminar fila de la base de datos por ID exacto
    const { error: dbDeleteError } = await supabaseAdmin
      .from('activities')
      .delete()
      .eq('id', existingActivity.id);

    if (dbDeleteError) {
      console.error('Error al eliminar actividad en Supabase:', dbDeleteError);
      return new Response(
        JSON.stringify({ success: false, message: `Error al eliminar de la base de datos: ${dbDeleteError.message}` }),
        { status: 500, headers: JSON_HEADERS }
      );
    }

    // 3. Limpiar afiche del bucket 'activities' si no es una imagen local
    if (targetCoverUrl && typeof targetCoverUrl === 'string' && !targetCoverUrl.startsWith('/assets/')) {
      try {
        await deleteActivityCover(targetCoverUrl, supabaseAdmin);
      } catch (storageErr) {
        console.warn('Aviso: no se pudo limpiar el afiche de Storage (no crítico):', storageErr);
      }
    }

    await recordAuditLog({
      userEmail: user.email || 'Equipo Editorial',
      action: 'eliminó la actividad',
      target: `«${targetTitle}»`,
      entityType: 'activity',
      details: { id: existingActivity.id, slug: existingActivity.slug },
    });

    return new Response(
      JSON.stringify({
        success: true,
        message: `La actividad «${targetTitle}» ha sido eliminada correctamente.`,
      }),
      { status: 200, headers: JSON_HEADERS }
    );
  } catch (err: any) {
    console.error('Error en /api/admin/activities/delete:', err);
    return new Response(
      JSON.stringify({ success: false, message: err?.message || 'Error del servidor al eliminar la actividad.' }),
      { status: 500, headers: JSON_HEADERS }
    );
  }
};
