export interface EditorialImagePayload {
  src: string;
  alt?: string;
  caption?: string;
}

export interface EditorialVideoPayload {
  src: string;
  provider: 'youtube' | 'vimeo';
  title?: string;
  caption?: string;
}

export interface EditorialCarouselSlide {
  src: string;
  alt?: string;
  caption?: string;
}

export interface EditorialAudioPayload {
  src: string;
  mimeType: string;
  title?: string;
  caption?: string;
}

export type EditorialPanelKind = 'video' | 'carousel' | 'audio' | 'secondary-image';

export interface EditorialEditorLoadRequest {
  rawContent: string;
  isResumedDraft: boolean;
  sessionSeq: number;
}

export interface EditorialHydratedInfo {
  html: string;
  sessionSeq: number;
  isResumedDraft: boolean;
}

export interface EditorialEditorApi {
  loadContent: (req: EditorialEditorLoadRequest) => void;
  getHtml: () => string;
  insertImage: (payload: EditorialImagePayload) => void;
  insertVideo: (payload: EditorialVideoPayload) => void;
  insertCarousel: (slides: EditorialCarouselSlide[]) => void;
  insertAudio: (payload: EditorialAudioPayload) => void;
  focus: () => void;
}

export interface EditorialEditorHandlers {
  onHydrated?: (info: EditorialHydratedInfo) => void;
  onUserChange?: (html: string) => void;
  onRequestPanel?: (panel: EditorialPanelKind) => void;
  onUploadImage?: (file: File) => Promise<string>;
}

interface EditorialEditorBridgeState {
  api: EditorialEditorApi | null;
  pendingLoad: EditorialEditorLoadRequest | null;
  handlers: EditorialEditorHandlers;
}

declare global {
  interface Window {
    __editorialEditorBridge?: EditorialEditorBridgeState;
  }
}

const fallbackBridge: EditorialEditorBridgeState = {
  api: null,
  pendingLoad: null,
  handlers: {},
};

function getBridgeState(): EditorialEditorBridgeState {
  if (typeof window === 'undefined') {
    return fallbackBridge;
  }
  if (!window.__editorialEditorBridge) {
    window.__editorialEditorBridge = {
      api: null,
      pendingLoad: null,
      handlers: {},
    };
  }
  return window.__editorialEditorBridge;
}

export function registerEditorialEditor(api: EditorialEditorApi): () => void {
  const state = getBridgeState();
  state.api = api;

  if (state.pendingLoad) {
    const req = state.pendingLoad;
    state.pendingLoad = null;
    api.loadContent(req);
  }

  return () => {
    const current = getBridgeState();
    if (current.api === api) {
      current.api = null;
    }
  };
}

export function configureEditorialEditorHandlers(handlers: EditorialEditorHandlers): void {
  const state = getBridgeState();
  state.handlers = { ...state.handlers, ...handlers };
}

export function notifyEditorialEditorHydrated(info: EditorialHydratedInfo): void {
  getBridgeState().handlers.onHydrated?.(info);
}

export function notifyEditorialEditorUserChange(html: string): void {
  getBridgeState().handlers.onUserChange?.(html);
}

export function requestEditorialPanel(panel: EditorialPanelKind): void {
  getBridgeState().handlers.onRequestPanel?.(panel);
}

export async function uploadEditorialImageFile(file: File): Promise<string> {
  const handler = getBridgeState().handlers.onUploadImage;
  if (!handler) {
    throw new Error('El cargador de imágenes editorial no está disponible.');
  }
  return handler(file);
}

export function loadEditorialEditorContent(req: EditorialEditorLoadRequest): void {
  const state = getBridgeState();
  if (state.api) {
    state.pendingLoad = null;
    state.api.loadContent(req);
  } else {
    state.pendingLoad = req;
  }
}

export function getEditorialEditorHtml(): string | null {
  const state = getBridgeState();
  return state.api ? state.api.getHtml() : null;
}

export function insertEditorialImage(payload: EditorialImagePayload): void {
  getBridgeState().api?.insertImage(payload);
}

export function insertEditorialVideo(payload: EditorialVideoPayload): void {
  getBridgeState().api?.insertVideo(payload);
}

export function insertEditorialCarousel(slides: EditorialCarouselSlide[]): void {
  getBridgeState().api?.insertCarousel(slides);
}

export function insertEditorialAudio(payload: EditorialAudioPayload): void {
  getBridgeState().api?.insertAudio(payload);
}

export function focusEditorialEditor(): void {
  getBridgeState().api?.focus();
}

