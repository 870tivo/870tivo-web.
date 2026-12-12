import type { APIRoute } from 'astro';
import { supabaseAdmin } from '../../../../lib/supabase';
import { hasPermission } from '../../../../lib/auth';

export const prerender = false;

/**
 * GET /api/admin/posts/authors
 * Obtiene ÚNICAMENTE los autores reales registrados en la tabla public.authors.
 * Si la tabla está vacía, devuelve un array vacío [].
 * Permitido para usuarios con permiso de lectura, creación o edición en `publicaciones`
 * (incluyendo el rol Redactor para elegir autor al crear borradores).
 */
export const GET: APIRoute = async ({ locals }) => {
  try {
    const user = (locals as any).user;
    if (!user?.id) {
      return new Response(
        JSON.stringify({ success: false, error: 'Unauthorized', message: 'No autorizado. Se requiere iniciar sesión.', authors: [] }),
        { status: 401, headers: { 'Content-Type': 'application/json' } }
      );
    }

    const canListAuthors =
      Boolean((locals as any).isSuperAdmin) ||
      (await hasPermission(user.id, 'publicaciones', 'read')) ||
      (await hasPermission(user.id, 'publicaciones', 'create')) ||
      (await hasPermission(user.id, 'publicaciones', 'update')) ||
      (await hasPermission(user.id, 'galeria', 'read')) ||
      (await hasPermission(user.id, 'galeria', 'create')) ||
      (await hasPermission(user.id, 'galeria', 'update')) ||
      (await hasPermission(user.id, 'actividades', 'read')) ||
      (await hasPermission(user.id, 'actividades', 'create')) ||
      (await hasPermission(user.id, 'actividades', 'update'));

    if (!canListAuthors) {
      return new Response(
        JSON.stringify({
          success: false,
          error: 'Forbidden',
          message: 'Acceso denegado: No tienes permisos para consultar el listado de autores.',
          authors: [],
        }),
        { status: 403, headers: { 'Content-Type': 'application/json' } }
      );
    }

    const { data: authorsData, error: authorsErr } = await supabaseAdmin
      .from('authors')
      .select('id, name, slug, avatar_url, social_url, specialty, created_at')
      .order('name', { ascending: true });

    if (authorsErr) {
      console.error('Error al consultar tabla authors:', authorsErr);
      return new Response(
        JSON.stringify({ success: false, message: authorsErr.message, authors: [] }),
        { status: 500, headers: { 'Content-Type': 'application/json' } }
      );
    }

    const authors = (authorsData || []).map((a) => ({
      id: a.id,
      name: a.name,
      slug: a.slug || undefined,
      avatarUrl: a.avatar_url || undefined,
      socialUrl: a.social_url || undefined,
      specialty: a.specialty || undefined,
      createdAt: a.created_at,
    }));

    return new Response(JSON.stringify({ success: true, authors }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  } catch (err: any) {
    return new Response(
      JSON.stringify({ success: false, message: err.message || 'Error al listar autores', authors: [] }),
      { status: 500, headers: { 'Content-Type': 'application/json' } }
    );
  }
};
