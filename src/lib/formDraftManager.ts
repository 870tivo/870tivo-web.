export const ADMIN_DRAFT_STORAGE_PREFIX = '870tivo:draft:';
export const ADMIN_DRAFT_CHANGED_EVENT = 'admin-draft-changed';
export const ADMIN_DRAFT_RESUME_EVENT = 'admin-draft-resume';
export const ADMIN_DRAFT_MODAL_STATE_EVENT = 'admin-draft-modal-state';
export const ADMIN_BEFORE_TIMEOUT_LOGOUT_EVENT = 'admin-before-timeout-logout';
export const DEFAULT_DRAFT_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 días

export interface StoredFormDraft<T = Record<string, unknown>> {
  version: 1;
  scope: string;
  moduleLabel: string;
  mode: 'create' | 'edit';
  entityKey: string | null;
  title: string;
  returnPath: string;
  savedAt: number;
  data: T;
}

export interface CreateFormDraftManagerOptions<T extends Record<string, unknown>> {
  scope: string;
  moduleLabel: string;
  returnPath: string;
  debounceMs?: number;
  maxAgeMs?: number;
  getSnapshot: () => T;
  getTitle: (data: T) => string;
  isMeaningful: (data: T) => boolean;
  onAutoSaved?: (draft: StoredFormDraft<T>) => void;
}

export interface FormDraftManager<T extends Record<string, unknown>> {
  startSession: (params: {
    mode: 'create' | 'edit';
    entityKey: string | null;
    baseline?: T;
    resumedFromDraft?: boolean;
  }) => void;
  patchBaseline: (partial: Partial<T>) => void;
  isDirty: () => boolean;
  flushNow: () => boolean;
  markChanged: () => void;
  stopSession: () => void;
  clearDraft: () => void;
  getStoredDraft: () => StoredFormDraft<T> | null;
  destroy: () => void;
}

function stableSerialize(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableSerialize(item)).join(',')}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableSerialize(obj[k])}`).join(',')}}`;
}

function cloneRecord<T>(obj: T): T {
  try {
    return JSON.parse(JSON.stringify(obj)) as T;
  } catch {
    return { ...(obj as Record<string, unknown>) } as T;
  }
}

function canUseStorage(): boolean {
  return typeof window !== 'undefined' && typeof window.localStorage !== 'undefined';
}

export function getCurrentAdminUserId(): string {
  if (typeof document === 'undefined') return 'anonymous';
  return document.body?.dataset.adminUserId?.trim() || 'anonymous';
}

export function getDraftStorageKey(
  scope: string,
  userId: string = getCurrentAdminUserId()
): string {
  return `${ADMIN_DRAFT_STORAGE_PREFIX}${userId}:${scope}`;
}

export function readStoredDraft<T = Record<string, unknown>>(
  scope: string,
  userId: string = getCurrentAdminUserId(),
  maxAgeMs: number = DEFAULT_DRAFT_TTL_MS
): StoredFormDraft<T> | null {
  if (!canUseStorage()) return null;
  const key = getDraftStorageKey(scope, userId);

  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;

    const parsed = JSON.parse(raw) as Partial<StoredFormDraft<T>>;
    if (
      !parsed ||
      parsed.version !== 1 ||
      typeof parsed.scope !== 'string' ||
      typeof parsed.savedAt !== 'number' ||
      !parsed.data ||
      typeof parsed.data !== 'object'
    ) {
      window.localStorage.removeItem(key);
      return null;
    }

    if (Date.now() - parsed.savedAt > maxAgeMs) {
      window.localStorage.removeItem(key);
      return null;
    }

    return parsed as StoredFormDraft<T>;
  } catch {
    try {
      window.localStorage.removeItem(key);
    } catch {
      // Ignorar errores de almacenamiento
    }
    return null;
  }
}

export function listPendingDrafts(
  userId: string = getCurrentAdminUserId(),
  maxAgeMs: number = DEFAULT_DRAFT_TTL_MS
): StoredFormDraft[] {
  if (!canUseStorage()) return [];
  const prefix = `${ADMIN_DRAFT_STORAGE_PREFIX}${userId}:`;
  const drafts: StoredFormDraft[] = [];

  try {
    const keys: string[] = [];
    for (let i = 0; i < window.localStorage.length; i++) {
      const k = window.localStorage.key(i);
      if (k && k.startsWith(prefix)) {
        keys.push(k);
      }
    }

    for (const key of keys) {
      const scope = key.slice(prefix.length);
      if (!scope) continue;
      const draft = readStoredDraft(scope, userId, maxAgeMs);
      if (draft) drafts.push(draft);
    }
  } catch {
    return [];
  }

  return drafts.sort((a, b) => b.savedAt - a.savedAt);
}

export function clearStoredDraft(
  scope: string,
  userId: string = getCurrentAdminUserId()
): void {
  if (!canUseStorage()) return;
  try {
    window.localStorage.removeItem(getDraftStorageKey(scope, userId));
  } catch {
    // Ignorar errores de almacenamiento
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(ADMIN_DRAFT_CHANGED_EVENT, { detail: { scope } }));
  }
}

