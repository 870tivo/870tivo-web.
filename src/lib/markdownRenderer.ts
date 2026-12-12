import { Marked } from 'marked';
import { FilterXSS, type IFilterXSSOptions } from 'xss';
import {
  buildResponsiveVideoHtml,
  isValidYouTubeVideoId,
  parseVideoEmbedUrl,
} from './videoEmbed';

/**
 * Clases tipográficas compartidas entre la vista pública `/blog/[slug]`
 * y la Vista Previa en Vivo del editor administrativo.
 */
export const EDITORIAL_PROSE_CLASSES = [
  'prose prose-invert prose-lg md:prose-xl',
  'prose-p:font-sans prose-p:text-zinc-300 prose-p:leading-relaxed prose-p:font-normal',
  'prose-headings:font-serif prose-headings:text-white prose-headings:font-bold',
  'prose-h2:text-3xl prose-h2:mt-12 prose-h2:mb-4',
  'prose-h3:text-2xl prose-h3:mt-10 prose-h3:mb-3',
  'prose-a:text-[#E4572E] prose-a:no-underline hover:prose-a:underline',
  'prose-strong:text-white prose-strong:font-bold',
  'prose-em:text-zinc-300 prose-em:italic',
  'prose-blockquote:border-l-[#E4572E] prose-blockquote:border-l-4 prose-blockquote:pl-6',
  'prose-blockquote:text-zinc-400 prose-blockquote:not-italic prose-blockquote:font-serif prose-blockquote:text-xl',
  'prose-hr:border-zinc-800 prose-hr:my-10',
  'prose-img:rounded-sm prose-img:border prose-img:border-zinc-800',
  'prose-ul:text-zinc-300 prose-ol:text-zinc-300 prose-li:marker:text-[#E4572E]',
  'max-w-none',
].join(' ');

const editorialMarked = new Marked({
  gfm: true,
  breaks: false,
});

// Desactivar encabezados Setext (línea de `---` o `===` pegada debajo de un párrafo)
// para evitar que un separador horizontal agrande el párrafo anterior a <h2>.
editorialMarked.use({
  tokenizer: {
    lheading() {
      return undefined;
    },
  },
});

function escapeAttrValue(value: string): string {
  return value
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function decodeAttrEntitiesForUrl(raw: string): string {
  const decoded = raw
    .replace(/&quot;/gi, '"')
    .replace(/&amp;/gi, '&')
    .replace(/&#(\d+);?/g, (_, dec: string) => {
      const code = Number.parseInt(dec, 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : '';
    })
    .replace(/&#x([0-9a-f]+);?/gi, (_, hex: string) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : '';
    })
    .replace(/&colon;?/gi, ':')
    .replace(/&newline;?/gi, ' ');

  let cleaned = '';
  for (let i = 0; i < decoded.length; i++) {
    cleaned += decoded.charCodeAt(i) < 32 ? ' ' : decoded.charAt(i);
  }
  return cleaned.trim();
}

