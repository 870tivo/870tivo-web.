import { supabaseAdmin } from './supabase';
import { hasPermission } from './auth';
import type { AuthorSummary } from './authorFormat';

export type AuthorBridgeTable = 'post_authors' | 'gallery_authors' | 'activity_authors';
export type AuthorBridgeFkColumn = 'post_id' | 'gallery_id' | 'activity_id';

/**
 * Detecta errores de PostgREST/PostgreSQL cuando una tabla puente aún no ha sido migrada.
 */
export function isMissingRelationError(
  err: { code?: string; message?: string } | null | undefined
): boolean {
  if (!err) return false;
  const code = String(err.code || '').toUpperCase();
  const msg = String(err.message || '');
  return (
    code === '42P01' ||
    code === 'PGRST205' ||
    msg.includes('does not exist') ||
    msg.includes('Could not find the table')
  );
}

/**
 * Determina si el usuario actual puede crear/editar fichas de autores
 * (misma regla RBAC que POST /api/admin/authors/save).
 */
export async function canManageAuthors(
  userId: string | undefined,
  isSuperAdmin: boolean | undefined
): Promise<boolean> {
  if (!userId) return false;
  if (isSuperAdmin) return true;
  if (await hasPermission(userId, 'publicaciones', 'delete')) return true;
  const [canTogglePosts, canUpdateUsers] = await Promise.all([
    hasPermission(userId, 'publicaciones', 'toggle_visibility'),
    hasPermission(userId, 'usuarios', 'update'),
  ]);
  return canTogglePosts && canUpdateUsers;
}

/**
 * Valida que todos los IDs existan en `public.authors` y devuelve los autores
 * ordenados exactamente según `authorIds`.
 */
export async function validateAndFetchAuthorsByIds(
  authorIds: string[]
): Promise<{ valid: true; authors: AuthorSummary[] } | { valid: false; message: string }> {
  if (authorIds.length === 0) {
    return { valid: true, authors: [] };
  }

  const { data, error } = await supabaseAdmin
    .from('authors')
    .select('id, name, slug, avatar_url, social_url, specialty')
    .in('id', authorIds);

  if (error) {
    console.error('[authorsServer] Error al validar autores:', error.message);
    return { valid: false, message: 'No se pudieron validar los autores seleccionados.' };
  }

  const byId = new Map<string, AuthorSummary>();
  for (const row of data || []) {
    byId.set(String(row.id).toLowerCase(), {
      id: row.id,
      name: row.name,
      slug: row.slug ?? null,
      avatar_url: row.avatar_url ?? null,
      social_url: row.social_url ?? null,
      specialty: row.specialty ?? null,
    });
  }

  const ordered: AuthorSummary[] = [];
  for (let idx = 0; idx < authorIds.length; idx++) {
    const found = byId.get(authorIds[idx].toLowerCase());
    if (!found) {
      return {
        valid: false,
        message: 'Uno o más autores seleccionados no existen en el catálogo.',
      };
    }
    ordered.push({ ...found, position: idx });
  }

  return { valid: true, authors: ordered };
}

/**
 * Sincroniza la tabla puente correspondiente (DELETE + INSERT con position = index).
 */
export async function syncEntityAuthors(
  table: AuthorBridgeTable,
  fkColumn: AuthorBridgeFkColumn,
  entityId: string,
  authorIds: string[]
): Promise<void> {
  const { error: deleteError } = await (supabaseAdmin.from(table as any) as any)
    .delete()
    .eq(fkColumn, entityId);

  if (deleteError) {
    if (isMissingRelationError(deleteError)) {
      console.warn(
        `[authorsServer] Tabla ${table} no migrada aún. Ejecuta supabase/add-multi-authors.sql.`
      );
      throw new Error(
        `Falta ejecutar la migración SQL de múltiples autores (${table} no existe en Supabase).`
      );
    }
    throw new Error(`Error al limpiar autores en ${table}: ${deleteError.message}`);
  }

  if (authorIds.length === 0) return;

  const rows = authorIds.map((authorId, index) => ({
    [fkColumn]: entityId,
    author_id: authorId,
    position: index,
  }));

  const { error: insertError } = await (supabaseAdmin.from(table as any) as any).insert(rows);

  if (insertError) {
    throw new Error(`Error al guardar autores en ${table}: ${insertError.message}`);
  }
}

/**
 * Obtiene un Map<entityId, AuthorSummary[]> ordenado por `position` ascendente.
 * Degrada silenciosamente a Map vacío si la tabla puente aún no fue migrada.
 */
export async function fetchAuthorsMapForEntities(
  table: AuthorBridgeTable,
  fkColumn: AuthorBridgeFkColumn,
  entityIds: string[]
): Promise<Map<string, AuthorSummary[]>> {
  const map = new Map<string, AuthorSummary[]>();
  const uniqueIds = Array.from(new Set(entityIds.map((id) => String(id).trim()).filter(Boolean)));
  if (uniqueIds.length === 0) return map;

  const { data, error } = await (supabaseAdmin.from(table as any) as any)
    .select(`${fkColumn}, position, authors(id, name, slug, avatar_url, social_url, specialty)`)
    .in(fkColumn, uniqueIds)
    .order('position', { ascending: true });

  if (error) {
    if (isMissingRelationError(error)) {
      console.warn(`[authorsServer] ${table} aún no existe; usando fallback sin tabla puente.`);
      return map;
    }
    console.error(`[authorsServer] Error consultando ${table}:`, error.message);
    return map;
  }

  for (const row of data || []) {
    const entityId = row?.[fkColumn];
    const authorObj = Array.isArray(row?.authors) ? row.authors[0] : row?.authors;
    if (!entityId || !authorObj?.id) continue;

    const list = map.get(entityId) || [];
    if (!list.some((a) => a.id === authorObj.id)) {
      list.push({
        id: authorObj.id,
        name: authorObj.name,
        slug: authorObj.slug ?? null,
        avatar_url: authorObj.avatar_url ?? null,
        social_url: authorObj.social_url ?? null,
        specialty: authorObj.specialty ?? null,
        position: typeof row.position === 'number' ? row.position : list.length,
      });
      map.set(entityId, list);
    }
  }

  return map;
}

/**
 * Obtiene los IDs de entidades (posts, gallery, activities) en las que participa un autor.
 * Degrada silenciosamente a [] si la tabla puente aún no existe.
 */
export async function fetchEntityIdsByAuthor(
  table: AuthorBridgeTable,
  fkColumn: AuthorBridgeFkColumn,
  authorId: string
): Promise<string[]> {
  if (!authorId) return [];

  const { data, error } = await (supabaseAdmin.from(table as any) as any)
    .select(fkColumn)
    .eq('author_id', authorId);

  if (error) {
    if (isMissingRelationError(error)) {
      console.warn(`[authorsServer] ${table} aún no existe; devolviendo [].`);
      return [];
    }
    console.error(`[authorsServer] Error consultando ${table} por author_id:`, error.message);
    return [];
  }

  const ids: string[] = [];
  const seen = new Set<string>();
  for (const row of data || []) {
    const val = row?.[fkColumn];
    if (typeof val === 'string' && val && !seen.has(val)) {
      seen.add(val);
      ids.push(val);
    }
  }
  return ids;
}

