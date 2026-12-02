import type { APIRoute } from 'astro';
import { supabaseAdmin } from '../../../../lib/supabase';
import { hasPermission } from '../../../../lib/auth';

export const prerender = false;

const JSON_HEADERS = { 'Content-Type': 'application/json' };

const ALLOWED_IMAGE_MIME_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'image/avif',
  'image/svg+xml',
];

const ALLOWED_AUDIO_MIME_TYPES = [
  'audio/mpeg',
  'audio/mp3',
  'audio/ogg',
  'audio/wav',
  'audio/x-wav',
  'audio/wave',
  'audio/mp4',
  'audio/x-m4a',
  'audio/m4a',
  'audio/aac',
];

const EXTENSION_MIME_MAP: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
  avif: 'image/avif',
  svg: 'image/svg+xml',
  mp3: 'audio/mpeg',
  ogg: 'audio/ogg',
  wav: 'audio/wav',
  m4a: 'audio/mp4',
  aac: 'audio/aac',
};

const CANONICAL_AUDIO_MIME_MAP: Record<string, string> = {
  'audio/mp3': 'audio/mpeg',
  'audio/mpeg': 'audio/mpeg',
  'audio/ogg': 'audio/ogg',
  'audio/wav': 'audio/wav',
  'audio/x-wav': 'audio/wav',
  'audio/wave': 'audio/wav',
  'audio/mp4': 'audio/mp4',
  'audio/x-m4a': 'audio/mp4',
  'audio/m4a': 'audio/mp4',
  'audio/aac': 'audio/aac',
};

const MAX_IMAGE_SIZE_BYTES = 12 * 1024 * 1024; // 12 MB
const MAX_AUDIO_SIZE_BYTES = 25 * 1024 * 1024; // 25 MB
export const BLOG_BUCKET = 'blog-media';

function resolveMediaType(file: File): {
  mediaType: 'image' | 'audio' | null;
  mimeType: string;
  extension: string;
} {
  const ext = file.name.split('.').pop()?.toLowerCase() || '';
  let rawMime = (file.type || '').toLowerCase().trim();

  if (!rawMime || rawMime === 'application/octet-stream') {
    rawMime = EXTENSION_MIME_MAP[ext] || '';
  }

  if (ALLOWED_IMAGE_MIME_TYPES.includes(rawMime)) {
    return { mediaType: 'image', mimeType: rawMime, extension: ext || 'jpg' };
  }

  if (ALLOWED_AUDIO_MIME_TYPES.includes(rawMime)) {
    const canonical = CANONICAL_AUDIO_MIME_MAP[rawMime] || rawMime;
    return { mediaType: 'audio', mimeType: canonical, extension: ext || 'mp3' };
  }

  return { mediaType: null, mimeType: rawMime, extension: ext };
}

/**
 * Asegura que el bucket 'blog-media' exista en Supabase Storage con soporte para imágenes y audio.
 */
async function ensureBlogBucketExists() {
  try {
    const { data: buckets, error: listError } = await supabaseAdmin.storage.listBuckets();
    if (listError) {
      console.warn('Advertencia al listar buckets en Supabase:', listError.message);
      return;
    }

    const exists = buckets?.some((b) => b.name === BLOG_BUCKET);
    if (!exists) {
      const { error: createError } = await supabaseAdmin.storage.createBucket(BLOG_BUCKET, {
        public: true,
        fileSizeLimit: MAX_AUDIO_SIZE_BYTES,
      });
      if (createError) {
        console.warn(`No se pudo crear bucket "${BLOG_BUCKET}" automáticamente:`, createError.message);
      } else {
        console.log(`Bucket "${BLOG_BUCKET}" creado exitosamente con acceso público.`);
      }
    }
  } catch (err: any) {
    console.warn('Excepción al verificar/crear bucket blog-media:', err?.message || err);
  }
}

/**
 * POST /api/admin/posts/upload
 * Sube una imagen (portada/carrusel/secundaria) o archivo de audio al bucket 'blog-media' de Supabase Storage.
 */
