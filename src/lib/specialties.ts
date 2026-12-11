import { supabaseAdmin } from './supabase';

/**
 * Consulta el catálogo oficial de especialidades editoriales en `public.specialties`,
 * normalizando espacios, deduplicando sin distinguir mayúsculas/minúsculas
 * y ordenando alfabéticamente en español.
 */
export async function getSpecialtiesList(): Promise<string[]> {
  try {
    const { data, error } = await supabaseAdmin
      .from('specialties')
      .select('name')
      .order('name', { ascending: true });

    if (error) {
      console.warn('Tabla public.specialties no disponible o vacía:', error.message);
      return [];
    }

    const uniqueMap = new Map<string, string>();
    for (const row of data ?? []) {
      const clean = typeof row?.name === 'string' ? row.name.trim() : '';
      if (!clean) continue;
      const key = clean.toLowerCase();
      if (!uniqueMap.has(key)) {
        uniqueMap.set(key, clean);
      }
    }

    return Array.from(uniqueMap.values()).sort((a, b) =>
      a.localeCompare(b, 'es', { sensitivity: 'base' })
    );
  } catch (err) {
    console.warn('Error al cargar especialidades:', err);
    return [];
  }
}

