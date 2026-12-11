import type { APIRoute } from 'astro';
import { supabaseAdmin } from '../../../lib/supabase';
import { consumeRateLimit, resolveClientIp } from '../../../lib/rateLimiter';

export const prerender = false;

const JSON_HEADERS = { 'Content-Type': 'application/json' };
const LIKE_RATE_LIMIT_MAX = 20;
const LIKE_RATE_LIMIT_WINDOW_MS = 5 * 60 * 1_000; // 5 minutos

/**
 * POST /api/posts/like
 * Incrementa o decrementa atómicamente el contador de likes de un artículo publicado,
 * protegido con rate limiting por IP.
 */
export const POST: APIRoute = async ({ request, clientAddress }) => {
  try {
    const ip = resolveClientIp(request, clientAddress);
    const rate = consumeRateLimit('posts-like', ip, LIKE_RATE_LIMIT_MAX, LIKE_RATE_LIMIT_WINDOW_MS);
    if (!rate.allowed) {
      return new Response(
        JSON.stringify({
          success: false,
          message: 'Demasiadas interacciones en poco tiempo. Intenta de nuevo en unos minutos.',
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

    const { slug, action } = body ?? {};

    if (!slug || typeof slug !== 'string' || !slug.trim()) {
      return new Response(
        JSON.stringify({ success: false, message: 'Se requiere el slug del post.' }),
        { status: 400, headers: JSON_HEADERS }
      );
    }

    if (action !== 'like' && action !== 'unlike') {
      return new Response(
        JSON.stringify({ success: false, message: 'El campo action debe ser "like" o "unlike".' }),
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
      console.error('Error verificando post en /api/posts/like:', checkErr);
      return new Response(
        JSON.stringify({ success: false, message: 'No se pudo procesar tu reacción.' }),
        { status: 500, headers: JSON_HEADERS }
      );
    }

    if (!postCheck || postCheck.status !== 'publicado') {
      return new Response(
        JSON.stringify({ success: false, message: 'La publicación solicitada no está disponible.' }),
        { status: 404, headers: JSON_HEADERS }
      );
    }

    const rpcName = action === 'like' ? 'increment_post_likes' : 'decrement_post_likes';
    const { data, error } = await supabaseAdmin.rpc(rpcName, { post_slug: cleanSlug });

    if (error) {
      console.error(`Error en RPC ${rpcName}:`, error);
      return new Response(
        JSON.stringify({ success: false, message: 'No se pudo actualizar el contador de me gusta.' }),
        { status: 500, headers: JSON_HEADERS }
      );
    }

    return new Response(
      JSON.stringify({ success: true, likes: data ?? 0 }),
      { status: 200, headers: JSON_HEADERS }
    );
  } catch (err) {
    console.error('Error no controlado en /api/posts/like:', err);
    return new Response(
      JSON.stringify({ success: false, message: 'Error interno al procesar la reacción.' }),
      { status: 500, headers: JSON_HEADERS }
    );
  }
};