function isSafeRelativeOrHttpUrl(rawUrl: string | undefined): boolean {
  if (!rawUrl) return false;
  const trimmed = decodeAttrEntitiesForUrl(rawUrl);
  if (!trimmed) return false;
  if (trimmed.startsWith('/')) {
    return !trimmed.startsWith('//');
  }
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function isSafeLinkUrl(rawUrl: string | undefined): boolean {
  if (!rawUrl) return false;
  const trimmed = decodeAttrEntitiesForUrl(rawUrl);
  if (!trimmed) return false;
  if (trimmed.startsWith('#')) return true;
  if (trimmed.startsWith('/')) {
    return !trimmed.startsWith('//');
  }
  try {
    const parsed = new URL(trimmed);
    return (
      parsed.protocol === 'http:' ||
      parsed.protocol === 'https:' ||
      parsed.protocol === 'mailto:'
    );
  } catch {
    return false;
  }
}

const EDITORIAL_XSS_OPTIONS: IFilterXSSOptions = {
  whiteList: {
    h1: ['class'],
    h2: ['class'],
    h3: ['class'],
    h4: ['class'],
    h5: ['class'],
    h6: ['class'],
    p: ['class'],
    strong: ['class'],
    b: [],
    em: [],
    i: [],
    u: [],
    s: [],
    del: [],
    blockquote: ['class'],
    ul: ['class'],
    ol: ['class'],
    li: ['class'],
    hr: ['class'],
    br: [],
    code: ['class'],
    pre: ['class'],
    figure: [
      'class',
      'data-video-embed',
      'data-video-provider',
      'data-video-src',
      'data-audio-block',
      'data-editorial-image',
    ],
    figcaption: ['class'],
    img: ['src', 'alt', 'title', 'loading', 'decoding', 'width', 'height', 'class'],
    a: ['href', 'title', 'target', 'rel'],
    button: ['type', 'class', 'aria-label'],
    span: ['class', 'aria-hidden'],
    div: ['class', 'data-carousel', 'data-youtube-lite', 'data-video-id'],
    sub: [],
    sup: [],
    table: [],
    thead: [],
    tbody: [],
    tr: [],
    th: [],
    td: [],
    audio: ['controls', 'preload', 'class', 'src'],
    video: ['controls', 'preload', 'class', 'src', 'poster', 'width', 'height', 'playsinline'],
    source: ['src', 'type'],
    iframe: ['src', 'title', 'loading', 'referrerpolicy', 'allow', 'allowfullscreen'],
  },
  stripIgnoreTag: true,
  stripIgnoreTagBody: ['script', 'style', 'object', 'embed', 'noscript', 'template'],
  css: false,
  allowCommentTag: false,
  onTagAttr: (tag, name, value, isWhiteAttr) => {
    const tagName = tag.toLowerCase();
    const attrName = name.toLowerCase();

    if (!isWhiteAttr || attrName.startsWith('on')) {
      return '';
    }

    if (tagName === 'a') {
      if (attrName === 'href') {
        const cleanUrl = decodeAttrEntitiesForUrl(value);
        return isSafeLinkUrl(cleanUrl) ? `href="${escapeAttrValue(cleanUrl)}"` : '';
      }
      if (attrName === 'target') {
        return value.trim() === '_blank' ? 'target="_blank"' : '';
      }
      if (attrName === 'rel') {
        return 'rel="noopener noreferrer"';
      }
    }

    if (
      attrName === 'src' &&
      (tagName === 'img' || tagName === 'audio' || tagName === 'video' || tagName === 'source')
    ) {
      const cleanUrl = decodeAttrEntitiesForUrl(value);
      return isSafeRelativeOrHttpUrl(cleanUrl) ? `src="${escapeAttrValue(cleanUrl)}"` : '';
    }

    if (tagName === 'video' && attrName === 'poster') {
      const cleanUrl = decodeAttrEntitiesForUrl(value);
      return isSafeRelativeOrHttpUrl(cleanUrl) ? `poster="${escapeAttrValue(cleanUrl)}"` : '';
    }

    if (tagName === 'iframe' && attrName === 'src') {
      const cleanUrl = decodeAttrEntitiesForUrl(value);
      const parsed = parseVideoEmbedUrl(cleanUrl);
      return parsed ? `src="${escapeAttrValue(parsed.embedUrl)}"` : '';
    }

    if (tagName === 'figure' && attrName === 'data-video-src') {
      const cleanUrl = decodeAttrEntitiesForUrl(value);
      const parsed = parseVideoEmbedUrl(cleanUrl);
      return parsed ? `data-video-src="${escapeAttrValue(parsed.embedUrl)}"` : '';
    }

    if (tagName === 'div' && attrName === 'data-youtube-lite') {
      return value.trim() === 'true' ? 'data-youtube-lite="true"' : '';
    }

    if (tagName === 'div' && attrName === 'data-video-id') {
      const cleanId = value.trim();
      return isValidYouTubeVideoId(cleanId) ? `data-video-id="${cleanId}"` : '';
    }

    if (tagName === 'img' && attrName === 'decoding') {
      const v = value.trim().toLowerCase();
      return v === 'async' || v === 'sync' || v === 'auto' ? `decoding="${v}"` : '';
    }

    if (tagName === 'button' && attrName === 'type') {
      return value.trim().toLowerCase() === 'button' ? 'type="button"' : '';
    }

    if (tagName === 'span' && attrName === 'aria-hidden') {
      return value.trim().toLowerCase() === 'true' ? 'aria-hidden="true"' : '';
    }

    if ((tagName === 'img' || tagName === 'iframe') && attrName === 'loading') {
      const v = value.trim().toLowerCase();
      return v === 'lazy' || v === 'eager' ? `loading="${v}"` : '';
    }

    if (
      (tagName === 'img' || tagName === 'video') &&
      (attrName === 'width' || attrName === 'height')
    ) {
      const v = value.trim();
      return /^\d{1,5}$/.test(v) ? `${attrName}="${v}"` : '';
    }

    if ((tagName === 'audio' || tagName === 'video') && attrName === 'preload') {
      const v = value.trim().toLowerCase();
      return v === 'none' || v === 'metadata' || v === 'auto' ? `preload="${v}"` : '';
    }

    if (tagName === 'source' && attrName === 'type') {
      const v = value.trim();
      return /^(?:audio|video)\/[a-z0-9.+-]+$/i.test(v)
        ? `type="${escapeAttrValue(v)}"`
        : '';
    }

    if (tagName === 'iframe' && attrName === 'referrerpolicy') {
      return 'referrerpolicy="strict-origin-when-cross-origin"';
    }

    if (tagName === 'iframe' && attrName === 'allow') {
      return 'allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"';
    }

    if (attrName === 'controls' || attrName === 'allowfullscreen' || attrName === 'playsinline') {
      return attrName;
    }

    return `${attrName}="${escapeAttrValue(value)}"`;
  },
};

const editorialXss = new FilterXSS(EDITORIAL_XSS_OPTIONS);

/**
 * Sanitiza HTML editorial mediante `xss` (FilterXSS) con lista blanca estricta
 * de etiquetas, atributos, protocolos seguros e invariantes por etiqueta.
 */
export function sanitizeEditorialHtml(html: string): string {
  if (!html || typeof html !== 'string') return '';

  let clean = editorialXss.process(html);

  // Forzar rel="noopener noreferrer" en enlaces con target="_blank"
  clean = clean.replace(/<a\b([^>]*)>/gi, (full, attrs: string) => {
    if (/\btarget\s*=\s*"_blank"/i.test(attrs)) {
      if (/\brel\s*=/i.test(attrs)) {
        const updated = attrs.replace(/\brel\s*=\s*"[^"]*"/gi, 'rel="noopener noreferrer"');
        return `<a${updated}>`;
      }
      return `<a${attrs} rel="noopener noreferrer">`;
    }
    return full;
  });

  // Garantizar que data-youtube-lite solo sobreviva si data-video-id es válido
  clean = clean.replace(/<div\b([^>]*)>/gi, (full, attrs: string) => {
    if (/\bdata-youtube-lite\s*=\s*"true"/i.test(attrs)) {
      const videoId = extractAttr(attrs, 'data-video-id');
      if (!isValidYouTubeVideoId(videoId)) {
        const cleanedAttrs = attrs
          .replace(/\s*\bdata-youtube-lite\s*=\s*"[^"]*"/gi, '')
          .replace(/\s*\bdata-video-id\s*=\s*"[^"]*"/gi, '');
        return `<div${cleanedAttrs}>`;
      }
    }
    return full;
  });

  // Eliminar iframes sin src de embed válido (YouTube / Vimeo) y reforzar atributos seguros
  clean = clean.replace(
    /<iframe\b([^>]*)>([\s\S]*?)<\/iframe>|<iframe\b([^>]*?)\s*\/?>/gi,
    (_full, attrsPair?: string, inner?: string, attrsSelf?: string) => {
      const attrs = attrsPair ?? attrsSelf ?? '';
      const src = extractAttr(attrs, 'src');
      if (!src || !parseVideoEmbedUrl(src)) {
        return '';
      }
      let nextAttrs = attrs;
      if (!/\bloading\s*=/i.test(nextAttrs)) {
        nextAttrs += ' loading="lazy"';
      }
      if (!/\breferrerpolicy\s*=/i.test(nextAttrs)) {
        nextAttrs += ' referrerpolicy="strict-origin-when-cross-origin"';
      }
      return `<iframe${nextAttrs}>${inner ?? ''}</iframe>`;
    }
  );

  // Eliminar <img> y <source> sin src seguro válido
  clean = clean.replace(/<(img|source)\b([^>]*?)\s*\/?>/gi, (full, _tag: string, attrs: string) => {
    const src = extractAttr(attrs, 'src');
    return isSafeRelativeOrHttpUrl(src) ? full : '';
  });

  // Garantizar controls y preload en bloques <audio>
  clean = clean.replace(/<audio\b([^>]*)>/gi, (_, attrs: string) => {
    let nextAttrs = attrs;
    if (!/\bcontrols\b/i.test(nextAttrs)) {
      nextAttrs = ` controls${nextAttrs}`;
    }
    if (!/\bpreload\s*=/i.test(nextAttrs)) {
      nextAttrs = `${nextAttrs} preload="metadata"`;
    }
    return `<audio${nextAttrs}>`;
  });

  return clean;
}

function extractAttr(attrs: string, attrName: string): string {
  const regex = new RegExp(
    `\\b${attrName}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`,
    'i'
  );
  const match = attrs.match(regex);
  const raw = match?.[1] ?? match?.[2] ?? match?.[3] ?? '';
  return raw.replace(/&amp;/gi, '&').trim();
}

function normalizeVideoEmbeds(html: string): string {
  const preservedBlocks: string[] = [];

  const preserve = (blockHtml: string): string => {
    const index = preservedBlocks.length;
    preservedBlocks.push(blockHtml);
    return `<!--__VIDEO_BLOCK_${index}__-->`;
  };

  // 1. Bloques canónicos <figure ... data-video-embed="true" ...>...</figure>
  let result = html.replace(
    /<figure\b([^>]*data-video-embed=["']true["'][^>]*)>([\s\S]*?)<\/figure>/gi,
    (fullMatch, figureAttrs: string, innerHtml: string) => {
      const iframeMatch = innerHtml.match(/<iframe\b([^>]*)>/i);
      const iframeAttrs = iframeMatch?.[1] || '';
      const rawSrc =
        extractAttr(iframeAttrs, 'src') || extractAttr(figureAttrs, 'data-video-src');
      const parsed = parseVideoEmbedUrl(rawSrc);
      if (!parsed) {
        return '';
      }

      const title = extractAttr(iframeAttrs, 'title') || 'Video embebido 870tivo';
      const captionMatch = innerHtml.match(/<figcaption\b[^>]*>([\s\S]*?)<\/figcaption>/i);
      const caption = captionMatch
        ? captionMatch[1].replace(/<[^>]+>/g, '').trim()
        : '';

      if (!rawSrc && !fullMatch) return '';

      return preserve(
        buildResponsiveVideoHtml({
          embedUrl: parsed.embedUrl,
          provider: parsed.provider,
          videoId: parsed.videoId,
          title,
          caption,
        })
      );
    }
  );

  // 2. Bloques legacy <div class="...aspect-video..."><iframe ...></iframe></div>
  result = result.replace(
    /(?:<!--\s*Video Embed Responsive\s*-->\s*)?<div\b[^>]*class=["'][^"']*aspect-video[^"']*["'][^>]*>\s*<iframe\b([^>]*)>[\s\S]*?<\/iframe>\s*<\/div>/gi,
    (_, iframeAttrs: string) => {
      const rawSrc = extractAttr(iframeAttrs, 'src');
      const parsed = parseVideoEmbedUrl(rawSrc);
      if (!parsed) {
        return '';
      }

      const title = extractAttr(iframeAttrs, 'title') || 'Video embebido 870tivo';
      return preserve(
        buildResponsiveVideoHtml({
          embedUrl: parsed.embedUrl,
          provider: parsed.provider,
          videoId: parsed.videoId,
          title,
        })
      );
    }
  );

  // 3. Cualquier <iframe> suelto restante (con o sin <p> envolvente de marked)
  result = result.replace(
    /(?:<p>\s*)?<iframe\b([^>]*)>[\s\S]*?<\/iframe>(?:\s*<\/p>)?/gi,
    (_, iframeAttrs: string) => {
      const rawSrc = extractAttr(iframeAttrs, 'src');
      const parsed = parseVideoEmbedUrl(rawSrc);
      if (!parsed) {
        return '';
      }

      const title = extractAttr(iframeAttrs, 'title') || 'Video embebido 870tivo';
      return buildResponsiveVideoHtml({
        embedUrl: parsed.embedUrl,
        provider: parsed.provider,
        videoId: parsed.videoId,
        title,
      });
    }
  );

  // 4. Restaurar bloques canónicos preservados
  return result.replace(/<!--__VIDEO_BLOCK_(\d+)__-->/g, (_, idxStr: string) => {
    const idx = Number(idxStr);
    return Number.isInteger(idx) && preservedBlocks[idx] ? preservedBlocks[idx] : '';
  });
}

/**
 * Renderiza contenido editorial (Markdown + HTML embebido) de forma idéntica
 * entre la vista pública SSR y la Vista Previa en Vivo del panel administrativo.
 * Normaliza embeds de YouTube/Vimeo y sanitiza la salida final con `xss` (FilterXSS).
 */
export function renderEditorialMarkdown(rawContent: string | null | undefined): string {
  if (!rawContent || typeof rawContent !== 'string' || !rawContent.trim()) {
    return '';
  }

  try {
    const parsedHtml = editorialMarked.parse(rawContent, { async: false }) as string;
    const withNormalizedVideos = normalizeVideoEmbeds(parsedHtml);
    return sanitizeEditorialHtml(withNormalizedVideos);
  } catch {
    return sanitizeEditorialHtml(normalizeVideoEmbeds(rawContent));
  }
}
