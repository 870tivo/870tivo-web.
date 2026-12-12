export const YOUTUBE_VIDEO_ID_REGEX = /^[a-zA-Z0-9_-]{11}$/;

export function isValidYouTubeVideoId(videoId: string): boolean {
  return YOUTUBE_VIDEO_ID_REGEX.test(videoId.trim());
}

export type VideoEmbedProvider = 'youtube' | 'vimeo';

export interface ParsedVideoEmbed {
  provider: VideoEmbedProvider;
  videoId: string;
  embedUrl: string;
  thumbnailUrl: string | null;
}

/**
 * Escapa caracteres especiales para inserción segura en HTML.
 */
export function escapeVideoHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function decodeBasicHtmlEntities(value: string): string {
  return value
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>');
}

/**
 * Normaliza una URL de YouTube/Vimeo o código `<iframe>` pegado hacia una URL `/embed/`
 * segura y válida para iframes embebidos.
 */
export function parseVideoEmbedUrl(rawInput: string): ParsedVideoEmbed | null {
  if (!rawInput || typeof rawInput !== 'string') return null;

  let candidate = rawInput.trim();
  if (!candidate) return null;

  // Si el usuario pegó un bloque <iframe>, extraer su atributo src
  if (/<iframe\b/i.test(candidate)) {
    const srcMatch = candidate.match(/\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
    const extracted = srcMatch?.[1] ?? srcMatch?.[2] ?? srcMatch?.[3] ?? '';
    candidate = decodeBasicHtmlEntities(extracted).trim();
    if (!candidate) return null;
  }

  if (/^\/\//.test(candidate)) {
    candidate = `https:${candidate}`;
  } else if (
    !/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(candidate) &&
    /^(?:www\.|m\.)?(?:youtube\.com|youtube-nocookie\.com|youtu\.be|vimeo\.com|player\.vimeo\.com)\//i.test(
      candidate
    )
  ) {
    candidate = `https://${candidate}`;
  }

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(candidate);
  } catch {
    return null;
  }

  if (parsedUrl.protocol !== 'https:' && parsedUrl.protocol !== 'http:') {
    return null;
  }

  const host = parsedUrl.hostname.toLowerCase().replace(/^www\./, '');
  const pathSegments = parsedUrl.pathname.split('/').filter(Boolean);

  // ── YouTube ─────────────────────────────────────────────────────────────────
  if (
    host === 'youtube.com' ||
    host === 'm.youtube.com' ||
    host === 'youtube-nocookie.com' ||
    host === 'youtu.be'
  ) {
    let videoId = '';

    if (host === 'youtu.be') {
      videoId = pathSegments[0] || '';
    } else if (parsedUrl.pathname.toLowerCase() === '/watch') {
      videoId = parsedUrl.searchParams.get('v') || '';
    } else if (
      pathSegments.length >= 2 &&
      ['embed', 'shorts', 'live', 'v'].includes(pathSegments[0].toLowerCase())
    ) {
      videoId = pathSegments[1] || '';
    }

    if (!YOUTUBE_VIDEO_ID_REGEX.test(videoId)) {
      return null;
    }

    return {
      provider: 'youtube',
      videoId,
      embedUrl: `https://www.youtube-nocookie.com/embed/${videoId}`,
      thumbnailUrl: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
    };
  }

  // ── Vimeo ───────────────────────────────────────────────────────────────────
  if (host === 'vimeo.com' || host === 'player.vimeo.com') {
    let videoId = '';
    let privacyHash = '';

    if (host === 'player.vimeo.com') {
      const match = parsedUrl.pathname.match(/^\/video\/(\d{5,15})/);
      if (match) {
        videoId = match[1];
      }
      const hParam = parsedUrl.searchParams.get('h') || '';
      if (/^[a-zA-Z0-9]+$/.test(hParam)) {
        privacyHash = hParam;
      }
    } else {
      // vimeo.com/<id>, vimeo.com/<id>/<hash>, /channels/<ch>/<id>, /groups/<g>/videos/<id>, /album/<a>/video/<id>
      if (pathSegments.length === 1 && /^\d{5,15}$/.test(pathSegments[0])) {
        videoId = pathSegments[0];
      } else if (
        pathSegments.length === 2 &&
        /^\d{5,15}$/.test(pathSegments[0]) &&
        /^[a-zA-Z0-9]+$/.test(pathSegments[1])
      ) {
        videoId = pathSegments[0];
        privacyHash = pathSegments[1];
      } else {
        for (let i = pathSegments.length - 1; i >= 0; i--) {
          if (/^\d{5,15}$/.test(pathSegments[i])) {
            videoId = pathSegments[i];
            break;
          }
        }
        const hParam = parsedUrl.searchParams.get('h') || '';
        if (/^[a-zA-Z0-9]+$/.test(hParam)) {
          privacyHash = hParam;
        }
      }
    }

    if (!/^\d{5,15}$/.test(videoId)) {
      return null;
    }

    return {
      provider: 'vimeo',
      videoId,
      embedUrl: `https://player.vimeo.com/video/${videoId}${privacyHash ? `?h=${privacyHash}` : ''}`,
      thumbnailUrl: null,
    };
  }

  return null;
}

/**
 * Construye el bloque HTML canónico y responsivo para un video embebido en artículos.
 */
export function buildResponsiveVideoHtml(params: {
  embedUrl: string;
  provider?: VideoEmbedProvider;
  videoId?: string;
  title?: string;
  caption?: string;
}): string {
  const inferredProvider: VideoEmbedProvider =
    params.provider ||
    (/vimeo\.com/i.test(params.embedUrl) ? 'vimeo' : 'youtube');

  const cleanCaption = params.caption?.trim() || '';
  const captionHtml = cleanCaption
    ? `<figcaption class="post-video-caption">${escapeVideoHtml(cleanCaption)}</figcaption>`
    : '';

  if (inferredProvider === 'youtube') {
    const resolvedId = (
      params.videoId?.trim() ||
      parseVideoEmbedUrl(params.embedUrl)?.videoId ||
      ''
    ).trim();

    if (!isValidYouTubeVideoId(resolvedId)) {
      return '';
    }

    const nocookieUrl = `https://www.youtube-nocookie.com/embed/${resolvedId}`;
    const thumbUrl = `https://i.ytimg.com/vi/${resolvedId}/hqdefault.jpg`;

    return `<figure class="post-video-block not-prose" data-video-embed="true" data-video-provider="youtube" data-video-src="${nocookieUrl}"><div class="youtube-lite-embed" data-youtube-lite="true" data-video-id="${resolvedId}"><img src="${thumbUrl}" alt="Reproducir video de YouTube" loading="lazy" decoding="async" class="youtube-lite-thumb" /><button type="button" class="youtube-lite-play" aria-label="Reproducir video de YouTube"><span class="youtube-lite-play-icon" aria-hidden="true"></span></button></div>${captionHtml}</figure>`;
  }

  const safeUrl = escapeVideoHtml(params.embedUrl.trim());
  const safeTitle = escapeVideoHtml((params.title || 'Video embebido 870tivo').trim());

  return `<figure class="post-video-block not-prose" data-video-embed="true" data-video-provider="${inferredProvider}" data-video-src="${safeUrl}"><div class="post-video-frame"><iframe src="${safeUrl}" title="${safeTitle}" loading="lazy" referrerpolicy="strict-origin-when-cross-origin" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share" allowfullscreen></iframe></div>${captionHtml}</figure>`;
}

