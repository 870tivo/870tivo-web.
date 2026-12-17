/**
 * src/pages/api/admin/comments/index.ts
 * Endpoint administrativo compartido: cualquier miembro autenticado del equipo
 * administrativo puede consultar comentarios por publicación o los recientes.
 */
import type { APIRoute } from 'astro';
import { supabaseAdmin } from '../../../../lib/supabase';

export const prerender = false;

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const JSON_HEADERS = { 'Content-Type': 'application/json' };

export const GET: APIRoute = async (context) => {
  try {
    const user = context.locals.user;
    if (!user?.id) {
      return new Response(
        JSON.stringify({ success: false, error: 'Unauthorized', message: 'No autorizado' }),
        { status: 401, headers: JSON_HEADERS }
      );
    }

    const postId = (context.url.searchParams.get('postId') || '').trim();
    if (postId && !UUID_REGEX.test(postId)) {
      return new Response(
        JSON.stringify({ success: false, message: 'El parámetro postId no tiene formato UUID válido.' }),
        { status: 400, headers: JSON_HEADERS }
      );
    }

    const query = supabaseAdmin
      .from('comments')
      .select(postId ? '*' : '*, posts(title, slug)')
      .order('created_at', { ascending: false });

    const { data: comments, error } = postId
      ? await query.eq('post_id', postId)
      : await query.limit(30);

    if (error) {
      console.error('Error al obtener comentarios:', error);
      return new Response(
        JSON.stringify({ success: false, message: error.message }),
        { status: 500, headers: JSON_HEADERS }
      );
    }

    return new Response(
      JSON.stringify({ success: true, comments: comments || [] }),
      { status: 200, headers: JSON_HEADERS }
    );
  } catch (err: any) {
    console.error('Error in GET /api/admin/comments:', err);
    return new Response(
      JSON.stringify({ success: false, message: err?.message || 'Error interno del servidor.' }),
      { status: 500, headers: JSON_HEADERS }
    );
  }
};
