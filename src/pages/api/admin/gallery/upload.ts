import type { APIRoute } from 'astro';
import { hasPermission } from '../../../../lib/auth';
import {
  extractGalleryFiles,
  GalleryUploadError,
  getGalleryAuthenticatedUser,
  validateAndUploadGalleryFiles,
} from '../../../../lib/galleryServer';

export const prerender = false;

const JSON_HEADERS = { 'Content-Type': 'application/json' };

/**
 * POST /api/admin/gallery/upload
 * Sube una o varias imágenes adicionales al bucket `gallery-media` y retorna sus URLs públicas.
 */
export const POST: APIRoute = async (context) => {
  try {
    const user = await getGalleryAuthenticatedUser(context);
    if (!user?.id) {
      return new Response(
        JSON.stringify({ success: false, message: 'No autenticado.' }),
        { status: 401, headers: JSON_HEADERS }
      );
    }

    const isSuperAdmin = Boolean((context.locals as any).isSuperAdmin);
    const canCreate = isSuperAdmin || (await hasPermission(user.id, 'galeria', 'create'));
    const canUpdate = isSuperAdmin || (await hasPermission(user.id, 'galeria', 'update'));

    if (!canCreate && !canUpdate) {
      return new Response(
        JSON.stringify({
          success: false,
          error: 'Forbidden',
          message: 'No tienes permisos para subir imágenes a la galería.',
        }),
        { status: 403, headers: JSON_HEADERS }
      );
    }

    const formData = await context.request.formData();
    const files = extractGalleryFiles(formData);
    const { urls } = await validateAndUploadGalleryFiles(files);

    return new Response(
      JSON.stringify({
        success: true,
        message:
          urls.length === 1
            ? 'Imagen subida exitosamente.'
            : `${urls.length} imágenes subidas exitosamente.`,
        urls,
      }),
      { status: 200, headers: JSON_HEADERS }
    );
  } catch (err: any) {
    const status = err instanceof GalleryUploadError ? err.status : 500;
    console.error('Error en POST /api/admin/gallery/upload:', err);
    return new Response(
      JSON.stringify({
        success: false,
        message: err?.message || 'Error interno al subir imágenes.',
      }),
      { status, headers: JSON_HEADERS }
    );
  }
};

