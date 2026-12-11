import { Node, type Editor } from '@tiptap/core';
import { NodeSelection, TextSelection } from '@tiptap/pm/state';
import { ReactNodeViewRenderer, type ReactNodeViewProps } from '@tiptap/react';
import type { ComponentType } from 'react';
import { renderEditorialMarkdown } from './markdownRenderer';
import { parseVideoEmbedUrl } from './videoEmbed';

export interface SavedEditorSelection {
  from: number;
  to: number;
}

export interface CarouselSlideAttr {
  src: string;
  alt: string;
  caption: string;
}

const PRESERVED_BLOCK_SELECTOR =
  '[data-carousel="true"], [data-audio-block="true"], [data-video-embed="true"], [data-editorial-image="true"]';

/**
 * Convierte contenido antiguo (Markdown o HTML mixto) en HTML normalizado listo
 * para hidratar los nodos visuales de TipTap sin perder bloques multimedia.
 */
export function prepareEditorialHtmlForEditor(rawContent: string): string {
  if (!rawContent || typeof rawContent !== 'string' || !rawContent.trim()) {
    return '';
  }

  const rendered = renderEditorialMarkdown(rawContent);
  if (!rendered.trim()) return '';

  if (typeof DOMParser === 'undefined') {
    return rendered;
  }

  try {
    const parser = new DOMParser();
    const doc = parser.parseFromString(`<body>${rendered}</body>`, 'text/html');
    const body = doc.body;

    // Convertir imágenes sueltas heredadas (<p><img ...><br><em>caption</em></p> o <p><img></p> + <p><em>caption</em></p>)
    // en bloques canónicos figure[data-editorial-image="true"]
    const children = Array.from(body.children);
    for (let i = 0; i < children.length; i++) {
      const el = children[i];
      if (el.tagName !== 'P') continue;

      const imgs = el.querySelectorAll('img');
      if (imgs.length !== 1) continue;

      // Verificar que no haya texto suelto relevante aparte de la imagen y un posible <em>
      const clone = el.cloneNode(true) as HTMLElement;
      const clonedImg = clone.querySelector('img');
      const clonedEm = clone.querySelector('em, i');
      let inlineCaption = '';

      if (clonedEm) {
        inlineCaption = (clonedEm.textContent || '').trim();
        clonedEm.remove();
      }
      clonedImg?.remove();
      clone.querySelectorAll('br').forEach((br) => br.remove());

      const remainingText = (clone.textContent || '').trim();
      if (remainingText.length > 0) continue;

      const img = imgs[0];
      const src = (img.getAttribute('src') || '').trim();
      if (!src) continue;
      const alt = (img.getAttribute('alt') || '').trim();

      let caption = inlineCaption;

      // Si no tenía <em> dentro del mismo <p>, revisar si el siguiente <p> es únicamente un pie de foto en cursiva
      if (!caption && i + 1 < children.length) {
        const nextEl = children[i + 1];
        if (nextEl.tagName === 'P' && nextEl.children.length === 1 && (nextEl.children[0].tagName === 'EM' || nextEl.children[0].tagName === 'I')) {
          const onlyEmText = (nextEl.children[0].textContent || '').trim();
          const fullText = (nextEl.textContent || '').trim();
          if (onlyEmText && onlyEmText === fullText && /^(fotograf[ií]a|foto|cr[eé]dito|imagen|fuente)\s*:/i.test(onlyEmText)) {
            caption = onlyEmText;
            nextEl.remove();
            i++;
          }
        }
      }

      const figure = doc.createElement('figure');
      figure.className = 'post-image-block not-prose';
      figure.setAttribute('data-editorial-image', 'true');

      const newImg = doc.createElement('img');
      newImg.setAttribute('src', src);
      newImg.setAttribute('alt', alt || caption || 'Imagen del artículo');
      newImg.setAttribute('loading', 'lazy');
      figure.appendChild(newImg);

      if (caption) {
        const figcaption = doc.createElement('figcaption');
        figcaption.className = 'post-image-caption';
        figcaption.textContent = caption;
        figure.appendChild(figcaption);
      }

      el.replaceWith(figure);
    }

    return body.innerHTML.trim();
  } catch {
    return rendered;
  }
}

