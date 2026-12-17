/**
 * src/pages/api/admin/audit-log.ts
 * Endpoint administrativo exclusivo para consultar la Bitácora (`public.audit_log`).
 * Bloqueado en servidor con 403 Forbidden para cualquier rol distinto a Super Administrador.
 */
import type { APIRoute } from 'astro';
import { supabaseAdmin } from '../../../lib/supabase';
import { isSuperAdminRole } from '../../../lib/auth';

export const prerender = false;

const JSON_HEADERS = {
  'Content-Type': 'application/json',
  'Cache-Control': 'no-store',
};

export const GET: APIRoute = async ({ locals, url }) => {
  const user = locals.user;
  if (!user?.id) {
    return new Response(
      JSON.stringify({
        success: false,
        error: 'Unauthorized',
        message: 'No autorizado. Se requiere iniciar sesión.',
      }),
      { status: 401, headers: JSON_HEADERS }
    );
  }

  const requesterIsSuperAdmin = Boolean(locals.isSuperAdmin || isSuperAdminRole(locals.role));
  if (!requesterIsSuperAdmin) {
    return new Response(
      JSON.stringify({
        success: false,
        error: 'Forbidden',
        message: 'Acceso denegado: Solo el Super Administrador puede consultar la bitácora.',
      }),
      { status: 403, headers: JSON_HEADERS }
    );
  }

  const rawLimit = Number.parseInt(url.searchParams.get('limit') || '30', 10);
  const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(rawLimit, 1), 100) : 30;

  try {
    const { data, error } = await supabaseAdmin
      .from('audit_log')
      .select('id, user_email, action, target, entity_type, details, created_at')
      .order('created_at', { ascending: false })
      .limit(limit);

    if (error) {
      return new Response(
        JSON.stringify({
          success: false,
          message: 'No se pudo consultar la bitácora en Supabase.',
        }),
        { status: 500, headers: JSON_HEADERS }
      );
    }

    return new Response(
      JSON.stringify({
        success: true,
        entries: data || [],
      }),
      { status: 200, headers: JSON_HEADERS }
    );
  } catch (err: any) {
    console.error('[GET /api/admin/audit-log] Error inesperado:', err);
    return new Response(
      JSON.stringify({
        success: false,
        message: err?.message || 'Error interno al consultar la bitácora.',
      }),
      { status: 500, headers: JSON_HEADERS }
    );
  }
};

