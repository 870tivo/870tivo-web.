import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { EditorContent, NodeViewWrapper, useEditor, type Editor } from '@tiptap/react';
import type { ReactNodeViewProps } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import Placeholder from '@tiptap/extension-placeholder';
import {
  notifyEditorialEditorHydrated,
  notifyEditorialEditorUserChange,
  registerEditorialEditor,
  requestEditorialPanel,
  uploadEditorialImageFile,
  type EditorialAudioPayload,
  type EditorialCarouselSlide,
  type EditorialEditorLoadRequest,
  type EditorialImagePayload,
  type EditorialPanelKind,
  type EditorialVideoPayload,
} from '../../lib/editorialEditorBridge';
import {
  cleanPastedWordDocsHtml,
  createEditorialAudioExtension,
  createEditorialCarouselExtension,
  createEditorialImageExtension,
  createEditorialVideoExtension,
  focusOrInsertParagraphAround,
  getTopLevelBlockInfo,
  insertBlockAtSavedSelection,
  moveTopLevelBlock,
  prepareEditorialHtmlForEditor,
  type CarouselSlideAttr,
  type SavedEditorSelection,
} from '../../lib/tiptapEditorialNodes';

function getNormalizedEditorHtml(editor: Editor): string {
  const { doc } = editor.state;
  if (
    doc.childCount === 1 &&
    doc.firstChild?.type.name === 'paragraph' &&
    doc.firstChild.content.size === 0
  ) {
    return '';
  }
  return editor.getHTML();
}

function escapeLinkHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function normalizeUserLinkUrl(rawUrl: string): { url: string | null; error?: string } {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return { url: null, error: 'Ingresa una URL válida.' };
  }
  const lower = trimmed.toLowerCase();
  if (
    lower.startsWith('javascript:') ||
    lower.startsWith('vbscript:') ||
    lower.startsWith('data:')
  ) {
    return { url: null, error: 'Por seguridad no se admite este tipo de enlace.' };
  }
  if (
    lower.startsWith('http://') ||
    lower.startsWith('https://') ||
    lower.startsWith('/') ||
    lower.startsWith('#') ||
    lower.startsWith('mailto:')
  ) {
    return { url: trimmed };
  }
  return { url: `https://${trimmed}` };
}

interface MediaBlockShellProps {
  editor: Editor;
  getPos: () => number | undefined;
  deleteNode: () => void;
  selected: boolean;
  badgeText: string;
  badgeToneClass: string;
  extraActions?: React.ReactNode;
  children: React.ReactNode;
}

const MediaBlockShell: React.FC<MediaBlockShellProps> = ({
  editor,
  getPos,
  deleteNode,
  selected,
  badgeText,
  badgeToneClass,
  extraActions,
  children,
}) => {
  const info = getTopLevelBlockInfo(editor, getPos);
  const canMoveUp = Boolean(info && info.index > 0);
  const canMoveDown = Boolean(info && info.index < info.total - 1);

  return (
    <NodeViewWrapper
      className={`my-4 rounded-2xl border transition-all ${
        selected
          ? 'border-[#E4572E] ring-2 ring-[#E4572E]/20'
          : 'border-[#E5DFD5] dark:border-[#282828]'
      } bg-[#FAF6F0] dark:bg-[#141414] overflow-hidden shadow-xs`}
    >
      {/* Escape rápido superior para escribir arriba sin quedar atrapado */}
      <button
        type="button"
        contentEditable={false}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => focusOrInsertParagraphAround(editor, getPos, 'before')}
        className="w-full py-1 px-3 text-[10px] font-sans font-medium text-[#78716A] dark:text-neutral-500 hover:text-[#E4572E] dark:hover:text-[#F2B134] hover:bg-black/[0.03] dark:hover:bg-white/[0.03] border-b border-dashed border-[#E5DFD5]/70 dark:border-[#282828] flex items-center justify-center gap-1 transition-colors cursor-pointer select-none"
        title="Colocar cursor arriba de este bloque para escribir"
      >
        <span>+ Escribir arriba</span>
      </button>

      {/* Cabecera de controles del bloque */}
      <div
        contentEditable={false}
        className="px-3.5 py-2 bg-white dark:bg-[#181818] border-b border-[#E5DFD5] dark:border-[#282828] flex flex-wrap items-center justify-between gap-2 select-none"
      >
        <span className={`admin-badge px-2.5 py-0.5 rounded-full border ${badgeToneClass}`}>
          {badgeText}
        </span>

        <div className="flex items-center gap-1.5">
          {extraActions}

          <button
            type="button"
            disabled={!canMoveUp}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => moveTopLevelBlock(editor, getPos, 'up')}
            className="px-2 py-1 rounded-lg bg-[#FAF6F0] dark:bg-[#222222] hover:bg-[#EAE4D9] dark:hover:bg-[#2c2c2c] border border-[#E5DFD5] dark:border-[#333333] text-[11px] font-semibold text-[#1F1B16] dark:text-neutral-200 disabled:opacity-35 disabled:pointer-events-none cursor-pointer transition-colors"
            title="Subir bloque"
          >
            ↑ Subir
          </button>

          <button
            type="button"
            disabled={!canMoveDown}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => moveTopLevelBlock(editor, getPos, 'down')}
            className="px-2 py-1 rounded-lg bg-[#FAF6F0] dark:bg-[#222222] hover:bg-[#EAE4D9] dark:hover:bg-[#2c2c2c] border border-[#E5DFD5] dark:border-[#333333] text-[11px] font-semibold text-[#1F1B16] dark:text-neutral-200 disabled:opacity-35 disabled:pointer-events-none cursor-pointer transition-colors"
            title="Bajar bloque"
          >
            ↓ Bajar
          </button>

          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={deleteNode}
            className="px-2 py-1 rounded-lg bg-red-500/10 hover:bg-red-500/20 border border-red-500/25 text-[11px] font-semibold text-red-600 dark:text-red-400 cursor-pointer transition-colors"
            title="Eliminar bloque"
          >
            Eliminar
          </button>
        </div>
      </div>

      {/* Contenido del bloque */}
      <div contentEditable={false} className="p-3.5 sm:p-4">
        {children}
      </div>

      {/* Escape rápido inferior para escribir abajo sin quedar atrapado */}
      <button
        type="button"
        contentEditable={false}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => focusOrInsertParagraphAround(editor, getPos, 'after')}
        className="w-full py-1 px-3 text-[10px] font-sans font-medium text-[#78716A] dark:text-neutral-500 hover:text-[#E4572E] dark:hover:text-[#F2B134] hover:bg-black/[0.03] dark:hover:bg-white/[0.03] border-t border-dashed border-[#E5DFD5]/70 dark:border-[#282828] flex items-center justify-center gap-1 transition-colors cursor-pointer select-none"
        title="Colocar cursor debajo de este bloque para seguir escribiendo"
      >
        <span>+ Escribir abajo</span>
      </button>
    </NodeViewWrapper>
  );
};