function isSafeLinkHref(href: string): boolean {
  const clean = href.trim().toLowerCase();
  if (!clean) return false;
  if (clean.startsWith('javascript:') || clean.startsWith('vbscript:') || clean.startsWith('data:')) {
    return false;
  }
  return (
    clean.startsWith('http://') ||
    clean.startsWith('https://') ||
    clean.startsWith('/') ||
    clean.startsWith('#') ||
    clean.startsWith('mailto:')
  );
}

function isSafeMediaSrc(src: string): boolean {
  const clean = src.trim().toLowerCase();
  return (
    clean.startsWith('https://') ||
    clean.startsWith('http://') ||
    clean.startsWith('/') ||
    clean.startsWith('data:image/') ||
    clean.startsWith('blob:')
  );
}

/**
 * Limpia HTML pegado desde Word, Google Docs u otros editores externos,
 * eliminando estilos basura inline y conservando la estructura semántica editorial.
 */
export function cleanPastedWordDocsHtml(html: string): string {
  if (!html || typeof html !== 'string') return '';
  if (typeof DOMParser === 'undefined') return html;

  try {
    const parser = new DOMParser();
    const doc = parser.parseFromString(html, 'text/html');
    const body = doc.body;

    // 1. Eliminar etiquetas no deseadas de raíz
    body
      .querySelectorAll('style, meta, link, script, title, xml, head, noscript')
      .forEach((el) => el.remove());

    // Eliminar comentarios HTML (ej. <!--StartFragment-->)
    const commentWalker = doc.createTreeWalker(body, 128 /* NodeFilter.SHOW_COMMENT */);
    const commentsToRemove: Comment[] = [];
    let currentComment = commentWalker.nextNode();
    while (currentComment) {
      commentsToRemove.push(currentComment as Comment);
      currentComment = commentWalker.nextNode();
    }
    commentsToRemove.forEach((c) => c.parentNode?.removeChild(c));

    const unwrapElement = (el: Element) => {
      const parent = el.parentNode;
      if (!parent) return;
      while (el.firstChild) {
        parent.insertBefore(el.firstChild, el);
      }
      parent.removeChild(el);
    };

    const sanitizeNodeTree = (root: Element) => {
      const elements = Array.from(root.querySelectorAll('*')).reverse();

      for (const el of elements) {
        if (el.closest(PRESERVED_BLOCK_SELECTOR)) {
          continue;
        }

        const tag = el.tagName.toUpperCase();
        const styleAttr = (el.getAttribute('style') || '').toLowerCase();

        // Google Docs envuelve todo en <b style="font-weight:normal" id="docs-internal-guid-...">
        if (
          tag === 'B' &&
          (/font-weight\s*:\s*(normal|400)\b/.test(styleAttr) ||
            (el.getAttribute('id') || '').startsWith('docs-internal-guid'))
        ) {
          unwrapElement(el);
          continue;
        }

        // Normalizar <h1> a <h2> y subtítulos menores a <h3>
        if (tag === 'H1') {
          const h2 = doc.createElement('h2');
          while (el.firstChild) h2.appendChild(el.firstChild);
          el.replaceWith(h2);
          continue;
        }
        if (tag === 'H4' || tag === 'H5' || tag === 'H6') {
          const h3 = doc.createElement('h3');
          while (el.firstChild) h3.appendChild(el.firstChild);
          el.replaceWith(h3);
          continue;
        }

        // Preservar negrita/cursiva semántica proveniente de estilos inline de Word/Docs
        if (tag === 'SPAN' || tag === 'FONT') {
          const isBold =
            /font-weight\s*:\s*(bold|bolder|[6-9]00)\b/.test(styleAttr);
          const isItalic = /font-style\s*:\s*italic\b/.test(styleAttr);

          let wrapper: Element | null = null;
          if (isBold && isItalic) {
            const strong = doc.createElement('strong');
            const em = doc.createElement('em');
            while (el.firstChild) em.appendChild(el.firstChild);
            strong.appendChild(em);
            wrapper = strong;
          } else if (isBold) {
            const strong = doc.createElement('strong');
            while (el.firstChild) strong.appendChild(el.firstChild);
            wrapper = strong;
          } else if (isItalic) {
            const em = doc.createElement('em');
            while (el.firstChild) em.appendChild(el.firstChild);
            wrapper = em;
          }

          if (wrapper) {
            el.replaceWith(wrapper);
          } else {
            unwrapElement(el);
          }
          continue;
        }

        if (tag === 'DIV' || tag === 'SECTION' || tag === 'ARTICLE') {
          const hasBlockChildren = Array.from(el.children).some((child) =>
            ['P', 'H1', 'H2', 'H3', 'H4', 'UL', 'OL', 'BLOCKQUOTE', 'HR', 'DIV', 'FIGURE'].includes(
              child.tagName.toUpperCase()
            )
          );
          if (hasBlockChildren) {
            unwrapElement(el);
          } else {
            const p = doc.createElement('p');
            while (el.firstChild) p.appendChild(el.firstChild);
            el.replaceWith(p);
          }
          continue;
        }

        // Limpiar atributos basura
        for (const attr of Array.from(el.attributes)) {
          const attrName = attr.name.toLowerCase();
          if (tag === 'A' && attrName === 'href') continue;
          if (tag === 'IMG' && (attrName === 'src' || attrName === 'alt')) continue;
          el.removeAttribute(attr.name);
        }

        if (tag === 'A') {
          const href = (el.getAttribute('href') || '').trim();
          if (!isSafeLinkHref(href)) {
            unwrapElement(el);
          } else {
            el.setAttribute('href', href);
            if (!href.startsWith('/') && !href.startsWith('#')) {
              el.setAttribute('target', '_blank');
              el.setAttribute('rel', 'noopener noreferrer');
            }
          }
        } else if (tag === 'IMG') {
          const src = (el.getAttribute('src') || '').trim();
          if (!isSafeMediaSrc(src)) {
            el.remove();
          }
        }
      }
    };

    sanitizeNodeTree(body);
    return body.innerHTML;
  } catch {
    return html;
  }
}

