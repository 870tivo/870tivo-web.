/**
 * Registro cliente tipado para controlar instancias de AuthorMultiSelect.astro
 * y coordinar la creación en línea desde CreateAuthorModal.
 */

export interface AuthorCatalogOption {
  id: string;
  name: string;
  slug?: string | null;
  avatarUrl?: string;
  socialUrl?: string;
  specialty?: string;
}

export interface AuthorMultiSelectApi {
  getAuthorIds: () => string[];
  getSelectedAuthors: () => AuthorCatalogOption[];
  setAuthorIds: (
    ids: string[],
    options?: { silent?: boolean; fallbackNames?: string[] }
  ) => Promise<void>;
  addAuthorById: (id: string, options?: { silent?: boolean }) => void;
  removeAuthorById: (id: string, options?: { silent?: boolean }) => void;
  moveAuthor: (fromIndex: number, toIndex: number, options?: { silent?: boolean }) => void;
  refreshCatalog: () => Promise<AuthorCatalogOption[]>;
  reset: (options?: { silent?: boolean }) => void;
  onChange: (cb: (ids: string[], authors: AuthorCatalogOption[]) => void) => () => void;
}

const registry = new Map<string, AuthorMultiSelectApi>();
let activeCreateTargetId: string | null = null;

export function registerAuthorMultiSelect(id: string, api: AuthorMultiSelectApi): void {
  if (!id) return;
  registry.set(id, api);
}

export function getAuthorMultiSelect(id: string): AuthorMultiSelectApi | undefined {
  return registry.get(id);
}

export function listRegisteredAuthorMultiSelectIds(): string[] {
  return Array.from(registry.keys());
}

export function setActiveAuthorCreateTarget(id: string | null): void {
  activeCreateTargetId = id;
}

export function consumeActiveAuthorCreateTarget(): string | null {
  const current = activeCreateTargetId;
  activeCreateTargetId = null;
  return current;
}