export function notifyDraftModalState(scope: string, open: boolean): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent(ADMIN_DRAFT_MODAL_STATE_EVENT, { detail: { scope, open } }));
}

/**
 * Crea un controlador reutilizable de autoguardado local y detección de cambios
 * (`isDirty`) para formularios y modales del panel administrativo.
 */
export function createFormDraftManager<T extends Record<string, unknown>>(
  options: CreateFormDraftManagerOptions<T>
): FormDraftManager<T> {
  const debounceMs = options.debounceMs ?? 700;
  const maxAgeMs = options.maxAgeMs ?? DEFAULT_DRAFT_TTL_MS;

  let active = false;
  let mode: 'create' | 'edit' = 'create';
  let entityKey: string | null = null;
  let baselineData: T | null = null;
  let baselineSerialized = '';
  let resumedFromDraft = false;
  let debounceTimer: ReturnType<typeof setTimeout> | null = null;

  function clearDebounce(): void {
    if (debounceTimer !== null) {
      clearTimeout(debounceTimer);
      debounceTimer = null;
    }
  }

  function isDirty(): boolean {
    if (!active) return false;
    const current = options.getSnapshot();
    if (resumedFromDraft) {
      return options.isMeaningful(current);
    }
    return stableSerialize(current) !== baselineSerialized;
  }

  function flushNow(): boolean {
    if (!active) return false;
    clearDebounce();

    const current = options.getSnapshot();
    if (!isDirty()) return false;
    if (mode === 'create' && !options.isMeaningful(current)) return false;

    const draft: StoredFormDraft<T> = {
      version: 1,
      scope: options.scope,
      moduleLabel: options.moduleLabel,
      mode,
      entityKey,
      title: options.getTitle(current),
      returnPath: options.returnPath,
      savedAt: Date.now(),
      data: cloneRecord(current),
    };

    if (!canUseStorage()) return false;

    try {
      window.localStorage.setItem(getDraftStorageKey(options.scope), JSON.stringify(draft));
      window.dispatchEvent(
        new CustomEvent(ADMIN_DRAFT_CHANGED_EVENT, { detail: { scope: options.scope } })
      );
      options.onAutoSaved?.(draft);
      return true;
    } catch {
      return false;
    }
  }

  function startSession(params: {
    mode: 'create' | 'edit';
    entityKey: string | null;
    baseline?: T;
    resumedFromDraft?: boolean;
  }): void {
    clearDebounce();
    active = true;
    mode = params.mode;
    entityKey = params.entityKey;
    resumedFromDraft = Boolean(params.resumedFromDraft);

    const base = cloneRecord(params.baseline ?? options.getSnapshot());
    baselineData = base;
    baselineSerialized = stableSerialize(base);

    notifyDraftModalState(options.scope, true);
  }

  function patchBaseline(partial: Partial<T>): void {
    if (!active || !baselineData || resumedFromDraft) return;
    baselineData = { ...baselineData, ...cloneRecord(partial) };
    baselineSerialized = stableSerialize(baselineData);
  }

  function markChanged(): void {
    if (!active) return;
    clearDebounce();
    debounceTimer = setTimeout(() => {
      debounceTimer = null;
      flushNow();
    }, debounceMs);
  }

  function stopSession(): void {
    clearDebounce();
    active = false;
    resumedFromDraft = false;
    baselineData = null;
    baselineSerialized = '';
    notifyDraftModalState(options.scope, false);
  }

  function clearDraft(): void {
    clearDebounce();
    resumedFromDraft = false;
    clearStoredDraft(options.scope);
  }

  function getStoredDraft(): StoredFormDraft<T> | null {
    return readStoredDraft<T>(options.scope, getCurrentAdminUserId(), maxAgeMs);
  }

  const handleVisibilityChange = () => {
    if (document.visibilityState === 'hidden') {
      flushNow();
    }
  };

  const handlePageHide = () => {
    flushNow();
  };

  const handleBeforeUnload = (e: BeforeUnloadEvent) => {
    if (!active || !isDirty()) return;
    flushNow();
    e.preventDefault();
    e.returnValue = '';
  };

  const handleBeforeTimeoutLogout = () => {
    flushNow();
  };

  if (typeof window !== 'undefined' && typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('pagehide', handlePageHide);
    window.addEventListener('beforeunload', handleBeforeUnload);
    window.addEventListener(ADMIN_BEFORE_TIMEOUT_LOGOUT_EVENT, handleBeforeTimeoutLogout);
  }

  function destroy(): void {
    clearDebounce();
    if (typeof window !== 'undefined' && typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('pagehide', handlePageHide);
      window.removeEventListener('beforeunload', handleBeforeUnload);
      window.removeEventListener(ADMIN_BEFORE_TIMEOUT_LOGOUT_EVENT, handleBeforeTimeoutLogout);
    }
  }

  return {
    startSession,
    patchBaseline,
    isDirty,
    flushNow,
    markChanged,
    stopSession,
    clearDraft,
    getStoredDraft,
    destroy,
  };
}

