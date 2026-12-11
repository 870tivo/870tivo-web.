/**
 * Mapa de visibilidad en memoria (sin escritura en disco para compatibilidad
 * con Vercel Serverless). La fuente de verdad oficial es `public.posts` en Supabase.
 */

let visibilityCache: Record<string, boolean> | null = null;

const DEFAULT_VISIBILITY: Record<string, boolean> = {
  'pajaro-muerto': true,
  'la-estetica-de-las-ruinas': true,
  'buscando-el-silencio': true,
};

export function getVisibilityMap(): Record<string, boolean> {
  if (visibilityCache) {
    return { ...DEFAULT_VISIBILITY, ...visibilityCache };
  }
  visibilityCache = { ...DEFAULT_VISIBILITY };
  return visibilityCache;
}

export function isPostPublished(slug: string): boolean {
  const map = getVisibilityMap();
  return map[slug] !== false;
}

export function setPostVisibility(slug: string, isPublished: boolean): Record<string, boolean> {
  const current = getVisibilityMap();
  current[slug] = Boolean(isPublished);
  visibilityCache = current;
  return current;
}
