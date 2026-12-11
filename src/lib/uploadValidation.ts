/**
 * src/lib/uploadValidation.ts
 * Validación estricta de archivos subidos (imágenes y audio) mediante:
 * 1. Allowlist cerrada de MIME (sin image/svg+xml y rechazando MIME vacío).
 * 2. Derivación exclusiva de extensión desde mapa MIME -> extensión (nunca desde file.name).
 * 3. Inspección de magic bytes del contenido binario real.
 */

export const SAFE_IMAGE_MIME_TO_EXT: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/avif': 'avif',
};

export const SAFE_AUDIO_MIME_TO_CANONICAL: Record<string, { mime: string; ext: string }> = {
  'audio/mpeg': { mime: 'audio/mpeg', ext: 'mp3' },
  'audio/mp3': { mime: 'audio/mpeg', ext: 'mp3' },
  'audio/wav': { mime: 'audio/wav', ext: 'wav' },
  'audio/x-wav': { mime: 'audio/wav', ext: 'wav' },
  'audio/wave': { mime: 'audio/wav', ext: 'wav' },
  'audio/ogg': { mime: 'audio/ogg', ext: 'ogg' },
  'audio/mp4': { mime: 'audio/mp4', ext: 'm4a' },
  'audio/x-m4a': { mime: 'audio/mp4', ext: 'm4a' },
  'audio/m4a': { mime: 'audio/mp4', ext: 'm4a' },
  'audio/aac': { mime: 'audio/aac', ext: 'aac' },
  'audio/webm': { mime: 'audio/webm', ext: 'webm' },
};

export type ValidatedUploadResult =
  | {
      valid: true;
      mediaType: 'image' | 'audio';
      mimeType: string;
      extension: string;
    }
  | {
      valid: false;
      error: string;
    };

function matchesAscii(bytes: Uint8Array, offset: number, text: string): boolean {
  if (bytes.length < offset + text.length) return false;
  for (let i = 0; i < text.length; i++) {
    if (bytes[offset + i] !== text.charCodeAt(i)) return false;
  }
  return true;
}

function isIsoBmff(bytes: Uint8Array): boolean {
  return bytes.length >= 12 && matchesAscii(bytes, 4, 'ftyp');
}

function isImageMagicBytesValid(mimeType: string, bytes: Uint8Array): boolean {
  if (bytes.length < 4) return false;

  switch (mimeType) {
    case 'image/jpeg':
      return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;

    case 'image/png':
      return (
        bytes.length >= 8 &&
        bytes[0] === 0x89 &&
        bytes[1] === 0x50 &&
        bytes[2] === 0x4e &&
        bytes[3] === 0x47 &&
        bytes[4] === 0x0d &&
        bytes[5] === 0x0a &&
        bytes[6] === 0x1a &&
        bytes[7] === 0x0a
      );

    case 'image/gif':
      return matchesAscii(bytes, 0, 'GIF87a') || matchesAscii(bytes, 0, 'GIF89a');

    case 'image/webp':
      return (
        bytes.length >= 12 &&
        matchesAscii(bytes, 0, 'RIFF') &&
        matchesAscii(bytes, 8, 'WEBP')
      );

    case 'image/avif': {
      if (!isIsoBmff(bytes)) return false;
      // Comprobar marca principal o marcas compatibles dentro del box ftyp
      const headerSlice = bytes.subarray(8, Math.min(bytes.length, 64));
      const ascii = String.fromCharCode(...headerSlice);
      return ascii.includes('avif') || ascii.includes('avis') || ascii.includes('mif1') || ascii.includes('msf1');
    }

    default:
      return false;
  }
}