// ── NodeView 1: Imagen Secundaria Editable ────────────────────────────────────
const EditorialImageNodeView: React.FC<ReactNodeViewProps> = ({
  editor,
  node,
  getPos,
  updateAttributes,
  deleteNode,
  selected,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState('');

  const src = String(node.attrs.src || '');
  const alt = String(node.attrs.alt || '');
  const caption = String(node.attrs.caption || '');

  const handleReplaceFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setUploadError('');
    setUploading(true);
    try {
      const nextUrl = await uploadEditorialImageFile(file);
      const nextAlt = alt || file.name.replace(/\.[^/.]+$/, '').replace(/[-_]/g, ' ');
      updateAttributes({ src: nextUrl, alt: nextAlt });
    } catch (err: any) {
      setUploadError(err?.message || 'No se pudo reemplazar la imagen.');
    } finally {
      setUploading(false);
      e.target.value = '';
    }
  };

  return (
    <MediaBlockShell
      editor={editor}
      getPos={getPos}
      deleteNode={deleteNode}
      selected={selected}
      badgeText="Imagen Secundaria"
      badgeToneClass="bg-[#E4572E]/10 text-[#E4572E] border-[#E4572E]/30"
      extraActions={
        <>
          <input
            ref={fileInputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp,image/gif,image/avif"
            className="hidden"
            onChange={handleReplaceFile}
          />
          <button
            type="button"
            disabled={uploading}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => fileInputRef.current?.click()}
            className="px-2 py-1 rounded-lg bg-[#E4572E]/10 hover:bg-[#E4572E]/20 border border-[#E4572E]/30 text-[11px] font-semibold text-[#E4572E] disabled:opacity-50 cursor-pointer transition-colors"
            title="Subir otra imagen para reemplazar esta"
          >
            {uploading ? 'Subiendo...' : 'Reemplazar'}
          </button>
        </>
      }
    >
      <div className="space-y-2.5">
        <div className="relative rounded-xl overflow-hidden bg-white dark:bg-[#181818] border border-[#E5DFD5] dark:border-[#282828] flex justify-center">
          <img
            src={src}
            alt={alt || caption || 'Imagen secundaria'}
            className="max-h-72 w-auto object-contain"
          />
        </div>

        {uploadError && (
          <p className="admin-error-text text-red-500">{uploadError}</p>
        )}

        <div>
          <label className="block admin-micro uppercase tracking-wider text-[#78716A] dark:text-neutral-400 mb-1">
            Pie de foto / Crédito <span className="font-normal">(Opcional)</span>
          </label>
          <input
            type="text"
            value={caption}
            placeholder="Ej: Fotografía: Archivo 870tivo (Colección Inmaterial)"
            onMouseDown={(e) => e.stopPropagation()}
            onKeyDown={(e) => e.stopPropagation()}
            onChange={(e) => {
              const nextCaption = e.target.value;
              updateAttributes({
                caption: nextCaption,
                alt: alt || nextCaption || 'Imagen del artículo',
              });
            }}
            className="w-full px-3 py-1.5 rounded-xl bg-white dark:bg-[#181818] border border-[#E5DFD5] dark:border-[#282828] focus:border-[#E4572E] admin-input text-[#1F1B16] dark:text-white focus:outline-none"
          />
        </div>
      </div>
    </MediaBlockShell>
  );
};

