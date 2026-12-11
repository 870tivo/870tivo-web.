import { createClient } from '@supabase/supabase-js';
import type { Database } from '../types/database';

export type { Database };

const supabaseUrl = (import.meta.env.PUBLIC_SUPABASE_URL || '') as string;
const supabaseAnonKey = (import.meta.env.PUBLIC_SUPABASE_ANON_KEY || '') as string;
const supabaseServiceRoleKey = (
  (typeof import.meta !== 'undefined' && import.meta.env ? import.meta.env.SUPABASE_SERVICE_ROLE_KEY : '') ||
  (typeof process !== 'undefined' && process.env ? process.env.SUPABASE_SERVICE_ROLE_KEY : '') ||
  ''
) as string;

export const supabase = createClient(supabaseUrl, supabaseAnonKey, {
  auth: {
    persistSession: true,
    storage: typeof window !== 'undefined' ? window.sessionStorage : undefined,
    autoRefreshToken: true,
    detectSessionInUrl: true,
  }
});

/**
 * Cliente administrativo de Supabase con Service Role Key.
 * Diseñado para operaciones SSR y endpoints de administración backend.
 */
export const supabaseAdmin = createClient(
  supabaseUrl,
  supabaseServiceRoleKey || supabaseAnonKey,
  {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  }
);

/**
 * Synchronizes Supabase auth session tokens to HttpOnly cookies via SSR endpoint.
 * Never writes session tokens through `document.cookie`.
 */
export async function setAuthCookies(
  session: { access_token: string; refresh_token?: string; expires_in?: number } | null
): Promise<boolean> {
  if (typeof window === 'undefined') return false;

  if (session?.access_token) {
    try {
      const res = await fetch('/api/auth/set-session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({
          access_token: session.access_token,
          refresh_token: session.refresh_token,
          expires_in: session.expires_in,
        }),
      });
      return res.ok;
    } catch {
      return false;
    }
  }

  // Cleanup any legacy non-HttpOnly cookies client-side; HttpOnly cookies are cleared by /api/admin/auth/logout.
  if (typeof document !== 'undefined') {
    const isSecure = window.location.protocol === 'https:' ? '; Secure' : '';
    document.cookie = `sb-access-token=; Path=/; Max-Age=0; SameSite=Lax${isSecure}`;
    document.cookie = `sb-refresh-token=; Path=/; Max-Age=0; SameSite=Lax${isSecure}`;
  }
  return true;
}

/**
 * Clears Supabase auth cookies.
 */
export function clearAuthCookies() {
  void setAuthCookies(null);
}