function isAudioMagicBytesValid(canonicalMime: string, bytes: Uint8Array): boolean {
  if (bytes.length < 4) return false;

  switch (canonicalMime) {
    case 'audio/mpeg': {
      // Tag ID3v2 ("ID3") o encabezado de frame MPEG-1/2 Layer 1-3 (sync 11 bits)
      if (matchesAscii(bytes, 0, 'ID3')) return true;
      const b0 = bytes[0];
      const b1 = bytes[1];
      return b0 === 0xff && (b1 & 0xe0) === 0xe0 && (b1 & 0x18) !== 0x08 && (b1 & 0x06) !== 0x00;
    }

    case 'audio/wav':
      return (
        bytes.length >= 12 &&
        matchesAscii(bytes, 0, 'RIFF') &&
        matchesAscii(bytes, 8, 'WAVE')
      );

    case 'audio/ogg':
      return matchesAscii(bytes, 0, 'OggS');

    case 'audio/mp4':
      return isIsoBmff(bytes);

    case 'audio/aac':
      return (
        (bytes[0] === 0xff && (bytes[1] & 0xf6) === 0xf0) ||
        matchesAscii(bytes, 0, 'ID3') ||
        isIsoBmff(bytes)
      );

    case 'audio/webm':
      return (
        bytes[0] === 0x1a &&
        bytes[1] === 0x45 &&
        bytes[2] === 0xdf &&
        bytes[3] === 0xa3
      );

    default:
      return false;
  }
}

/**
 * Valida estrictamente un archivo de imagen (MIME no vacío en allowlist + magic bytes).
 * Nunca acepta SVG ni deriva extensión del nombre de archivo.
 */
export function validateImageUpload(
  mimeTypeRaw: string | null | undefined,
  buffer: ArrayBuffer | Uint8Array
): ValidatedUploadResult {
  const mimeType = (mimeTypeRaw || '').toLowerCase().trim();
  if (!mimeType) {
    return {
      valid: false,
      error: 'El archivo debe declarar un tipo MIME de imagen válido (JPG, PNG, WEBP, GIF o AVIF).',
    };
  }

  const extension = SAFE_IMAGE_MIME_TO_EXT[mimeType];
  if (!extension) {
    return {
      valid: false,
      error: `Formato de imagen no permitido (${mimeType}). Se aceptan únicamente: JPG, PNG, WEBP, GIF y AVIF.`,
    };
  }

  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  if (!isImageMagicBytesValid(mimeType, bytes)) {
    return {
      valid: false,
      error: `El contenido binario del archivo no coincide con el formato de imagen declarado (${mimeType}).`,
    };
  }

  return {
    valid: true,
    mediaType: 'image',
    mimeType,
    extension,
  };
}

/**
 * Valida un archivo de imagen o audio (para el módulo Blog) mediante allowlist MIME + magic bytes.
 */
export function validateBlogMediaUpload(
  mimeTypeRaw: string | null | undefined,
  buffer: ArrayBuffer | Uint8Array
): ValidatedUploadResult {
  const mimeType = (mimeTypeRaw || '').toLowerCase().trim();
  if (!mimeType) {
    return {
      valid: false,
      error: 'El archivo debe declarar un tipo MIME válido (imagen JPG/PNG/WEBP/GIF/AVIF o audio MP3/WAV/OGG/M4A/AAC/WEBM).',
    };
  }

  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);

  if (SAFE_IMAGE_MIME_TO_EXT[mimeType]) {
    return validateImageUpload(mimeType, bytes);
  }

  const audioSpec = SAFE_AUDIO_MIME_TO_CANONICAL[mimeType];
  if (audioSpec) {
    if (!isAudioMagicBytesValid(audioSpec.mime, bytes)) {
      return {
        valid: false,
        error: `El contenido binario del archivo no coincide con el formato de audio declarado (${mimeType}).`,
      };
    }
    return {
      valid: true,
      mediaType: 'audio',
      mimeType: audioSpec.mime,
      extension: audioSpec.ext,
    };
  }

  return {
    valid: false,
    error: `Formato de archivo no permitido (${mimeType}). Imágenes: JPG, PNG, WEBP, GIF, AVIF. Audio: MP3, WAV, OGG, M4A, AAC, WEBM.`,
  };
}

