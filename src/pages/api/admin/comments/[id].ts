/**
 * src/pages/api/admin/comments/[id].ts
 * Endpoint administrativo para moderar comentarios:
 * - PATCH: aprobar o responder un comentario (permitido a cualquier miembro autenticado del equipo admin).
 * - DELETE: eliminar un comentario (requiere Super Administrador o publicaciones.delete).
 */
import type { APIRoute } from 'astro';
import { supabaseAdmin } from '../../../../lib/supabase';
import { hasPermission } from '../../../../lib/auth';
import { sanitizePlainText } from '../../../../lib/textSanitizer';
import { recordAuditLog } from '../../../../lib/auditLog';

export const prerender = false;

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const JSON_HEADERS = { 'Content-Type': 'application/json' };

function isMissingModerationSchemaError(err: { code?: string; message?: string } | null): boolean {
  if (!err) return false;
  const msg = (err.message || '').toLowerCase();
  return (
    err.code === '42703' ||
    err.code === 'PGRST204' ||
    msg.includes('status') ||
    msg.includes('admin_reply') ||
    msg.includes('approved_at') ||
    msg.includes('replied_at')
  );
}

export const PATCH: APIRoute = async (context) => {
  try {
    const user = context.locals.user;
    if (!user?.id) {
      return new Response(
        JSON.stringify({ success: false, error: 'Unauthorized', message: 'Sesión no válida o no autorizada.' }),
        { status: 401, headers: JSON_HEADERS }
      );
    }

    const id = (context.params.id || '').trim();
    if (!id || !UUID_REGEX.test(id)) {
      return new Response(
        JSON.stringify({ success: false, message: 'El ID del comentario no es válido.' }),
        { status: 400, headers: JSON_HEADERS }
      );
    }

    let body: Record<string, unknown>;
    try {
      body = (await context.request.json()) as Record<string, unknown>;
    } catch {
      return new Response(
        JSON.stringify({ success: false, message: 'Cuerpo de solicitud inválido (JSON esperado).' }),
        { status: 400, headers: JSON_HEADERS }
      );
    }

    const action = typeof body.action === 'string' ? body.action.trim().toLowerCase() : '';
    if (action !== 'approve' && action !== 'reply') {
      return new Response(
        JSON.stringify({ success: false, message: 'Acción inválida. Usa "approve" o "reply".' }),
        { status: 400, headers: JSON_HEADERS }
      );
    }

    const actorName =
      context.locals.userFullName ||
      user.email?.split('@')[0] ||
      'Equipo 870tivo';
    const actorEmail = user.email || actorName;
    const nowIso = new Date().toISOString();

    const { data: existing, error: fetchErr } = await supabaseAdmin
      .from('comments')
      .select('id, author_name, post_id')
      .eq('id', id)
      .maybeSingle();

    if (fetchErr) {
      return new Response(
        JSON.stringify({ success: false, message: fetchErr.message }),
        { status: 500, headers: JSON_HEADERS }
      );
    }

    if (!existing) {
      return new Response(
        JSON.stringify({ success: false, message: 'Comentario no encontrado.' }),
        { status: 404, headers: JSON_HEADERS }
      );
    }

    const updatePayload: Record<string, unknown> = {};
    let auditAction = 'aprobó el comentario de';

    if (action === 'approve') {
      updatePayload.status = 'aprobado';
      updatePayload.approved_at = nowIso;
      updatePayload.approved_by = actorName;
    } else {
      const cleanReply = sanitizePlainText(body.admin_reply);
      if (!cleanReply || cleanReply.length < 2) {
        return new Response(
          JSON.stringify({ success: false, message: 'La respuesta debe tener al menos 2 caracteres.' }),
          { status: 400, headers: JSON_HEADERS }
        );
      }
      if (cleanReply.length > 1500) {
        return new Response(
          JSON.stringify({ success: false, message: 'La respuesta no puede superar 1500 caracteres.' }),
          { status: 400, headers: JSON_HEADERS }
        );
      }

      updatePayload.admin_reply = cleanReply;
      updatePayload.replied_at = nowIso;
      updatePayload.replied_by = actorName;
      updatePayload.status = 'aprobado';
      updatePayload.approved_at = nowIso;
      updatePayload.approved_by = actorName;
      auditAction = 'respondió el comentario de';
    }

    const { data: updated, error: updateErr } = await supabaseAdmin
      .from('comments')
      .update(updatePayload)
      .eq('id', id)
      .select('id, post_id, author_name, content, status, approved_at, approved_by, admin_reply, replied_at, replied_by, created_at')
      .single();

    if (updateErr) {
      if (isMissingModerationSchemaError(updateErr)) {
        return new Response(
          JSON.stringify({
            success: false,
            code: 'MIGRATION_REQUIRED',
            message:
              'Falta aplicar el script SQL "supabase/bloque3-dashboard-comments-users.sql" en Supabase para habilitar aprobación y respuestas.',
          }),
          { status: 503, headers: JSON_HEADERS }
        );
      }

      console.error('Error al actualizar comentario:', updateErr);
      return new Response(
        JSON.stringify({ success: false, message: updateErr.message }),
        { status: 500, headers: JSON_HEADERS }
      );
    }

    await recordAuditLog({
      userEmail: actorEmail,
      action: auditAction,
      target: `«${existing.author_name || 'Lector'}»`,
      entityType: 'comment',
      details: { commentId: id, postId: existing.post_id, action },
    });

    return new Response(
      JSON.stringify({
        success: true,
        message:
          action === 'approve'
            ? 'Comentario aprobado y visible al público.'
            : 'Respuesta publicada correctamente.',
        comment: updated,
      }),
      { status: 200, headers: JSON_HEADERS }
    );
  } catch (err: any) {
    console.error('Error en PATCH /api/admin/comments/[id]:', err);
    return new Response(
      JSON.stringify({ success: false, message: err?.message || 'Error interno del servidor.' }),
      { status: 500, headers: JSON_HEADERS }
    );
  }
};

