import { supabaseAdmin } from './supabase';
import { isSuperAdminRole } from './auth';

export interface ResolveRegisteredAtInput {
  profileRegisteredAt?: string | null;
  profileUpdatedAt?: string | null;
  metaRegisteredAt?: string | null;
  emailConfirmedAt?: string | null;
  confirmedAt?: string | null;
  lastSignInAt?: string | null;
  hasCompletedName: boolean;
}

function normalizeIsoTimestamp(value: unknown): string | null {
  if (typeof value !== 'string' || !value.trim()) return null;
  const parsed = new Date(value.trim());
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toISOString();
}

/**
 * Resuelve la fecha real en que el usuario completó su registro/perfil
 * (o `null` si la invitación sigue pendiente de activación).
 */
export function resolveUserRegisteredAt(input: ResolveRegisteredAtInput): string | null {
  const fromProfile = normalizeIsoTimestamp(input.profileRegisteredAt);
  if (fromProfile) return fromProfile;

  const fromMeta = normalizeIsoTimestamp(input.metaRegisteredAt);
  if (fromMeta) return fromMeta;

  const emailConfirmed = normalizeIsoTimestamp(input.emailConfirmedAt);
  const confirmed = normalizeIsoTimestamp(input.confirmedAt);
  const lastSignIn = normalizeIsoTimestamp(input.lastSignInAt);
  const profileUpdated = normalizeIsoTimestamp(input.profileUpdatedAt);

  if (input.hasCompletedName) {
    return emailConfirmed || confirmed || profileUpdated || lastSignIn || null;
  }

  if (emailConfirmed || confirmed || lastSignIn) {
    return emailConfirmed || confirmed || lastSignIn || null;
  }

  return null;
}

/**
 * Obtiene los timestamps ISO de registros completados recientes para alimentar
 * el indicador discreto de nuevos registros en el header administrativo.
 */
export async function getRecentUserRegistrationTimestamps(options: {
  excludeUserId?: string;
  includeSuperAdmins: boolean;
  limit?: number;
}): Promise<string[]> {
  const { excludeUserId, includeSuperAdmins, limit = 50 } = options;

  try {
    const superAdminIds = new Set<string>();
    if (!includeSuperAdmins) {
      const { data: userRoles } = await supabaseAdmin
        .from('user_roles')
        .select('user_id, roles(name)');

      for (const row of (userRoles || []) as Array<any>) {
        const roleObj = Array.isArray(row.roles) ? row.roles[0] : row.roles;
        if (row.user_id && isSuperAdminRole(roleObj)) {
          superAdminIds.add(String(row.user_id));
        }
      }
    }

    // Ruta rápida: consultar public.profiles.registered_at cuando la columna exista
    const { data: profileRows, error: profErr } = await supabaseAdmin
      .from('profiles')
      .select('id, registered_at')
      .not('registered_at', 'is', null)
      .order('registered_at', { ascending: false })
      .limit(limit);

    if (!profErr && Array.isArray(profileRows)) {
      const timestamps: string[] = [];
      for (const p of profileRows as Array<{ id: string; registered_at: string | null }>) {
        if (!p.id || p.id === excludeUserId) continue;
        if (!includeSuperAdmins && superAdminIds.has(p.id)) continue;
        const iso = normalizeIsoTimestamp(p.registered_at);
        if (iso) timestamps.push(iso);
      }
      return timestamps;
    }

    // Degradación limpia si aún no se ha aplicado la columna `registered_at` en `public.profiles`
    const [{ data: authData }, { data: allProfiles }] = await Promise.all([
      supabaseAdmin.auth.admin.listUsers({ page: 1, perPage: 200 }),
      supabaseAdmin.from('profiles').select('id, first_name, last_name, updated_at'),
    ]);

    const profMap = new Map<string, { hasName: boolean; updatedAt: string | null }>();
    for (const p of (allProfiles || []) as Array<any>) {
      const hasName = Boolean((p.first_name || '').trim() || (p.last_name || '').trim());
      profMap.set(p.id, { hasName, updatedAt: p.updated_at || null });
    }

    const fallbackTimestamps: string[] = [];
    for (const u of authData?.users || []) {
      if (!u.id || u.id === excludeUserId) continue;
      if (!includeSuperAdmins && superAdminIds.has(u.id)) continue;

      const meta = (u.user_metadata || {}) as Record<string, any>;
      const prof = profMap.get(u.id);
      const hasMetaName = Boolean(
        (meta.first_name || '').toString().trim() ||
          (meta.last_name || '').toString().trim() ||
          (meta.full_name || '').toString().trim()
      );

      const resolved = resolveUserRegisteredAt({
        profileUpdatedAt: prof?.updatedAt,
        metaRegisteredAt: typeof meta.registered_at === 'string' ? meta.registered_at : null,
        emailConfirmedAt: u.email_confirmed_at || null,
        confirmedAt: (u as any).confirmed_at || null,
        lastSignInAt: u.last_sign_in_at || null,
        hasCompletedName: Boolean(prof?.hasName || hasMetaName),
      });

      if (resolved) {
        fallbackTimestamps.push(resolved);
      }
    }

    fallbackTimestamps.sort((a, b) => new Date(b).getTime() - new Date(a).getTime());
    return fallbackTimestamps.slice(0, limit);
  } catch (err) {
    console.warn('[userRegistrations] Error consultando registros recientes:', err);
    return [];
  }
}

