import type { APIRoute } from 'astro';
import { supabase } from '../../../lib/supabase';

export const prerender = false;

const JSON_HEADERS = { 'Content-Type': 'application/json' };

/**
 * POST /api/auth/set-session
 * Valida criptográficamente el access_token contra Supabase Auth y establece
 * las cookies de sesión (sb-access-token y sb-refresh-token) vía SSR con HttpOnly,
 * SameSite=Lax y Secure en producción, evitando escritura desde document.cookie.
 */
export const POST: APIRoute = async ({ request, cookies }) => {
  try {
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return new Response(
        JSON.stringify({ success: false, message: 'Cuerpo de solicitud inválido.' }),
        { status: 400, headers: JSON_HEADERS }
      );
    }

    const { access_token, refresh_token, expires_in } = (body as Record<string, unknown>) ?? {};

    if (!access_token || typeof access_token !== 'string' || !access_token.trim()) {
      return new Response(
        JSON.stringify({ success: false, message: 'Se requiere un access_token válido.' }),
        { status: 400, headers: JSON_HEADERS }
      );
    }

    const cleanAccessToken = access_token.trim();
    const { data, error } = await supabase.auth.getUser(cleanAccessToken);

    if (error || !data?.user?.id) {
      return new Response(
        JSON.stringify({ success: false, message: 'Token de sesión inválido o expirado.' }),
        { status: 401, headers: JSON_HEADERS }
      );
    }

    const maxAge =
      typeof expires_in === 'number' && Number.isFinite(expires_in) && expires_in > 0
        ? Math.min(Math.floor(expires_in), 60 * 60 * 24)
        : 3600;

    cookies.set('sb-access-token', cleanAccessToken, {
      path: '/',
      maxAge,
      sameSite: 'lax',
      secure: import.meta.env.PROD,
      httpOnly: true,
    });

    if (typeof refresh_token === 'string' && refresh_token.trim()) {
      cookies.set('sb-refresh-token', refresh_token.trim(), {
        path: '/',
        maxAge: 60 * 60 * 24 * 7,
        sameSite: 'lax',
        secure: import.meta.env.PROD,
        httpOnly: true,
      });
    }

    return new Response(
      JSON.stringify({ success: true, message: 'Sesión sincronizada correctamente.' }),
      { status: 200, headers: JSON_HEADERS }
    );
  } catch (err: unknown) {
    console.error('[POST /api/auth/set-session] Error inesperado:', err);
    return new Response(
      JSON.stringify({ success: false, message: 'Error interno al sincronizar la sesión.' }),
      { status: 500, headers: JSON_HEADERS }
    );
  }
};