export const DELETE: APIRoute = async (context) => {
  try {
    const user = context.locals.user;
    if (!user?.id) {
      return new Response(
        JSON.stringify({ success: false, error: 'Unauthorized', message: 'Sesión no válida o no autorizada.' }),
        { status: 401, headers: JSON_HEADERS }
      );
    }

    const canDeleteComments =
      Boolean(context.locals.isSuperAdmin) ||
      (await hasPermission(user.id, 'publicaciones', 'delete'));

    if (!canDeleteComments) {
      return new Response(
        JSON.stringify({
          success: false,
          error: 'Forbidden',
          message: 'Acceso denegado: No tienes permisos para eliminar comentarios.',
        }),
        { status: 403, headers: JSON_HEADERS }
      );
    }

    const id = (context.params.id || '').trim();
    if (!id || !UUID_REGEX.test(id)) {
      return new Response(
        JSON.stringify({ success: false, message: 'Se requiere un ID válido del comentario a eliminar.' }),
        { status: 400, headers: JSON_HEADERS }
      );
    }

    const { data: existing } = await supabaseAdmin
      .from('comments')
      .select('id, author_name, post_id')
      .eq('id', id)
      .maybeSingle();

    const { error: deleteError } = await supabaseAdmin
      .from('comments')
      .delete()
      .eq('id', id);

    if (deleteError) {
      console.error('Error al eliminar comentario:', deleteError);
      return new Response(
        JSON.stringify({ success: false, message: deleteError.message }),
        { status: 500, headers: JSON_HEADERS }
      );
    }

    await recordAuditLog({
      userEmail: user.email || 'Administrador',
      action: 'eliminó el comentario de',
      target: `«${existing?.author_name || 'Lector'}»`,
      entityType: 'comment',
      details: { commentId: id, postId: existing?.post_id || null },
    });

    return new Response(
      JSON.stringify({ success: true, message: 'Comentario eliminado correctamente.' }),
      { status: 200, headers: JSON_HEADERS }
    );
  } catch (err: any) {
    console.error('Error en DELETE /api/admin/comments/[id]:', err);
    return new Response(
      JSON.stringify({ success: false, message: err?.message || 'Error interno del servidor.' }),
      { status: 500, headers: JSON_HEADERS }
    );
  }
};
