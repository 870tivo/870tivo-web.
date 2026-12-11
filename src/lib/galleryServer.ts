import { supabaseAdmin, supabase as defaultSupabase } from './supabase';
import { validateImageUpload } from './uploadValidation';
import {
  GALLERY_BUCKET,
  MAX_FILE_SIZE_BYTES,
} from '../types/gallery';

export const MAX_GALLERY_FILES_PER_REQUEST = 12;

/**
 * Obtiene y valida el usuario autenticado para endpoints de galería.
 */
export async function getGalleryAuthenticatedUser(context: { locals: any; cookies: any }) {
  if (context.locals?.user?.id) {
    return context.locals.user;
  }

  const supabase = context.locals?.supabase || defaultSupabase;

  try {
    const { data, error } = await supabase.auth.getUser();
    if (data?.user?.id && !error) {
      return data.user;
    }
  } catch {
    // Continuar con cookies
  }

  const accessToken = context.cookies?.get('sb-access-token')?.value;
  const refreshToken = context.cookies?.get('sb-refresh-token')?.value;

  if (accessToken) {
    try {
      const { data, error } = await defaultSupabase.auth.getUser(accessToken);
      if (data?.user?.id && !error) {
        return data.user;
      }

      if (refreshToken) {
        const { data: refreshData, error: refreshError } = await defaultSupabase.auth.setSession({
          access_token: accessToken,
          refresh_token: refreshToken,
        });

        if (refreshData?.user?.id && !refreshError) {
          if (refreshData.session && context.cookies?.set) {
            context.cookies.set('sb-access-token', refreshData.session.access_token, {
              path: '/',
              maxAge: refreshData.session.expires_in,
              sameSite: 'lax',
              secure: import.meta.env.PROD,
              httpOnly: true,
            });
            context.cookies.set('sb-refresh-token', refreshData.session.refresh_token, {
              path: '/',
              maxAge: 60 * 60 * 24 * 7,
              sameSite: 'lax',
              secure: import.meta.env.PROD,
              httpOnly: true,
            });
          }
          return refreshData.user;
        }
      }
    } catch (cookieErr) {
      console.error('Error validando cookie de sesión en gallery API:', cookieErr);
    }
  }

  return null;
}

/**
 * Extrae uno o varios archivos File desde FormData (`files` o fallback `file`).
 */
export function extractGalleryFiles(formData: FormData): File[] {
  const multi = formData.getAll('files');
  const raw = multi.length > 0 ? multi : formData.getAll('file');
  return raw.filter((entry): entry is File => entry instanceof File && entry.size > 0);
}

export class GalleryUploadError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

/**
 * Valida y sube múltiples imágenes al bucket `gallery-media` preservando el orden.
 * Si falla una subida intermedia, limpia los archivos ya subidos en la misma operación.
 */
export async function validateAndUploadGalleryFiles(
  files: File[]
): Promise<{ urls: string[]; storagePaths: string[] }> {
  if (files.length === 0) {
    throw new GalleryUploadError('Debes adjuntar al menos una imagen.', 400);
  }

  if (files.length > MAX_GALLERY_FILES_PER_REQUEST) {
    throw new GalleryUploadError(
      `Puedes subir un máximo de ${MAX_GALLERY_FILES_PER_REQUEST} imágenes por operación.`,
      400
    );
  }

  const preparedFiles: Array<{
    file: File;
    buffer: ArrayBuffer;
    mimeType: string;
    extension: string;
  }> = [];

  for (const file of files) {
    if (file.size > MAX_FILE_SIZE_BYTES) {
      throw new GalleryUploadError(
        `El archivo "${file.name}" excede el peso máximo permitido (${(MAX_FILE_SIZE_BYTES / (1024 * 1024)).toFixed(0)}MB).`,
        400
      );
    }

    const buffer = await file.arrayBuffer();
    const validated = validateImageUpload(file.type, buffer);
    if (!validated.valid) {
      throw new GalleryUploadError(validated.error, 400);
    }

    preparedFiles.push({
      file,
      buffer,
      mimeType: validated.mimeType,
      extension: validated.extension,
    });
  }

  const urls: string[] = [];
  const storagePaths: string[] = [];

  for (const item of preparedFiles) {
    const uniqueFileName = `${Date.now()}-${crypto.randomUUID().slice(0, 8)}.${item.extension}`;
    const storagePath = `uploads/${uniqueFileName}`;

    const { error: uploadError } = await supabaseAdmin.storage
      .from(GALLERY_BUCKET)
      .upload(storagePath, item.buffer, {
        contentType: item.mimeType,
        cacheControl: '3600',
        upsert: false,
      });

    if (uploadError) {
      if (storagePaths.length > 0) {
        await supabaseAdmin.storage.from(GALLERY_BUCKET).remove(storagePaths);
      }
      throw new GalleryUploadError(`Error al subir la imagen "${item.file.name}": ${uploadError.message}`, 500);
    }

    const { data: urlData } = supabaseAdmin.storage
      .from(GALLERY_BUCKET)
      .getPublicUrl(storagePath);

    storagePaths.push(storagePath);
    urls.push(urlData.publicUrl);
  }

  return { urls, storagePaths };
}

/**
 * Elimina de Supabase Storage las URLs pertenecientes al bucket `gallery-media`.
 */
export async function removeGalleryStorageUrls(urls: string[]): Promise<void> {
  if (!urls || urls.length === 0) return;

  try {
    const publicUrlBase = supabaseAdmin.storage.from(GALLERY_BUCKET).getPublicUrl('').data.publicUrl;
    const relativePaths = urls
      .map((u) => (typeof u === 'string' && publicUrlBase ? u.replace(publicUrlBase, '') : ''))
      .filter((p, idx) => Boolean(p) && p !== urls[idx]);

    if (relativePaths.length > 0) {
      const { error: removeError } = await supabaseAdmin.storage
        .from(GALLERY_BUCKET)
        .remove(relativePaths);

      if (removeError) {
        console.warn('No se pudieron eliminar algunos archivos de Storage (no crítico):', removeError.message);
      }
    }
  } catch (storageErr) {
    console.warn('Error limpiando archivos de Storage:', storageErr);
  }
}