// ── NodeView 2: Video Embebido ────────────────────────────────────────────────
const EditorialVideoNodeView: React.FC<ReactNodeViewProps> = ({
  editor,
  node,
  getPos,
  updateAttributes,
  deleteNode,
  selected,
}) => {
  const src = String(node.attrs.src || '');
  const provider = String(node.attrs.provider || 'youtube');
  const title = String(node.attrs.title || 'Video embebido 870tivo');
  const caption = String(node.attrs.caption || '');

  const providerLabel = provider === 'vimeo' ? 'Video · Vimeo' : 'Video · YouTube';

  return (
    <MediaBlockShell
      editor={editor}
      getPos={getPos}
      deleteNode={deleteNode}
      selected={selected}
      badgeText={providerLabel}
      badgeToneClass="bg-[#2F4B3A]/15 text-[#2F4B3A] dark:text-[#A7C7B3] border-[#2F4B3A]/30"
    >
      <div className="space-y-2.5">
        <div className="aspect-video w-full rounded-xl overflow-hidden bg-black border border-[#E5DFD5] dark:border-[#282828]">
          <iframe
            src={src}
            title={title}
            className="w-full h-full border-0"
            loading="lazy"
            referrerPolicy="strict-origin-when-cross-origin"
            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
            allowFullScreen
          />
        </div>

        <div>
          <label className="block admin-micro uppercase tracking-wider text-[#78716A] dark:text-neutral-400 mb-1">
            Pie / descripción del video <span className="font-normal">(Opcional)</span>
          </label>
          <input
            type="text"
            value={caption}
            placeholder="Ej: Registro audiovisual del encuentro en sala..."
            onMouseDown={(e) => e.stopPropagation()}
            onKeyDown={(e) => e.stopPropagation()}
            onChange={(e) => updateAttributes({ caption: e.target.value })}
            className="w-full px-3 py-1.5 rounded-xl bg-white dark:bg-[#181818] border border-[#E5DFD5] dark:border-[#282828] focus:border-[#E4572E] admin-input text-[#1F1B16] dark:text-white focus:outline-none"
          />
        </div>
      </div>
    </MediaBlockShell>
  );
};

// ── NodeView 3: Carrusel Deslizable ───────────────────────────────────────────
const EditorialCarouselNodeView: React.FC<ReactNodeViewProps> = ({
  editor,
  node,
  getPos,
  deleteNode,
  selected,
}) => {
  const slides = Array.isArray(node.attrs.slides)
    ? (node.attrs.slides as CarouselSlideAttr[])
    : [];

  return (
    <MediaBlockShell
      editor={editor}
      getPos={getPos}
      deleteNode={deleteNode}
      selected={selected}
      badgeText={`Carrusel · ${slides.length} ${slides.length === 1 ? 'imagen' : 'imágenes'}`}
      badgeToneClass="bg-[#F2B134]/15 text-[#966B0D] dark:text-[#F2B134] border-[#F2B134]/35"
    >
      <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2.5">
        {slides.map((slide, idx) => (
          <div
            key={`${slide.src}-${idx}`}
            className="rounded-xl overflow-hidden bg-white dark:bg-[#181818] border border-[#E5DFD5] dark:border-[#282828] flex flex-col"
          >
            <img
              src={slide.src}
              alt={slide.alt || `Diapositiva ${idx + 1}`}
              className="w-full h-24 object-cover"
            />
            <div className="px-2 py-1.5 text-[10px] text-[#78716A] dark:text-neutral-400 truncate">
              {slide.caption || `Imagen ${idx + 1}`}
            </div>
          </div>
        ))}
      </div>
    </MediaBlockShell>
  );
};

