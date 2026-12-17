import type { APIRoute } from 'astro';
import { supabaseAdmin } from '../../../lib/supabase';
import { consumeRateLimit, resolveClientIp } from '../../../lib/rateLimiter';
import { sanitizePlainText } from '../../../lib/textSanitizer';
import { notifyAdminsOnNewComment } from '../../../lib/commentNotifications';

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
    const cleanName = sanitizePlainText(author_name);
    const cleanContent = sanitizePlainText(content);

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
      .select('id, title, slug, status')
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

    let newComment: Record<string, any> | null = null;
    let insertError: { code?: string; message?: string } | null = null;

    const primaryRes = await supabaseAdmin
      .from('comments')
      .insert({
        post_id: cleanPostId,
        author_name: cleanName,
        content: cleanContent,
        status: 'pendiente',
      })
      .select('id, post_id, author_name, content, status, created_at')
      .single();

    newComment = primaryRes.data;
    insertError = primaryRes.error;

    // Degradación limpia si aún no se ejecuta el SQL de moderación (`status`)
    const missingStatusCol =
      insertError &&
      (insertError.code === '42703' ||
        insertError.code === 'PGRST204' ||
        (insertError.message || '').toLowerCase().includes('status'));

    if (missingStatusCol) {
      const fallbackRes = await supabaseAdmin
        .from('comments')
        .insert({
          post_id: cleanPostId,
          author_name: cleanName,
          content: cleanContent,
        })
        .select('id, post_id, author_name, content, created_at')
        .single();
      newComment = fallbackRes.data;
      insertError = fallbackRes.error;
    }

    if (insertError || !newComment) {
      console.error('Error al insertar comentario:', insertError);
      return new Response(
        JSON.stringify({ success: false, message: 'No se pudo guardar el comentario. Inténtalo de nuevo.' }),
        { status: 500, headers: JSON_HEADERS }
      );
    }

    // Notificar por correo a los administradores activos sin bloquear ni hacer fallar la respuesta HTTP
    const notifyTask = notifyAdminsOnNewComment({
      postTitle: postCheck.title || 'Publicación editorial',
      postSlug: postCheck.slug || '',
      authorName: cleanName,
      content: cleanContent,
      createdAt: String(newComment.created_at || new Date().toISOString()),
    }).catch((err) => {
      console.warn('[POST /api/posts/comment] Falló notificación SMTP no bloqueante:', err);
    });

    await Promise.race([
      notifyTask,
      new Promise<void>((resolve) => setTimeout(resolve, 4500)),
    ]);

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