export const POST: APIRoute = async ({ request, locals }) => {
  try {
    const user = (locals as any).user;
    if (!user?.id) {
      return new Response(
        JSON.stringify({ success: false, message: 'Sesión no válida o no autorizada.' }),
        { status: 401, headers: JSON_HEADERS }
      );
    }

    const canUpload =
      Boolean((locals as any).isSuperAdmin) ||
      (await hasPermission(user.id, 'publicaciones', 'create')) ||
      (await hasPermission(user.id, 'publicaciones', 'update'));

    if (!canUpload) {
      return new Response(
        JSON.stringify({
          success: false,
          error: 'Forbidden',
          message: 'No tienes permisos para subir archivos multimedia en publicaciones.',
        }),
        { status: 403, headers: JSON_HEADERS }
      );
    }

    const formData = await request.formData();
    const file = formData.get('file') as File | null;

    if (!file || !(file instanceof File) || file.size === 0) {
      return new Response(
        JSON.stringify({ success: false, message: 'No se ha adjuntado ningún archivo.' }),
        { status: 400, headers: JSON_HEADERS }
      );
    }

    const { mediaType, mimeType, extension } = resolveMediaType(file);

    if (!mediaType) {
      return new Response(
        JSON.stringify({
          success: false,
          message: `Formato de archivo no permitido (${file.type || extension || 'desconocido'}). Imágenes: JPG, PNG, WEBP, GIF, AVIF, SVG. Audio: MP3, OGG, WAV, M4A.`,
        }),
        { status: 400, headers: JSON_HEADERS }
      );
    }

    const maxBytes = mediaType === 'audio' ? MAX_AUDIO_SIZE_BYTES : MAX_IMAGE_SIZE_BYTES;
    if (file.size > maxBytes) {
      return new Response(
        JSON.stringify({
          success: false,
          message: `El archivo supera el tamaño máximo permitido (${(maxBytes / (1024 * 1024)).toFixed(0)} MB).`,
        }),
        { status: 400, headers: JSON_HEADERS }
      );
    }

    // Verificar / crear bucket si es necesario
    await ensureBlogBucketExists();

    const sanitizedName = file.name
      .replace(/\.[^/.]+$/, '')
      .toLowerCase()
      .replace(/[^a-z0-9_-]/g, '-')
      .slice(0, 32);

    const uniqueId = crypto.randomUUID().slice(0, 8);
    const folder = mediaType === 'audio' ? 'blog/audio' : 'blog';
    const defaultName = mediaType === 'audio' ? 'audio' : 'img';
    const storagePath = `${folder}/${Date.now()}-${sanitizedName || defaultName}-${uniqueId}.${extension}`;
    const fileBuffer = await file.arrayBuffer();

    const { error: uploadError } = await supabaseAdmin.storage
      .from(BLOG_BUCKET)
      .upload(storagePath, fileBuffer, {
        contentType: mimeType,
        cacheControl: '3600',
        upsert: false,
      });

    if (uploadError) {
      console.error('Error al subir a Supabase Storage (blog-media):', uploadError);
      return new Response(
        JSON.stringify({
          success: false,
          message: `Error al almacenar archivo: ${uploadError.message}`,
        }),
        { status: 500, headers: JSON_HEADERS }
      );
    }

    const { data: urlData } = supabaseAdmin.storage
      .from(BLOG_BUCKET)
      .getPublicUrl(storagePath);

    return new Response(
      JSON.stringify({
        success: true,
        message:
          mediaType === 'audio'
            ? 'Audio subido exitosamente a Supabase Storage.'
            : 'Imagen subida exitosamente a Supabase Storage.',
        url: urlData.publicUrl,
        fileName: file.name,
        storagePath,
        size: file.size,
        mediaType,
        mimeType,
      }),
      { status: 200, headers: JSON_HEADERS }
    );
  } catch (err: any) {
    console.error('Error no controlado en POST /api/admin/posts/upload:', err);
    return new Response(
      JSON.stringify({
        success: false,
        message: err?.message || 'Error inesperado al subir el archivo.',
      }),
      { status: 500, headers: JSON_HEADERS }
    );
  }
};