// ── NodeView 4: Bloque de Audio ───────────────────────────────────────────────
const EditorialAudioNodeView: React.FC<ReactNodeViewProps> = ({
  editor,
  node,
  getPos,
  deleteNode,
  selected,
}) => {
  const src = String(node.attrs.src || '');
  const mimeType = String(node.attrs.mimeType || 'audio/mpeg');
  const title = String(node.attrs.title || '');
  const caption = String(node.attrs.caption || '');

  return (
    <MediaBlockShell
      editor={editor}
      getPos={getPos}
      deleteNode={deleteNode}
      selected={selected}
      badgeText="Fragmento de Audio"
      badgeToneClass="bg-[#1F1B16]/10 dark:bg-white/10 text-[#1F1B16] dark:text-white border-[#E5DFD5] dark:border-[#333333]"
    >
      <div className="space-y-2">
        {(title || caption) && (
          <div>
            {title && (
              <p className="font-serif font-bold text-sm text-[#1F1B16] dark:text-white">
                {title}
              </p>
            )}
            {caption && (
              <p className="admin-helper-text text-[#78716A] dark:text-neutral-400">
                {caption}
              </p>
            )}
          </div>
        )}
        <audio controls preload="metadata" className="w-full h-10">
          <source src={src} type={mimeType} />
          Tu navegador no soporta la reproducción de audio HTML5.
        </audio>
      </div>
    </MediaBlockShell>
  );
};

// Extensiones instanciadas una sola vez para estabilidad de useEditor
const EditorialImageExt = createEditorialImageExtension(EditorialImageNodeView);
const EditorialVideoExt = createEditorialVideoExtension(EditorialVideoNodeView);
const EditorialCarouselExt = createEditorialCarouselExtension(EditorialCarouselNodeView);
const EditorialAudioExt = createEditorialAudioExtension(EditorialAudioNodeView);

export interface EditorialRichEditorProps {
  /** 'full' (por defecto, Blog) o 'light' (perfil ligero sin carrusel ni audio, p. ej. Actividades) */
  profile?: 'full' | 'light';
  /** Texto guía opcional para el lienzo vacío */
  placeholder?: string;
  /** Endpoint opcional de subida de imágenes (por defecto lo gestiona el modal padre vía bridge) */
  uploadEndpoint?: string;
  /** Clases opcionales de altura para el contenedor del lienzo */
  minHeightClass?: string;
}

const DEFAULT_FULL_PLACEHOLDER =
  'Escribe aquí el cuerpo del artículo o ensayo... Usa la barra superior para dar formato o insertar imágenes, videos, carruseles y audio.';
const DEFAULT_LIGHT_PLACEHOLDER =
  'Describe la dinámica del encuentro, itinerario, recomendaciones o invitados... Usa la barra superior para dar formato o insertar imágenes y videos.';