export interface TopLevelBlockInfo {
  index: number;
  total: number;
  pos: number;
  node: ReturnType<Editor['state']['doc']['child']>;
}

export function getTopLevelBlockInfo(
  editor: Editor,
  getPos: () => number | undefined
): TopLevelBlockInfo | null {
  const pos = getPos();
  if (typeof pos !== 'number' || pos < 0) return null;

  const doc = editor.state.doc;
  let offset = 0;
  for (let i = 0; i < doc.childCount; i++) {
    const child = doc.child(i);
    if (offset === pos) {
      return { index: i, total: doc.childCount, pos, node: child };
    }
    offset += child.nodeSize;
  }
  return null;
}

export function moveTopLevelBlock(
  editor: Editor,
  getPos: () => number | undefined,
  direction: 'up' | 'down'
): boolean {
  const info = getTopLevelBlockInfo(editor, getPos);
  if (!info) return false;

  const { doc } = editor.state;
  const { index, pos, node } = info;

  if (direction === 'up') {
    if (index <= 0) return false;
    const prevNode = doc.child(index - 1);
    const prevPos = pos - prevNode.nodeSize;
    const tr = editor.state.tr.replaceWith(prevPos, pos + node.nodeSize, [node, prevNode]);
    tr.setSelection(NodeSelection.create(tr.doc, prevPos));
    editor.view.dispatch(tr.scrollIntoView());
    return true;
  }

  if (index >= doc.childCount - 1) return false;
  const nextNode = doc.child(index + 1);
  const nextEnd = pos + node.nodeSize + nextNode.nodeSize;
  const tr = editor.state.tr.replaceWith(pos, nextEnd, [nextNode, node]);
  tr.setSelection(NodeSelection.create(tr.doc, pos + nextNode.nodeSize));
  editor.view.dispatch(tr.scrollIntoView());
  return true;
}

export function focusOrInsertParagraphAround(
  editor: Editor,
  getPos: () => number | undefined,
  side: 'before' | 'after'
): void {
  const info = getTopLevelBlockInfo(editor, getPos);
  if (!info) {
    editor.commands.focus();
    return;
  }

  const { doc, schema } = editor.state;
  const paragraphType = schema.nodes.paragraph;
  if (!paragraphType) {
    editor.commands.focus();
    return;
  }

  const { index, pos, node } = info;

  if (side === 'before') {
    if (index > 0) {
      const prevNode = doc.child(index - 1);
      if (prevNode.type.name === 'paragraph') {
        const targetPos = Math.max(1, pos - 1);
        const tr = editor.state.tr.setSelection(TextSelection.near(doc.resolve(targetPos)));
        editor.view.dispatch(tr.scrollIntoView());
        editor.view.focus();
        return;
      }
    }

    const tr = editor.state.tr.insert(pos, paragraphType.create());
    tr.setSelection(TextSelection.create(tr.doc, pos + 1));
    editor.view.dispatch(tr.scrollIntoView());
    editor.view.focus();
    return;
  }

  const afterPos = pos + node.nodeSize;
  if (index < doc.childCount - 1) {
    const nextNode = doc.child(index + 1);
    if (nextNode.type.name === 'paragraph') {
      const tr = editor.state.tr.setSelection(TextSelection.near(doc.resolve(afterPos + 1)));
      editor.view.dispatch(tr.scrollIntoView());
      editor.view.focus();
      return;
    }
  }

  const tr = editor.state.tr.insert(afterPos, paragraphType.create());
  tr.setSelection(TextSelection.create(tr.doc, afterPos + 1));
  editor.view.dispatch(tr.scrollIntoView());
  editor.view.focus();
}

