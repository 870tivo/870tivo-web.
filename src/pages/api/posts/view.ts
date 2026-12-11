import type { APIRoute } from 'astro';
import { supabaseAdmin } from '../../../lib/supabase';
import { consumeRateLimit, resolveClientIp } from '../../../lib/rateLimiter';

export const prerender = false;

const JSON_HEADERS = { 'Content-Type': 'application/json' };
const VIEW_RATE_LIMIT_MAX = 30;
const VIEW_RATE_LIMIT_WINDOW_MS = 5 * 60 * 1_000; // 5 minutos

/**
 * POST /api/posts/view
 * Incrementa atómicamente el contador de vistas de un artículo publicado,
 * protegido con rate limiting por IP.
 */
export const POST: APIRoute = async ({ request, clientAddress }) => {
  try {
    const ip = resolveClientIp(request, clientAddress);
    const rate = consumeRateLimit('posts-view', ip, VIEW_RATE_LIMIT_MAX, VIEW_RATE_LIMIT_WINDOW_MS);
    if (!rate.allowed) {
      return new Response(
        JSON.stringify({
          success: false,
          message: 'Demasiadas solicitudes. Intenta de nuevo en unos minutos.',
        }),
        {
          status: 429,
          headers: { ...JSON_HEADERS, 'Retry-After': String(rate.retryAfterSec) },
        }
      );
    }

    let body: Record<string, unknown>;
    try {
      body = (await request.json()) as Record<string, unknown>;
    } catch {
      return new Response(
        JSON.stringify({ success: false, message: 'Cuerpo de solicitud inválido.' }),
        { status: 400, headers: JSON_HEADERS }
      );
    }

    const { slug } = body ?? {};

    if (!slug || typeof slug !== 'string' || !slug.trim()) {
      return new Response(
        JSON.stringify({ success: false, message: 'Se requiere el slug del post.' }),
        { status: 400, headers: JSON_HEADERS }
      );
    }

    const cleanSlug = slug.trim();

    // Verificar que el artículo exista y esté publicado
    const { data: postCheck, error: checkErr } = await supabaseAdmin
      .from('posts')
      .select('id, status')
      .eq('slug', cleanSlug)
      .maybeSingle();

    if (checkErr) {
      console.error('Error verificando post en /api/posts/view:', checkErr);
      return new Response(
        JSON.stringify({ success: false, message: 'No se pudo registrar la lectura.' }),
        { status: 500, headers: JSON_HEADERS }
      );
    }

    if (!postCheck || postCheck.status !== 'publicado') {
      return new Response(
        JSON.stringify({ success: false, message: 'La publicación solicitada no está disponible.' }),
        { status: 404, headers: JSON_HEADERS }
      );
    }

    const { error: rpcError } = await supabaseAdmin.rpc('increment_post_views', {
      post_slug: cleanSlug,
    });

    if (rpcError) {
      console.error('Error al incrementar vistas de post:', rpcError);
      return new Response(
        JSON.stringify({ success: false, message: 'No se pudo registrar la vista del artículo.' }),
        { status: 500, headers: JSON_HEADERS }
      );
    }

    return new Response(
      JSON.stringify({ success: true, slug: cleanSlug }),
      { status: 200, headers: JSON_HEADERS }
    );
  } catch (err) {
    console.error('Error no controlado en /api/posts/view:', err);
    return new Response(
      JSON.stringify({ success: false, message: 'Error interno al registrar la vista.' }),
      { status: 500, headers: JSON_HEADERS }
    );
  }
};
