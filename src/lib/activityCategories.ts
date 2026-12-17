import type { ActivityCategory } from '../types/database';

export const ACTIVITY_TYPE_SLUGS: readonly ActivityCategory[] = [
  'ciclos-cine',
  'club-lectura',
  'talleres',
  'encuentros',
] as const;

export const RESERVED_ACTIVITY_SLUGS = new Set<string>(ACTIVITY_TYPE_SLUGS);

export function isValidActivityType(val: string): val is ActivityCategory {
  return (ACTIVITY_TYPE_SLUGS as readonly string[]).includes(val);
}

export function slugifyActivityCategory(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 80);
}

export function sanitizeSpecificCategoryName(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw
    .replace(/<[^>]*>/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
  return cleaned.length > 0 ? cleaned : null;
}

export const DEFAULT_ACTIVITY_SUBCATEGORIES: Record<ActivityCategory, string[]> = {
  'ciclos-cine': [
    'Cine clásico',
    'Cine de autor',
    'Cine colombiano',
    'Documental',
    'Cine experimental',
  ],
  'club-lectura': [
    'Literatura latinoamericana',
    'Literatura femenina',
    'Poesía',
    'Ensayo y crítica',
    'Narrativa contemporánea',
  ],
  talleres: [
    'Escritura creativa',
    'Artes gráficas',
    'Fotografía',
    'Cine y audiovisual',
    'Edición independiente',
  ],
  encuentros: [
    'Conversatorio',
    'Feria independiente',
    'Música en vivo',
    'Micrófono abierto',
    'Lanzamiento editorial',
  ],
};

export function isMissingSchemaError(
  err: { code?: string; message?: string } | null | undefined
): boolean {
  if (!err) return false;
  const code = String(err.code || '').toUpperCase();
  const msg = String(err.message || '');
  return (
    code === '42P01' ||
    code === '42703' ||
    code === 'PGRST204' ||
    code === 'PGRST205' ||
    msg.includes('does not exist') ||
    msg.includes('Could not find')
  );
}

export function getActivitySpecificCategory(
  activity: { specific_category?: string | null; metadata?: unknown } | null | undefined
): string | null {
  if (!activity) return null;
  const direct = sanitizeSpecificCategoryName(activity.specific_category);
  if (direct) return direct;

  if (activity.metadata && typeof activity.metadata === 'object' && !Array.isArray(activity.metadata)) {
    const metaVal = (activity.metadata as Record<string, unknown>).specific_category;
    return sanitizeSpecificCategoryName(metaVal);
  }
  return null;
}