/**
 * Inserta un nodo bloque atómico en la posición exacta del cursor guardado,
 * garantizando siempre un párrafo escribible debajo para que el usuario nunca quede atrapado.
 */
export function insertBlockAtSavedSelection(
  editor: Editor,
  savedSelection: SavedEditorSelection | null,
  nodeJson: { type: string; attrs?: Record<string, unknown> }
): boolean {
  const { state } = editor;
  const { doc, schema } = state;
  const blockNode = schema.nodeFromJSON(nodeJson);
  const paragraphType = schema.nodes.paragraph;

  const maxPos = doc.content.size;
  const rawFrom = savedSelection ? savedSelection.from : state.selection.from;
  const clampedFrom = Math.max(0, Math.min(rawFrom, maxPos));
  const $from = doc.resolve(clampedFrom);

  let tr = state.tr;
  let insertedEndPos = clampedFrom;

  if ($from.depth >= 1) {
    const topBlock = $from.node(1);
    const blockStart = $from.before(1);
    const blockEnd = $from.after(1);

    if (topBlock.type.name === 'paragraph' && topBlock.content.size === 0) {
      // Reemplazar párrafo vacío donde estaba el cursor
      tr = tr.replaceWith(blockStart, blockEnd, blockNode);
      insertedEndPos = blockStart + blockNode.nodeSize;
    } else if ($from.parentOffset === 0) {
      // Cursor al inicio del bloque actual: insertar justo arriba
      tr = tr.insert(blockStart, blockNode);
      insertedEndPos = blockStart + blockNode.nodeSize;
    } else if ($from.parentOffset >= topBlock.content.size) {
      // Cursor al final del bloque actual: insertar justo debajo
      tr = tr.insert(blockEnd, blockNode);
      insertedEndPos = blockEnd + blockNode.nodeSize;
    } else {
      // Cursor en medio del párrafo: dividir el texto e insertar el bloque justo en el cursor
      tr = tr.split(clampedFrom);
      const mappedPos = tr.mapping.map(clampedFrom);
      const $mapped = tr.doc.resolve(mappedPos);
      const splitInsertPos = $mapped.depth >= 1 ? $mapped.before(1) : mappedPos;
      tr = tr.insert(splitInsertPos, blockNode);
      insertedEndPos = splitInsertPos + blockNode.nodeSize;
    }
  } else {
    tr = tr.insert(clampedFrom, blockNode);
    insertedEndPos = clampedFrom + blockNode.nodeSize;
  }

  // Asegurar que siempre quede un párrafo escribible inmediatamente debajo del bloque insertado
  if (paragraphType) {
    const nextNode = tr.doc.nodeAt(insertedEndPos);
    if (!nextNode || nextNode.type.name !== 'paragraph') {
      tr = tr.insert(insertedEndPos, paragraphType.create());
    }
    const cursorPos = Math.min(insertedEndPos + 1, tr.doc.content.size);
    tr = tr.setSelection(TextSelection.near(tr.doc.resolve(cursorPos)));
  }

  editor.view.dispatch(tr.scrollIntoView());
  editor.view.focus();
  return true;
}

// ─── Definición de los 4 Nodos Atómicos Editoriales ───────────────────────────

