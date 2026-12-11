/**
 * Extrae categorías únicas de un listado de filas de Supabase,
 * normalizando espacios, deduplicando sin distinguir mayúsculas/minúsculas
 * y ordenando alfabéticamente en español.
 */
export function extractDistinctCategories(
  rows: Array<{ category?: string | null }> | null | undefined,
  fallback: string[] = []
): string[] {
  const map = new Map<string, string>();

  for (const row of rows ?? []) {
    const raw = typeof row?.category === 'string' ? row.category.trim() : '';
    if (!raw) continue;
    const key = raw.toLowerCase();
    if (!map.has(key)) {
      map.set(key, raw);
    }
  }

  if (map.size === 0) {
    return [...fallback];
  }

  return Array.from(map.values()).sort((a, b) =>
    a.localeCompare(b, 'es', { sensitivity: 'base' })
  );
}

