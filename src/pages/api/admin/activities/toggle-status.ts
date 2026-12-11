/**
 * src/pages/api/admin/activities/toggle-status.ts
 * Endpoint para alternar estado y visibilidad (publicado / borrador / archivado)
 * de una actividad con control RBAC (`actividades:toggle_visibility`) y auditoría.
 */
import type { APIRoute } from 'astro';
import { supabaseAdmin } from '../../../../lib/supabase';
import { hasPermission } from '../../../../lib/auth';
import { recordAuditLog } from '../../../../lib/auditLog';

export const prerender = false;

const JSON_HEADERS = { 'Content-Type': 'application/json' };
const VALID_STATUSES = new Set(['publicado', 'borrador', 'archivado'] as const);
type ValidStatus = 'publicado' | 'borrador' | 'archivado';

export const PATCH: APIRoute = async (context) => {
  try {
    const user = (context.locals as any).user;
    if (!user?.id) {
      return new Response(
        JSON.stringify({ success: false, message: 'Sesión no válida o no autorizada.' }),
        { status: 401, headers: JSON_HEADERS }
      );
    }

    const canToggle =
      Boolean((context.locals as any).isSuperAdmin) ||
      (await hasPermission(user.id, 'actividades', 'toggle_visibility'));

    if (!canToggle) {
      await recordAuditLog({
        userEmail: user.email || 'Usuario',
        action: 'intentó cambiar visibilidad de actividad sin permiso',
        target: 'Módulo Actividades',
        entityType: 'activity',
        details: { reason: 'missing_toggle_visibility' },
      });
      return new Response(
        JSON.stringify({
          success: false,
          error: 'Forbidden',
          message: 'No tienes permisos para aprobar o cambiar la visibilidad de actividades.',
        }),
        { status: 403, headers: JSON_HEADERS }
      );
    }

    const body = await context.request.json();
    const { id, is_published, status } = body ?? {};

    if (!id || typeof id !== 'string' || !id.trim()) {
      return new Response(
        JSON.stringify({ success: false, message: 'Se requiere el ID de la actividad.' }),
        { status: 400, headers: JSON_HEADERS }
      );
    }

    if (status !== undefined && !VALID_STATUSES.has(status as ValidStatus)) {
      return new Response(
        JSON.stringify({
          success: false,
          message: 'Estado inválido. Valores permitidos: publicado, borrador o archivado.',
        }),
        { status: 400, headers: JSON_HEADERS }
      );
    }

    const nextStatus: ValidStatus =
      status && VALID_STATUSES.has(status as ValidStatus)
        ? (status as ValidStatus)
        : is_published === false
          ? 'borrador'
          : 'publicado';
    const nextPublished = nextStatus === 'publicado';

    const { data: existing, error: lookupError } = await supabaseAdmin
      .from('activities')
      .select('id, title, status, is_published')
      .eq('id', id.trim())
      .maybeSingle();

    if (lookupError) {
      console.error('Error al consultar actividad en toggle-status:', lookupError);
      return new Response(
        JSON.stringify({ success: false, message: 'Error al consultar la actividad en Supabase.' }),
        { status: 500, headers: JSON_HEADERS }
      );
    }

    if (!existing) {
      return new Response(
        JSON.stringify({ success: false, message: 'La actividad especificada no existe.' }),
        { status: 404, headers: JSON_HEADERS }
      );
    }

    const { data: updated, error } = await supabaseAdmin
      .from('activities')
      .update({
        is_published: nextPublished,
        status: nextStatus,
        updated_at: new Date().toISOString(),
      })
      .eq('id', existing.id)
      .select()
      .single();

    if (error || !updated) {
      console.error('Error al actualizar estado de actividad en Supabase:', error);
      return new Response(
        JSON.stringify({ success: false, message: error?.message || 'Error al actualizar el estado.' }),
        { status: 500, headers: JSON_HEADERS }
      );
    }

    const auditAction =
      nextStatus === 'publicado'
        ? 'publicó la actividad'
        : nextStatus === 'archivado'
          ? 'archivó la actividad'
          : 'pasó a borrador la actividad';

    await recordAuditLog({
      userEmail: user.email || 'Equipo Editorial',
      action: auditAction,
      target: `«${updated.title}»`,
      entityType: 'activity',
      details: { id: updated.id, status: updated.status, is_published: updated.is_published },
    });

    const message =
      nextStatus === 'publicado'
        ? `«${updated.title}» publicada en la agenda web.`
        : nextStatus === 'archivado'
          ? `«${updated.title}» movida a archivo.`
          : `«${updated.title}» pasada a borrador.`;

    return new Response(
      JSON.stringify({
        success: true,
        message,
        activity: updated,
      }),
      { status: 200, headers: JSON_HEADERS }
    );
  } catch (err: any) {
    console.error('Error en /api/admin/activities/toggle-status:', err);
    return new Response(
      JSON.stringify({ success: false, message: err?.message || 'Error del servidor.' }),
      { status: 500, headers: JSON_HEADERS }
    );
  }
};
