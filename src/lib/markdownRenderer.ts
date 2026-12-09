import { Marked } from 'marked';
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

function sanitizeEditorialHtml(html: string): string {
  return html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '')
    .replace(/<\/?(?:object|embed|applet|meta|link|base)\b[^>]*>/gi, '')
    .replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(
      /(\b(?:href|src)\s*=\s*["'])\s*(?:javascript|vbscript):[^"']*(["'])/gi,
      '$1#$2'
    );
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
 */
export function renderEditorialMarkdown(rawContent: string | null | undefined): string {
  if (!rawContent || typeof rawContent !== 'string' || !rawContent.trim()) {
    return '';
  }

  try {
    const parsedHtml = editorialMarked.parse(rawContent, { async: false }) as string;
    const sanitized = sanitizeEditorialHtml(parsedHtml);
    return normalizeVideoEmbeds(sanitized);
  } catch {
    return normalizeVideoEmbeds(sanitizeEditorialHtml(rawContent));
  }
}

