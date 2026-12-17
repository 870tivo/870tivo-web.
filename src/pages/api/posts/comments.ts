import type { APIRoute } from 'astro';
import { supabaseAdmin } from '../../../lib/supabase';

export const prerender = false;

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const JSON_HEADERS = {
  'Content-Type': 'application/json',
  'Cache-Control': 'no-store',
};

/**
 * GET /api/posts/comments?postId=UUID
 * Devuelve los comentarios públicos de una publicación activa (`status = 'publicado'`),
 * validando formato UUID para evitar errores SQL 500.
 */
export const GET: APIRoute = async ({ url }) => {
  try {
    const postId = (url.searchParams.get('postId') || '').trim();

    if (!postId) {
      return new Response(
        JSON.stringify({ success: false, message: 'Se requiere el parámetro postId.' }),
        { status: 400, headers: JSON_HEADERS }
      );
    }

    if (!UUID_REGEX.test(postId)) {
      return new Response(
        JSON.stringify({ success: false, message: 'El parámetro postId no tiene un formato UUID válido.' }),
        { status: 400, headers: JSON_HEADERS }
      );
    }

    // Verificar que el post exista y esté publicado antes de exponer comentarios
    const { data: postCheck, error: postError } = await supabaseAdmin
      .from('posts')
      .select('id, status')
      .eq('id', postId)
      .maybeSingle();

    if (postError) {
      console.error('Error al verificar publicación en GET /api/posts/comments:', postError);
      return new Response(
        JSON.stringify({ success: false, message: 'No se pudieron consultar los comentarios.' }),
        { status: 500, headers: JSON_HEADERS }
      );
    }

    if (!postCheck || postCheck.status !== 'publicado') {
      return new Response(
        JSON.stringify({ success: false, message: 'La publicación solicitada no está disponible.' }),
        { status: 404, headers: JSON_HEADERS }
      );
    }

    let comments: any[] | null = null;
    let error: { code?: string; message?: string } | null = null;

    const primaryRes = await supabaseAdmin
      .from('comments')
      .select('id, post_id, author_name, content, status, admin_reply, replied_at, replied_by, created_at')
      .eq('post_id', postId)
      .eq('status', 'aprobado')
      .order('created_at', { ascending: false });

    comments = primaryRes.data;
    error = primaryRes.error;

    const missingModerationCols =
      error &&
      (error.code === '42703' ||
        error.code === 'PGRST204' ||
        (error.message || '').toLowerCase().includes('status') ||
        (error.message || '').toLowerCase().includes('admin_reply'));

    if (missingModerationCols) {
      const fallbackRes = await supabaseAdmin
        .from('comments')
        .select('id, post_id, author_name, content, created_at')
        .eq('post_id', postId)
        .order('created_at', { ascending: false });
      comments = fallbackRes.data;
      error = fallbackRes.error;
    }

    if (error) {
      console.error('Error al obtener comentarios públicos:', error);
      return new Response(
        JSON.stringify({ success: false, message: 'No se pudieron cargar los comentarios en este momento.' }),
        { status: 500, headers: JSON_HEADERS }
      );
    }

    return new Response(
      JSON.stringify({ success: true, comments: comments || [] }),
      { status: 200, headers: JSON_HEADERS }
    );
  } catch (err) {
    console.error('Error no controlado en GET /api/posts/comments:', err);
    return new Response(
      JSON.stringify({ success: false, message: 'Error interno al consultar comentarios.' }),
      { status: 500, headers: JSON_HEADERS }
    );
  }
};
