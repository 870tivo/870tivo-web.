import type { APIRoute } from 'astro';
import { supabaseAdmin } from '../../../lib/supabase';
import { consumeRateLimit, resolveClientIp } from '../../../lib/rateLimiter';

export const prerender = false;

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const JSON_HEADERS = { 'Content-Type': 'application/json' };
const COMMENT_RATE_LIMIT_MAX = 5;
const COMMENT_RATE_LIMIT_WINDOW_MS = 10 * 60 * 1_000; // 10 minutos

/**
 * POST /api/posts/comment
 * Guarda un nuevo comentario en una publicación activa (`status = 'publicado'`),
 * con validación estricta de UUID, longitud y rate limiting por IP.
 */
export const POST: APIRoute = async ({ request, clientAddress }) => {
  try {
    const ip = resolveClientIp(request, clientAddress);
    const rate = consumeRateLimit('posts-comment', ip, COMMENT_RATE_LIMIT_MAX, COMMENT_RATE_LIMIT_WINDOW_MS);
    if (!rate.allowed) {
      return new Response(
        JSON.stringify({
          success: false,
          message: 'Has enviado demasiados comentarios en poco tiempo. Intenta de nuevo en unos minutos.',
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

    const { post_id, author_name, content } = body ?? {};

    if (!post_id || typeof post_id !== 'string' || !UUID_REGEX.test(post_id.trim())) {
      return new Response(
        JSON.stringify({ success: false, message: 'El ID de la publicación no es un UUID válido.' }),
        { status: 400, headers: JSON_HEADERS }
      );
    }

    const cleanPostId = post_id.trim();
    const cleanName = (author_name ?? '').toString().trim();
    const cleanContent = (content ?? '').toString().trim();

    if (!cleanName || cleanName.length < 1) {
      return new Response(
        JSON.stringify({ success: false, message: 'Por favor ingresa tu nombre o apodo.' }),
        { status: 400, headers: JSON_HEADERS }
      );
    }

    if (cleanName.length > 60) {
      return new Response(
        JSON.stringify({ success: false, message: 'El nombre no puede superar 60 caracteres.' }),
        { status: 400, headers: JSON_HEADERS }
      );
    }

    if (cleanContent.length < 5) {
      return new Response(
        JSON.stringify({ success: false, message: 'El comentario debe tener al menos 5 caracteres.' }),
        { status: 400, headers: JSON_HEADERS }
      );
    }

    if (cleanContent.length > 1000) {
      return new Response(
        JSON.stringify({ success: false, message: 'El comentario no puede superar 1000 caracteres.' }),
        { status: 400, headers: JSON_HEADERS }
      );
    }

    // Verificar que el post existe y está publicado
    const { data: postCheck, error: postCheckError } = await supabaseAdmin
      .from('posts')
      .select('id, status')
      .eq('id', cleanPostId)
      .maybeSingle();

    if (postCheckError || !postCheck) {
      return new Response(
        JSON.stringify({ success: false, message: 'La publicación especificada no existe.' }),
        { status: 404, headers: JSON_HEADERS }
      );
    }

    if (postCheck.status !== 'publicado') {
      return new Response(
        JSON.stringify({ success: false, message: 'No se pueden dejar comentarios en publicaciones no activas.' }),
        { status: 403, headers: JSON_HEADERS }
      );
    }

    const { data: newComment, error: insertError } = await supabaseAdmin
      .from('comments')
      .insert({
        post_id: cleanPostId,
        author_name: cleanName,
        content: cleanContent,
      })
      .select('id, post_id, author_name, content, created_at')
      .single();

    if (insertError || !newComment) {
      console.error('Error al insertar comentario:', insertError);
      return new Response(
        JSON.stringify({ success: false, message: 'No se pudo guardar el comentario. Inténtalo de nuevo.' }),
        { status: 500, headers: JSON_HEADERS }
      );
    }

    return new Response(
      JSON.stringify({ success: true, comment: newComment }),
      { status: 201, headers: JSON_HEADERS }
    );
  } catch (err) {
    console.error('Error no controlado en POST /api/posts/comment:', err);
    return new Response(
      JSON.stringify({ success: false, message: 'Error interno al procesar el comentario.' }),
      { status: 500, headers: JSON_HEADERS }
    );
  }
};
