/**
 * Utilidades puras de normalización y formateo de múltiples autores.
 * Seguras tanto para entorno cliente (browser) como servidor (SSR/API).
 */

export interface AuthorSummary {
  id: string;
  name: string;
  slug: string | null;
  avatar_url?: string | null;
  social_url?: string | null;
  specialty?: string | null;
  position?: number;
}

export const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isValidUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_REGEX.test(value.trim());
}

/**
 * Normaliza un arreglo de author_ids (o string JSON desde FormData) y opcionalmente
 * un author_id único legacy. Valida formato UUID y elimina duplicados preservando orden.
 */
export function normalizeAuthorIds(
  rawIds: unknown,
  fallbackSingleId?: unknown
): { ids: string[]; invalid: string[] } {
  let candidates: unknown[] = [];

  if (Array.isArray(rawIds)) {
    candidates = rawIds;
  } else if (typeof rawIds === 'string') {
    const trimmed = rawIds.trim();
    if (trimmed) {
      if (trimmed.startsWith('[')) {
        try {
          const parsed = JSON.parse(trimmed);
          if (Array.isArray(parsed)) {
            candidates = parsed;
          } else {
            candidates = [trimmed];
          }
        } catch {
          candidates = [trimmed];
        }
      } else if (trimmed.includes(',')) {
        candidates = trimmed.split(',');
      } else {
        candidates = [trimmed];
      }
    }
  } else if (rawIds !== undefined && rawIds !== null) {
    candidates = [rawIds];
  }

  if (candidates.length === 0 && fallbackSingleId !== undefined && fallbackSingleId !== null) {
    const single = typeof fallbackSingleId === 'string' ? fallbackSingleId.trim() : fallbackSingleId;
    if (single !== '') {
      candidates = [single];
    }
  }

  const seen = new Set<string>();
  const ids: string[] = [];
  const invalid: string[] = [];

  for (const item of candidates) {
    const raw = typeof item === 'string' ? item.trim() : String(item ?? '').trim();
    if (!raw) continue;
    if (!UUID_REGEX.test(raw)) {
      invalid.push(raw);
      continue;
    }
    const normalized = raw.toLowerCase();
    if (!seen.has(normalized)) {
      seen.add(normalized);
      ids.push(normalized);
    }
  }

  return { ids, invalid };
}

function extractAuthorName(item: { name: string } | string): string {
  return (typeof item === 'string' ? item : item?.name || '').trim();
}

/**
 * Formatea una lista de autores en español editorial:
 * [] -> fallback
 * [A] -> "A"
 * [A, B] -> "A y B"
 * [A, B, C] -> "A, B y C"
 */
export function formatAuthorsList(
  items: Array<{ name: string } | string>,
  fallback = ''
): string {
  const names = items.map(extractAuthorName).filter(Boolean);
  if (names.length === 0) return fallback;
  if (names.length === 1) return names[0];
  if (names.length === 2) return `${names[0]} y ${names[1]}`;
  return `${names.slice(0, -1).join(', ')} y ${names[names.length - 1]}`;
}

/**
 * Devuelve una representación compacta para tablas y tarjetas del panel admin:
 * `Autor 1` o `Autor 1 +2` junto con `fullText` para tooltip.
 */
export function formatAuthorsCompact(
  items: Array<{ name: string } | string>,
  fallback = 'Sin autor'
): {
  primary: string;
  extraCount: number;
  fullText: string;
  label: string;
} {
  const names = items.map(extractAuthorName).filter(Boolean);
  if (names.length === 0) {
    return {
      primary: fallback,
      extraCount: 0,
      fullText: fallback,
      label: fallback,
    };
  }

  const primary = names[0];
  const extraCount = Math.max(0, names.length - 1);
  const fullText = formatAuthorsList(names, fallback);
  const label = extraCount > 0 ? `${primary} +${extraCount}` : primary;

  return {
    primary,
    extraCount,
    fullText,
    label,
  };
}