export function createEditorialImageExtension(
  Component: ComponentType<ReactNodeViewProps>
) {
  return Node.create({
    name: 'editorialImage',
    group: 'block',
    atom: true,
    isolating: true,
    selectable: true,
    draggable: true,
    priority: 90,

    addAttributes() {
      return {
        src: { default: '' },
        alt: { default: '' },
        caption: { default: '' },
      };
    },

    parseHTML() {
      return [
        {
          tag: 'figure[data-editorial-image="true"]',
          getAttrs: (el) => {
            const figure = el as HTMLElement;
            const img = figure.querySelector('img');
            const figcaption = figure.querySelector('figcaption');
            const src = (img?.getAttribute('src') || '').trim();
            if (!src) return false;
            return {
              src,
              alt: (img?.getAttribute('alt') || '').trim(),
              caption: (figcaption?.textContent || '').trim(),
            };
          },
        },
        {
          tag: 'img[src]',
          getAttrs: (el) => {
            const img = el as HTMLElement;
            if (img.closest('[data-carousel="true"]')) {
              return false;
            }
            const src = (img.getAttribute('src') || '').trim();
            if (!src) return false;
            return {
              src,
              alt: (img.getAttribute('alt') || '').trim(),
              caption: '',
            };
          },
        },
      ];
    },

    renderHTML({ HTMLAttributes }) {
      const src = String(HTMLAttributes.src || '').trim();
      const alt = String(HTMLAttributes.alt || '').trim();
      const caption = String(HTMLAttributes.caption || '').trim();

      const children: Array<any> = [
        [
          'img',
          {
            src,
            alt: alt || caption || 'Imagen del artículo',
            loading: 'lazy',
          },
        ],
      ];

      if (caption) {
        children.push(['figcaption', { class: 'post-image-caption' }, caption]);
      }

      return [
        'figure',
        { class: 'post-image-block not-prose', 'data-editorial-image': 'true' },
        ...children,
      ];
    },

    addNodeView() {
      return ReactNodeViewRenderer(Component);
    },
  });
}

export function createEditorialVideoExtension(
  Component: ComponentType<ReactNodeViewProps>
) {
  return Node.create({
    name: 'editorialVideo',
    group: 'block',
    atom: true,
    isolating: true,
    selectable: true,
    draggable: true,
    priority: 100,

    addAttributes() {
      return {
        src: { default: '' },
        provider: { default: 'youtube' },
        title: { default: 'Video embebido 870tivo' },
        caption: { default: '' },
      };
    },

    parseHTML() {
      return [
        {
          tag: 'figure[data-video-embed="true"]',
          getAttrs: (el) => {
            const figure = el as HTMLElement;
            const iframe = figure.querySelector('iframe');
            const rawSrc =
              iframe?.getAttribute('src') || figure.getAttribute('data-video-src') || '';
            const parsed = parseVideoEmbedUrl(rawSrc);
            if (!parsed) return false;

            const figcaption = figure.querySelector('figcaption');
            return {
              src: parsed.embedUrl,
              provider: parsed.provider,
              title: iframe?.getAttribute('title') || 'Video embebido 870tivo',
              caption: (figcaption?.textContent || '').trim(),
            };
          },
        },
      ];
    },

    renderHTML({ HTMLAttributes }) {
      const src = String(HTMLAttributes.src || '').trim();
      const provider = String(HTMLAttributes.provider || 'youtube').trim();
      const title = String(HTMLAttributes.title || 'Video embebido 870tivo').trim();
      const caption = String(HTMLAttributes.caption || '').trim();

      const children: Array<any> = [
        [
          'div',
          { class: 'post-video-frame' },
          [
            'iframe',
            {
              src,
              title,
              loading: 'lazy',
              referrerpolicy: 'strict-origin-when-cross-origin',
              allow:
                'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share',
              allowfullscreen: 'allowfullscreen',
            },
          ],
        ],
      ];

      if (caption) {
        children.push(['figcaption', { class: 'post-video-caption' }, caption]);
      }

      return [
        'figure',
        {
          class: 'post-video-block not-prose',
          'data-video-embed': 'true',
          'data-video-provider': provider,
          'data-video-src': src,
        },
        ...children,
      ];
    },

    addNodeView() {
      return ReactNodeViewRenderer(Component);
    },
  });
}

