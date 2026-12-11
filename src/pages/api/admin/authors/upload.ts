import type { APIRoute } from 'astro';
import { supabaseAdmin } from '../../../../lib/supabase';
import { hasPermission } from '../../../../lib/auth';
import { validateImageUpload } from '../../../../lib/uploadValidation';

export const prerender = false;

const MAX_FILE_SIZE_BYTES = 5 * 1024 * 1024; // 5MB

async function ensureAvatarsBucket() {
  try {
    const { data: buckets } = await supabaseAdmin.storage.listBuckets();
    const exists = buckets?.some((b) => b.name === 'avatars');
    if (!exists) {
      await supabaseAdmin.storage.createBucket('avatars', {
        public: true,
        fileSizeLimit: MAX_FILE_SIZE_BYTES,
      });
    }
  } catch (err) {
    console.warn('Error comprobando bucket avatars:', err);
  }
}

/**
 * POST /api/admin/authors/upload
 * Sube la fotografía/avatar del autor estrictamente al bucket público 'avatars' de Supabase Storage.
 * Retorna { success: true, url: publicUrl, publicUrl }
 */
export const POST: APIRoute = async ({ request, locals }) => {
  try {
    const user = (locals as any).user;
    if (!user?.id) {
      return new Response(
        JSON.stringify({ success: false, error: 'Unauthorized', message: 'No autorizado. Se requiere iniciar sesión.' }),
        { status: 401, headers: { 'Content-Type': 'application/json' } }
      );
    }

    const canUploadAuthorAvatar =
      Boolean((locals as any).isSuperAdmin) ||
      (await hasPermission(user.id, 'publicaciones', 'delete')) ||
      ((await hasPermission(user.id, 'publicaciones', 'toggle_visibility')) &&
        (await hasPermission(user.id, 'usuarios', 'update')));

    if (!canUploadAuthorAvatar) {
      return new Response(
        JSON.stringify({
          success: false,
          error: 'Forbidden',
          message: 'Acceso denegado: No tienes permisos para subir fotografías de autores.',
        }),
        { status: 403, headers: { 'Content-Type': 'application/json' } }
      );
    }

    const formData = await request.formData();
    const file = formData.get('file') as File | null;

    if (!file || !(file instanceof File) || file.size === 0) {
      return new Response(
        JSON.stringify({ success: false, message: 'No se adjuntó ningún archivo de imagen.' }),
        { status: 400, headers: { 'Content-Type': 'application/json' } }
      );
    }

    if (file.size > MAX_FILE_SIZE_BYTES) {
      return new Response(
        JSON.stringify({
          success: false,
          message: 'La imagen excede el límite máximo de 5MB.',
        }),
        { status: 400, headers: { 'Content-Type': 'application/json' } }
      );
    }

    const arrayBuffer = await file.arrayBuffer();
    const validated = validateImageUpload(file.type, arrayBuffer);
    if (!validated.valid) {
      return new Response(
        JSON.stringify({
          success: false,
          message: validated.error,
        }),
        { status: 400, headers: { 'Content-Type': 'application/json' } }
      );
    }

    // Asegurar que el bucket 'avatars' exista y sea público
    await ensureAvatarsBucket();

    const fileName = `author-${Date.now()}-${crypto.randomUUID().slice(0, 8)}.${validated.extension}`;
    const filePath = `avatars/${fileName}`;

    const buffer = Buffer.from(arrayBuffer);

    // Subir obligatoriamente al bucket 'avatars'
    const { error: uploadError } = await supabaseAdmin.storage
      .from('avatars')
      .upload(filePath, buffer, {
        contentType: validated.mimeType,
        upsert: true,
      });

    if (uploadError) {
      console.error('Error al subir imagen a Supabase Storage (avatars):', uploadError);
      return new Response(
        JSON.stringify({
          success: false,
          message: `Error al subir la imagen al bucket avatars: ${uploadError.message}`,
        }),
        { status: 500, headers: { 'Content-Type': 'application/json' } }
      );
    }

    // Obtener la URL pública del bucket 'avatars'
    const { data: publicUrlData } = supabaseAdmin.storage
      .from('avatars')
      .getPublicUrl(filePath);

    const publicUrl = publicUrlData.publicUrl;

    return new Response(
      JSON.stringify({
        success: true,
        message: 'Avatar subido exitosamente.',
        url: publicUrl,
        publicUrl,
        path: filePath,
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  } catch (err: any) {
    console.error('Error en /api/admin/authors/upload:', err);
    return new Response(
      JSON.stringify({
        success: false,
        message: err?.message || 'Error inesperado al subir el avatar.',
      }),
      { status: 500, headers: { 'Content-Type': 'application/json' } }
    );
  }
};

