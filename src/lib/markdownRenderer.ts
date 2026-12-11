import { Marked } from 'marked';
import sanitizeHtml, { type IOptions } from 'sanitize-html';
import { buildResponsiveVideoHtml, parseVideoEmbedUrl } from './videoEmbed';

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

const ALLOWED_VIDEO_IFRAME_HOSTS = [
  'www.youtube.com',
  'youtube.com',
  'www.youtube-nocookie.com',
  'player.vimeo.com',
  'vimeo.com',
];

function isSafeRelativeOrHttpUrl(rawUrl: string | undefined): boolean {
  if (!rawUrl) return false;
  const trimmed = rawUrl.trim();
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
  const trimmed = rawUrl.trim();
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

const EDITORIAL_SANITIZE_OPTIONS: IOptions = {
  allowedTags: [
    'h1',
    'h2',
    'h3',
    'h4',
    'h5',
    'h6',
    'p',
    'strong',
    'b',
    'em',
    'i',
    'u',
    's',
    'del',
    'blockquote',
    'ul',
    'ol',
    'li',
    'hr',
    'br',
    'code',
    'pre',
    'figure',
    'figcaption',
    'img',
    'a',
    'span',
    'div',
    'sub',
    'sup',
    'table',
    'thead',
    'tbody',
    'tr',
    'th',
    'td',
    'audio',
    'source',
    'iframe',
  ],
  disallowedTagsMode: 'discard',
  allowedAttributes: {
    a: ['href', 'title', 'target', 'rel'],
    img: ['src', 'alt', 'title', 'loading', 'width', 'height', 'class'],
    figure: [
      'class',
      'data-video-embed',
      'data-video-provider',
      'data-video-src',
      'data-audio-block',
      'data-editorial-image',
    ],
    figcaption: ['class'],
    div: ['class', 'data-carousel'],
    span: ['class'],
    strong: ['class'],
    p: ['class'],
    blockquote: ['class'],
    code: ['class'],
    pre: ['class'],
    h1: ['class'],
    h2: ['class'],
    h3: ['class'],
    h4: ['class'],
    ul: ['class'],
    ol: ['class'],
    li: ['class'],
    hr: ['class'],
    audio: ['controls', 'preload', 'class', 'src'],
    source: ['src', 'type'],
    iframe: [
      'src',
      'title',
      'loading',
      'referrerpolicy',
      'allow',
      'allowfullscreen',
    ],
  },
  allowedSchemes: ['http', 'https', 'mailto'],
  allowedSchemesByTag: {
    img: ['http', 'https'],
    audio: ['http', 'https'],
    source: ['http', 'https'],
    iframe: ['https'],
  },
  allowProtocolRelative: false,
  allowedIframeHostnames: ALLOWED_VIDEO_IFRAME_HOSTS,
  enforceHtmlBoundary: true,
  transformTags: {
    a: (tagName, attribs) => {
      const nextAttribs: Record<string, string> = {};
      if (isSafeLinkUrl(attribs.href)) {
        nextAttribs.href = attribs.href.trim();
      }
      if (attribs.title) {
        nextAttribs.title = attribs.title;
      }
      if (attribs.target === '_blank') {
        nextAttribs.target = '_blank';
        nextAttribs.rel = 'noopener noreferrer';
      } else if (attribs.rel) {
        nextAttribs.rel = 'noopener noreferrer';
      }
      return { tagName, attribs: nextAttribs };
    },
    img: (tagName, attribs) => {
      const nextAttribs: Record<string, string> = {};
      if (isSafeRelativeOrHttpUrl(attribs.src)) {
        nextAttribs.src = attribs.src.trim();
      }
      if (attribs.alt !== undefined) nextAttribs.alt = attribs.alt;
      if (attribs.title) nextAttribs.title = attribs.title;
      if (attribs.loading === 'lazy' || attribs.loading === 'eager') {
        nextAttribs.loading = attribs.loading;
      }
      if (attribs.class) nextAttribs.class = attribs.class;
      return { tagName, attribs: nextAttribs };
    },
    audio: (tagName, attribs) => {
      const nextAttribs: Record<string, string> = {
        controls: '',
      };
      if (attribs.preload === 'none' || attribs.preload === 'metadata' || attribs.preload === 'auto') {
        nextAttribs.preload = attribs.preload;
      } else {
        nextAttribs.preload = 'metadata';
      }
      if (attribs.class) nextAttribs.class = attribs.class;
      if (isSafeRelativeOrHttpUrl(attribs.src)) {
        nextAttribs.src = attribs.src.trim();
      }
      return { tagName, attribs: nextAttribs };
    },
    source: (tagName, attribs) => {
      const nextAttribs: Record<string, string> = {};
      if (isSafeRelativeOrHttpUrl(attribs.src)) {
        nextAttribs.src = attribs.src.trim();
      }
      if (attribs.type && /^audio\/[a-z0-9.+-]+$/i.test(attribs.type.trim())) {
        nextAttribs.type = attribs.type.trim();
      }
      return { tagName, attribs: nextAttribs };
    },
    iframe: (tagName, attribs) => {
      const parsed = parseVideoEmbedUrl(attribs.src || '');
      if (!parsed) {
        const emptyAttribs: Record<string, string> = {};
        return { tagName, attribs: emptyAttribs };
      }
      const safeAttribs: Record<string, string> = {
        src: parsed.embedUrl,
        title: (attribs.title || 'Video embebido 870tivo').trim(),
        loading: 'lazy',
        referrerpolicy: 'strict-origin-when-cross-origin',
        allow:
          'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share',
        allowfullscreen: '',
      };
      return {
        tagName,
        attribs: safeAttribs,
      };
    },
  },
  exclusiveFilter: (frame) => {
    if (frame.tag === 'iframe') {
      return !parseVideoEmbedUrl(frame.attribs.src || '');
    }
    if (frame.tag === 'img') {
      return !isSafeRelativeOrHttpUrl(frame.attribs.src);
    }
    if (frame.tag === 'source') {
      return !isSafeRelativeOrHttpUrl(frame.attribs.src);
    }
    return false;
  },
};

/**
 * Sanitiza HTML editorial mediante un parser HTML5 real (sanitize-html / htmlparser2)
 * con lista blanca estricta de etiquetas, atributos y esquemas seguros.
 */
function sanitizeEditorialHtml(html: string): string {
  return sanitizeHtml(html, EDITORIAL_SANITIZE_OPTIONS);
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
 * Normaliza embeds de YouTube/Vimeo y sanitiza la salida final con parser HTML5 real.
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