export const EditorialRichEditor: React.FC<EditorialRichEditorProps> = ({
  profile = 'full',
  placeholder,
  uploadEndpoint,
  minHeightClass = 'min-h-[340px] max-h-[540px]',
}) => {
  const isLightProfile = profile === 'light';
  const resolvedPlaceholder =
    placeholder ?? (isLightProfile ? DEFAULT_LIGHT_PLACEHOLDER : DEFAULT_FULL_PLACEHOLDER);

  const isHydratingRef = useRef(false);
  const lastSelectionRef = useRef<SavedEditorSelection | null>(null);
  const savedLinkSelectionRef = useRef<SavedEditorSelection | null>(null);
  const linkPopoverRef = useRef<HTMLDivElement | null>(null);
  const linkTextInputRef = useRef<HTMLInputElement | null>(null);
  const linkUrlInputRef = useRef<HTMLInputElement | null>(null);

  const [, setRenderTick] = useState(0);
  const [linkPopoverOpen, setLinkPopoverOpen] = useState(false);
  const [linkText, setLinkText] = useState('');
  const [linkUrl, setLinkUrl] = useState('');
  const [linkError, setLinkError] = useState('');
  const [linkWasActive, setLinkWasActive] = useState(false);
  const [linkOriginalSelectedText, setLinkOriginalSelectedText] = useState('');

  const extensions = useMemo(
    () => [
      StarterKit.configure({
        heading: { levels: [2, 3] },
        link: {
          openOnClick: false,
          autolink: true,
          HTMLAttributes: {
            target: '_blank',
            rel: 'noopener noreferrer',
          },
        },
      }),
      Placeholder.configure({
        placeholder: resolvedPlaceholder,
      }),
      EditorialCarouselExt,
      EditorialAudioExt,
      EditorialVideoExt,
      EditorialImageExt,
    ],
    [resolvedPlaceholder]
  );

  const editor = useEditor({
    immediatelyRender: false,
    extensions,
    content: '',
    editorProps: {
      attributes: {
        class: 'editorial-tiptap-content focus:outline-none',
      },
      transformPastedHTML: cleanPastedWordDocsHtml,
    },
    onSelectionUpdate: ({ editor: ed }) => {
      lastSelectionRef.current = {
        from: ed.state.selection.from,
        to: ed.state.selection.to,
      };
      setRenderTick((t) => (t + 1) % 100000);
    },
    onTransaction: ({ editor: ed }) => {
      lastSelectionRef.current = {
        from: ed.state.selection.from,
        to: ed.state.selection.to,
      };
      setRenderTick((t) => (t + 1) % 100000);
    },
    onUpdate: ({ editor: ed }) => {
      if (isHydratingRef.current) return;
      notifyEditorialEditorUserChange(getNormalizedEditorHtml(ed));
    },
  });

  const loadContent = useCallback(
    (req: EditorialEditorLoadRequest) => {
      if (!editor) return;
      isHydratingRef.current = true;
      setLinkPopoverOpen(false);
      setLinkError('');

      try {
        const prepared = prepareEditorialHtmlForEditor(req.rawContent);
        editor.commands.setContent(prepared || '', { emitUpdate: false });
        const normalizedHtml = getNormalizedEditorHtml(editor);
        lastSelectionRef.current = {
          from: editor.state.selection.from,
          to: editor.state.selection.to,
        };
        notifyEditorialEditorHydrated({
          html: normalizedHtml,
          sessionSeq: req.sessionSeq,
          isResumedDraft: req.isResumedDraft,
        });
      } finally {
        queueMicrotask(() => {
          isHydratingRef.current = false;
        });
      }
    },
    [editor]
  );

  useEffect(() => {
    if (!editor) return;

    const unregister = registerEditorialEditor({
      loadContent,
      getHtml: () => getNormalizedEditorHtml(editor),
      insertImage: (payload: EditorialImagePayload) => {
        insertBlockAtSavedSelection(editor, lastSelectionRef.current, {
          type: 'editorialImage',
          attrs: {
            src: payload.src,
            alt: payload.alt || payload.caption || 'Imagen del artículo',
            caption: payload.caption || '',
          },
        });
      },
      insertVideo: (payload: EditorialVideoPayload) => {
        insertBlockAtSavedSelection(editor, lastSelectionRef.current, {
          type: 'editorialVideo',
          attrs: {
            src: payload.src,
            provider: payload.provider,
            title: payload.title || 'Video embebido 870tivo',
            caption: payload.caption || '',
          },
        });
      },
      insertCarousel: (slides: EditorialCarouselSlide[]) => {
        if (!slides.length) return;
        insertBlockAtSavedSelection(editor, lastSelectionRef.current, {
          type: 'editorialCarousel',
          attrs: {
            slides: slides.map((s, idx) => ({
              src: s.src,
              alt: s.alt || s.caption || `Imagen ${idx + 1} del carrusel`,
              caption: s.caption || '',
            })),
          },
        });
      },
      insertAudio: (payload: EditorialAudioPayload) => {
        insertBlockAtSavedSelection(editor, lastSelectionRef.current, {
          type: 'editorialAudio',
          attrs: {
            src: payload.src,
            mimeType: payload.mimeType || 'audio/mpeg',
            title: payload.title || '',
            caption: payload.caption || '',
          },
        });
      },
      focus: () => {
        editor.commands.focus();
      },
    });

    return unregister;
  }, [editor, loadContent]);

  // Si el consumidor pasa uploadEndpoint explícito y el bridge aún no tiene handler, registrar cargador por defecto
  useEffect(() => {
    if (!uploadEndpoint || typeof window === 'undefined') return;
    const bridge = window.__editorialEditorBridge;
    if (bridge?.handlers?.onUploadImage) return;

    const defaultUploader = async (file: File): Promise<string> => {
      const formData = new FormData();
      formData.append('file', file);
      const res = await fetch(uploadEndpoint, { method: 'POST', body: formData });
      const data = await res.json().catch(() => ({}));
      const url = data?.url || data?.publicUrl;
      if (!res.ok || !url) {
        throw new Error(data?.message || data?.error || 'No se pudo subir la imagen.');
      }
      return String(url);
    };

    if (!window.__editorialEditorBridge) {
      window.__editorialEditorBridge = {
        api: null,
        pendingLoad: null,
        handlers: { onUploadImage: defaultUploader },
      };
    } else if (!window.__editorialEditorBridge.handlers.onUploadImage) {
      window.__editorialEditorBridge.handlers.onUploadImage = defaultUploader;
    }
  }, [uploadEndpoint]);

  // Cerrar popover de enlace al hacer clic fuera o presionar Escape
  useEffect(() => {
    if (!linkPopoverOpen) return;

    const handleOutsideClick = (e: MouseEvent) => {
      if (linkPopoverRef.current && !linkPopoverRef.current.contains(e.target as Node)) {
        setLinkPopoverOpen(false);
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setLinkPopoverOpen(false);
        editor?.commands.focus();
      }
    };

    document.addEventListener('mousedown', handleOutsideClick);
    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      document.removeEventListener('mousedown', handleOutsideClick);
      window.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [linkPopoverOpen, editor]);

  const openLinkPopover = () => {
    if (!editor) return;

    const isExistingLink = editor.isActive('link');
    if (isExistingLink && editor.state.selection.empty) {
      editor.chain().extendMarkRange('link').run();
    }

    const { from, to } = editor.state.selection;
    savedLinkSelectionRef.current = { from, to };

    const selectedText = editor.state.doc.textBetween(from, to, ' ').trim();
    const existingHref = isExistingLink
      ? String(editor.getAttributes('link').href || '')
      : '';

    setLinkWasActive(isExistingLink);
    setLinkOriginalSelectedText(selectedText);
    setLinkText(selectedText);
    setLinkUrl(existingHref || 'https://');
    setLinkError('');
    setLinkPopoverOpen(true);

    setTimeout(() => {
      if (selectedText) {
        linkUrlInputRef.current?.focus();
        linkUrlInputRef.current?.select();
      } else {
        linkTextInputRef.current?.focus();
      }
    }, 30);
  };

  const applyLinkPopover = () => {
    if (!editor) return;

    const { url, error } = normalizeUserLinkUrl(linkUrl);
    if (!url) {
      setLinkError(error || 'Ingresa una URL válida.');
      linkUrlInputRef.current?.focus();
      return;
    }

    const saved = savedLinkSelectionRef.current || {
      from: editor.state.selection.from,
      to: editor.state.selection.to,
    };
    const label = linkText.trim() || url;

    if (saved.from !== saved.to && label === linkOriginalSelectedText) {
      editor
        .chain()
        .focus()
        .setTextSelection(saved)
        .setLink({ href: url })
        .run();
    } else {
      const safeHref = escapeLinkHtml(url);
      const safeLabel = escapeLinkHtml(label);
      editor
        .chain()
        .focus()
        .setTextSelection(saved)
        .insertContent(
          `<a href="${safeHref}" target="_blank" rel="noopener noreferrer">${safeLabel}</a> `
        )
        .run();
    }

    setLinkPopoverOpen(false);
    setLinkError('');
  };

  const removeActiveLink = () => {
    if (!editor) return;
    const saved = savedLinkSelectionRef.current;
    const chain = editor.chain().focus();
    if (saved) chain.setTextSelection(saved);
    chain.extendMarkRange('link').unsetLink().run();
    setLinkPopoverOpen(false);
    setLinkError('');
  };

  const handleOpenPanel = (panel: EditorialPanelKind) => {
    if (editor) {
      lastSelectionRef.current = {
        from: editor.state.selection.from,
        to: editor.state.selection.to,
      };
    }
    setLinkPopoverOpen(false);
    requestEditorialPanel(panel);
  };

  const handleCanvasContainerMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!editor) return;
    if (e.target !== e.currentTarget) return;

    e.preventDefault();
    const { doc, schema } = editor.state;
    const lastChild = doc.lastChild;
    if (lastChild && lastChild.type.name !== 'paragraph' && schema.nodes.paragraph) {
      const endPos = doc.content.size;
      const tr = editor.state.tr.insert(endPos, schema.nodes.paragraph.create());
      editor.view.dispatch(tr);
    }
    editor.commands.focus('end');
  };

  const toolbarBtnClass = (active: boolean) =>
    `px-2.5 py-1.5 rounded-lg border text-xs transition-colors cursor-pointer ${
      active
        ? 'bg-[#E4572E] text-white border-[#E4572E] shadow-xs'
        : 'bg-[#FAF6F0] hover:bg-[#F5EFE6] dark:bg-[#141414] dark:hover:bg-[#222222] text-[#1F1B16] dark:text-neutral-300 border-[#E5DFD5] dark:border-[#282828]'
    }`;

  return (
    <div className="space-y-2.5">
      {/* Barra Editorial Completa */}
      <div className="relative flex flex-wrap items-center gap-1.5 p-2 rounded-2xl bg-white dark:bg-[#181818] border border-[#E5DFD5] dark:border-[#282828] text-xs shadow-xs">
        {/* Deshacer / Rehacer */}
        <button
          type="button"
          disabled={!editor || !editor.can().undo()}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => editor?.chain().focus().undo().run()}
          title="Deshacer (Ctrl+Z)"
          className="px-2.5 py-1.5 rounded-lg bg-[#FAF6F0] hover:bg-[#F5EFE6] dark:bg-[#141414] dark:hover:bg-[#222222] text-[#1F1B16] dark:text-neutral-300 border border-[#E5DFD5] dark:border-[#282828] font-medium disabled:opacity-35 disabled:pointer-events-none cursor-pointer transition-colors"
        >
          ↶ Deshacer
        </button>
        <button
          type="button"
          disabled={!editor || !editor.can().redo()}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => editor?.chain().focus().redo().run()}
          title="Rehacer (Ctrl+Y)"
          className="px-2.5 py-1.5 rounded-lg bg-[#FAF6F0] hover:bg-[#F5EFE6] dark:bg-[#141414] dark:hover:bg-[#222222] text-[#1F1B16] dark:text-neutral-300 border border-[#E5DFD5] dark:border-[#282828] font-medium disabled:opacity-35 disabled:pointer-events-none cursor-pointer transition-colors"
        >
          ↷ Rehacer
        </button>

        <span className="w-px h-5 bg-[#E5DFD5] dark:bg-[#282828] mx-0.5" />

        {/* Negrita */}
        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => editor?.chain().focus().toggleBold().run()}
          title="Negrita (Ctrl+B)"
          className={`${toolbarBtnClass(Boolean(editor?.isActive('bold')))} font-bold`}
        >
          B
        </button>

        {/* Cursiva */}
        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => editor?.chain().focus().toggleItalic().run()}
          title="Cursiva (Ctrl+I)"
          className={`${toolbarBtnClass(Boolean(editor?.isActive('italic')))} italic font-serif`}
        >
          I
        </button>

        {/* H2 */}
        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => editor?.chain().focus().toggleHeading({ level: 2 }).run()}
          title="Título de sección (H2)"
          className={`${toolbarBtnClass(Boolean(editor?.isActive('heading', { level: 2 })))} font-semibold`}
        >
          H2
        </button>

        {/* H3 */}
        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => editor?.chain().focus().toggleHeading({ level: 3 }).run()}
          title="Subtítulo (H3)"
          className={`${toolbarBtnClass(Boolean(editor?.isActive('heading', { level: 3 })))} font-semibold`}
        >
          H3
        </button>

        {/* Cita */}
        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => editor?.chain().focus().toggleBlockquote().run()}
          title="Cita editorial"
          className={`px-2.5 py-1.5 rounded-lg border text-xs font-serif transition-colors cursor-pointer ${
            editor?.isActive('blockquote')
              ? 'bg-[#F2B134] text-[#1F1B16] border-[#F2B134] font-semibold'
              : 'bg-[#F2B134]/15 hover:bg-[#F2B134]/25 text-[#966B0D] dark:text-[#F2B134] border-[#F2B134]/30'
          }`}
        >
          « » Cita
        </button>

        {/* Lista con viñetas */}
        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => editor?.chain().focus().toggleBulletList().run()}
          title="Lista con viñetas"
          className={toolbarBtnClass(Boolean(editor?.isActive('bulletList')))}
        >
          &bull; Lista
        </button>

        {/* Lista numerada */}
        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => editor?.chain().focus().toggleOrderedList().run()}
          title="Lista numerada"
          className={toolbarBtnClass(Boolean(editor?.isActive('orderedList')))}
        >
          1. Lista
        </button>

        {/* Separador editorial <hr> */}
        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => editor?.chain().focus().setHorizontalRule().run()}
          title="Insertar línea separadora editorial"
          className={toolbarBtnClass(false)}
        >
          ― Separador
        </button>

        {/* Enlace (Popover integrado) */}
        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={openLinkPopover}
          title="Insertar o editar enlace"
          className={toolbarBtnClass(Boolean(editor?.isActive('link')) || linkPopoverOpen)}
        >
          🔗 Enlace
        </button>

        <span className="w-px h-5 bg-[#E5DFD5] dark:bg-[#282828] mx-0.5" />

        {/* + Imagen Secundaria */}
        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => handleOpenPanel('secondary-image')}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#E4572E]/10 hover:bg-[#E4572E]/20 text-[#E4572E] border border-[#E4572E]/30 font-semibold text-xs transition-all cursor-pointer shadow-xs"
          title="Sube una imagen e insértala en la posición actual del cursor"
        >
          <svg className="w-3.5 h-3.5 text-[#E4572E]" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" />
          </svg>
          <span>{isLightProfile ? '+ Imagen' : '+ Imagen Secundaria'}</span>
        </button>

        {/* + Video */}
        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => handleOpenPanel('video')}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#2F4B3A]/10 hover:bg-[#2F4B3A]/20 dark:bg-[#2F4B3A]/20 text-[#2F4B3A] dark:text-[#A7C7B3] border border-[#2F4B3A]/30 font-semibold text-xs transition-all cursor-pointer shadow-xs"
          title="Inserta un video de YouTube o Vimeo en la posición actual del cursor"
        >
          <svg className="w-3.5 h-3.5 text-[#2F4B3A] dark:text-[#A7C7B3]" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M14.752 11.168l-3.197-2.132A1 1 0 0010 9.87v4.263a1 1 0 001.555.832l3.197-2.132a1 1 0 000-1.664z" />
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
          </svg>
          <span>+ Video</span>
        </button>

        {!isLightProfile && (
          <>
            {/* + Carrusel */}
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => handleOpenPanel('carousel')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#F2B134]/15 hover:bg-[#F2B134]/25 text-[#966B0D] dark:text-[#F2B134] border border-[#F2B134]/35 font-semibold text-xs transition-all cursor-pointer shadow-xs"
              title="Sube múltiples imágenes e inserta un carrusel en la posición actual del cursor"
            >
              <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M4 6h16M4 18h16M7 10h10a1 1 0 011 1v2a1 1 0 01-1 1H7a1 1 0 01-1-1v-2a1 1 0 011-1z" />
              </svg>
              <span>+ Carrusel</span>
            </button>

            {/* + Audio */}
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => handleOpenPanel('audio')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#1F1B16]/5 hover:bg-[#1F1B16]/10 dark:bg-white/10 dark:hover:bg-white/15 text-[#1F1B16] dark:text-white border border-[#E5DFD5] dark:border-[#333333] font-semibold text-xs transition-all cursor-pointer shadow-xs"
              title="Inserta un fragmento de audio mediante URL externa (https://) en la posición actual del cursor"
            >
              <svg className="w-3.5 h-3.5 text-[#E4572E]" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M9 19V6l12-3v13M9 19c0 1.105-1.343 2-3 2s-3-.895-3-2 1.343-2 3-2 3 .895 3 2zm12-3c0 1.105-1.343 2-3 2s-3-.895-3-2 1.343-2 3-2 3 .895 3 2zM9 10l12-3" />
              </svg>
              <span>+ Audio</span>
            </button>
          </>
        )}

        {/* Popover Integrado para Enlace (cero window.prompt) */}
        {linkPopoverOpen && (
          <div
            ref={linkPopoverRef}
            data-editorial-popover-open="true"
            className="absolute left-2 sm:left-auto sm:right-2 top-full mt-2 z-40 w-full max-w-sm p-4 rounded-2xl bg-white dark:bg-[#181818] border border-[#E5DFD5] dark:border-[#282828] shadow-2xl space-y-3"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="admin-table-head text-[#78716A] dark:text-neutral-400">
                {linkWasActive ? 'Editar enlace' : 'Insertar enlace'}
              </span>
              {linkError && (
                <span className="admin-error-text text-red-500">{linkError}</span>
              )}
            </div>

            <div className="space-y-2.5">
              <div>
                <label className="block admin-micro uppercase tracking-wider text-[#78716A] dark:text-neutral-400 mb-1">
                  Texto visible
                </label>
                <input
                  ref={linkTextInputRef}
                  type="text"
                  value={linkText}
                  onChange={(e) => setLinkText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      linkUrlInputRef.current?.focus();
                    }
                  }}
                  placeholder="Ej: Conoce la programación completa"
                  className="w-full px-3 py-1.5 bg-[#FAF6F0] dark:bg-[#121214] border border-[#E5DFD5] dark:border-[#282828] focus:border-[#E4572E] rounded-lg admin-input text-[#1F1B16] dark:text-white focus:outline-none"
                />
              </div>

              <div>
                <label className="block admin-micro uppercase tracking-wider text-[#78716A] dark:text-neutral-400 mb-1">
                  URL del enlace
                </label>
                <input
                  ref={linkUrlInputRef}
                  type="url"
                  value={linkUrl}
                  onChange={(e) => {
                    setLinkUrl(e.target.value);
                    if (linkError) setLinkError('');
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      applyLinkPopover();
                    }
                  }}
                  placeholder="https://ejemplo.com"
                  className="w-full px-3 py-1.5 bg-[#FAF6F0] dark:bg-[#121214] border border-[#E5DFD5] dark:border-[#282828] focus:border-[#E4572E] rounded-lg admin-input text-[#1F1B16] dark:text-white focus:outline-none"
                />
              </div>
            </div>

            <div className="flex items-center justify-between gap-2 pt-1">
              {linkWasActive ? (
                <button
                  type="button"
                  onClick={removeActiveLink}
                  className="admin-helper-text px-2.5 py-1 text-red-500 hover:bg-red-500/10 rounded-lg transition-colors cursor-pointer"
                >
                  Quitar enlace
                </button>
              ) : (
                <span />
              )}

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setLinkPopoverOpen(false);
                    editor?.commands.focus();
                  }}
                  className="admin-helper-text px-2.5 py-1 text-[#78716A] hover:text-[#1F1B16] dark:text-neutral-400 dark:hover:text-white rounded-lg transition-colors cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  onClick={applyLinkPopover}
                  className="admin-tab px-3 py-1.5 rounded-lg bg-[#E4572E] hover:bg-[#CF4821] text-white shadow-xs transition-colors cursor-pointer"
                >
                  {linkWasActive ? 'Actualizar' : 'Insertar enlace'}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Lienzo WYSIWYG Editorial */}
      <div
        onMouseDown={handleCanvasContainerMouseDown}
        className={`${minHeightClass} overflow-y-auto custom-scrollbar p-4 sm:p-6 bg-white dark:bg-[#181818] border border-[#E5DFD5] dark:border-[#282828] focus-within:border-[#E4572E] focus-within:ring-1 focus-within:ring-[#E4572E] rounded-2xl shadow-inner transition-all cursor-text`}
      >
        <EditorContent editor={editor} />
      </div>
    </div>
  );
};

export default EditorialRichEditor;