export function createEditorialCarouselExtension(
  Component: ComponentType<ReactNodeViewProps>
) {
  return Node.create({
    name: 'editorialCarousel',
    group: 'block',
    atom: true,
    isolating: true,
    selectable: true,
    draggable: true,
    priority: 110,

    addAttributes() {
      return {
        slides: { default: [] as CarouselSlideAttr[] },
      };
    },

    parseHTML() {
      return [
        {
          tag: 'div[data-carousel="true"]',
          getAttrs: (el) => {
            const container = el as HTMLElement;
            const slideEls = Array.from(
              container.querySelectorAll('figure.post-carousel-slide')
            );

            const slides: CarouselSlideAttr[] = slideEls
              .map((slideEl, idx) => {
                const img = slideEl.querySelector('img');
                const captionEl = slideEl.querySelector('figcaption');
                const src = (img?.getAttribute('src') || '').trim();
                if (!src) return null;
                const caption = (captionEl?.textContent || '').trim();
                const alt =
                  (img?.getAttribute('alt') || '').trim() ||
                  caption ||
                  `Imagen ${idx + 1} del carrusel`;
                return { src, alt, caption };
              })
              .filter((item): item is CarouselSlideAttr => item !== null);

            if (slides.length === 0) return false;
            return { slides };
          },
        },
      ];
    },

    renderHTML({ HTMLAttributes }) {
      const rawSlides = Array.isArray(HTMLAttributes.slides)
        ? (HTMLAttributes.slides as CarouselSlideAttr[])
        : [];

      const slideSpecs = rawSlides.map((slide, idx) => {
        const cleanCaption = (slide.caption || '').trim();
        const safeAlt = (slide.alt || cleanCaption || `Imagen ${idx + 1} del carrusel`).trim();
        const inner: Array<any> = [
          [
            'img',
            {
              src: (slide.src || '').trim(),
              alt: safeAlt,
              loading: 'lazy',
            },
          ],
        ];
        if (cleanCaption) {
          inner.push(['figcaption', {}, cleanCaption]);
        }
        return ['figure', { class: 'post-carousel-slide' }, ...inner];
      });

      return [
        'div',
        { class: 'post-carousel not-prose', 'data-carousel': 'true' },
        ['div', { class: 'post-carousel-track' }, ...slideSpecs],
      ];
    },

    addNodeView() {
      return ReactNodeViewRenderer(Component);
    },
  });
}

export function createEditorialAudioExtension(
  Component: ComponentType<ReactNodeViewProps>
) {
  return Node.create({
    name: 'editorialAudio',
    group: 'block',
    atom: true,
    isolating: true,
    selectable: true,
    draggable: true,
    priority: 110,

    addAttributes() {
      return {
        src: { default: '' },
        mimeType: { default: 'audio/mpeg' },
        title: { default: '' },
        caption: { default: '' },
      };
    },

    parseHTML() {
      return [
        {
          tag: 'figure[data-audio-block="true"]',
          getAttrs: (el) => {
            const figure = el as HTMLElement;
            const source = figure.querySelector('audio source');
            const audio = figure.querySelector('audio');
            const src = (
              source?.getAttribute('src') ||
              audio?.getAttribute('src') ||
              ''
            ).trim();
            if (!src) return false;

            const mimeType = (source?.getAttribute('type') || 'audio/mpeg').trim();
            const title = (
              figure.querySelector('.post-audio-title')?.textContent || ''
            ).trim();
            const caption = (
              figure.querySelector('.post-audio-caption')?.textContent || ''
            ).trim();

            return { src, mimeType, title, caption };
          },
        },
      ];
    },

    renderHTML({ HTMLAttributes }) {
      const src = String(HTMLAttributes.src || '').trim();
      const mimeType = String(HTMLAttributes.mimeType || 'audio/mpeg').trim();
      const title = String(HTMLAttributes.title || '').trim();
      const caption = String(HTMLAttributes.caption || '').trim();

      const metaChildren: Array<any> = [
        ['span', { class: 'post-audio-badge' }, 'Audio'],
      ];
      if (title) metaChildren.push(['strong', { class: 'post-audio-title' }, title]);
      if (caption) metaChildren.push(['p', { class: 'post-audio-caption' }, caption]);

      return [
        'figure',
        { class: 'post-audio-block not-prose', 'data-audio-block': 'true' },
        ['div', { class: 'post-audio-meta' }, ...metaChildren],
        [
          'audio',
          { controls: 'controls', preload: 'metadata', class: 'post-audio-player' },
          ['source', { src, type: mimeType }],
          'Tu navegador no soporta la reproducción de audio HTML5.',
        ],
      ];
    },

    addNodeView() {
      return ReactNodeViewRenderer(Component);
    },
  });
}

