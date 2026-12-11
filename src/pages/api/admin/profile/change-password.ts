import type { APIRoute } from 'astro';
import { createClient } from '@supabase/supabase-js';
import { supabaseAdmin, supabase } from '../../../../lib/supabase';

export const prerender = false;

const JSON_HEADERS = { 'Content-Type': 'application/json' };
const MIN_PASSWORD_LENGTH = 10;

/**
 * POST /api/admin/profile/change-password
 * Re-autentica la contraseña actual del usuario y actualiza su contraseña (mínimo 10 caracteres).
 */
export const POST: APIRoute = async ({ request, locals, cookies }) => {
  try {
    // 1. Obtener usuario autenticado
    let currentUser = locals.user;

    if (!currentUser) {
      const accessToken =
        cookies.get('sb-access-token')?.value ||
        request.headers.get('Authorization')?.replace(/^Bearer\s+/i, '');

      if (accessToken) {
        const { data: authData } = await supabase.auth.getUser(accessToken);
        currentUser = authData?.user || null;
      }
    }

    if (!currentUser?.id || !currentUser.email) {
      return new Response(
        JSON.stringify({ success: false, message: 'Sesión no válida o expirada. Inicia sesión nuevamente.' }),
        { status: 401, headers: JSON_HEADERS }
      );
    }

    let body: Record<string, unknown>;
    try {
      body = (await request.json()) as Record<string, unknown>;
    } catch {
      return new Response(
        JSON.stringify({ success: false, message: 'Cuerpo de solicitud inválido.' }),
        { status: 400, headers: JSON_HEADERS }
      );
    }

    const { currentPassword, password, confirmPassword } = body ?? {};

    // 2. Validaciones estrictas de contraseña
    if (!currentPassword || typeof currentPassword !== 'string') {
      return new Response(
        JSON.stringify({ success: false, message: 'Debes ingresar tu contraseña actual para confirmar el cambio.' }),
        { status: 400, headers: JSON_HEADERS }
      );
    }

    if (!password || typeof password !== 'string') {
      return new Response(
        JSON.stringify({ success: false, message: 'La nueva contraseña es obligatoria.' }),
        { status: 400, headers: JSON_HEADERS }
      );
    }

    if (password.length < MIN_PASSWORD_LENGTH) {
      return new Response(
        JSON.stringify({
          success: false,
          message: `La nueva contraseña debe contener al menos ${MIN_PASSWORD_LENGTH} caracteres.`,
        }),
        { status: 400, headers: JSON_HEADERS }
      );
    }

    if (confirmPassword !== undefined && password !== confirmPassword) {
      return new Response(
        JSON.stringify({ success: false, message: 'Las contraseñas ingresadas no coinciden.' }),
        { status: 400, headers: JSON_HEADERS }
      );
    }

    if (currentPassword === password) {
      return new Response(
        JSON.stringify({ success: false, message: 'La nueva contraseña debe ser diferente de la actual.' }),
        { status: 400, headers: JSON_HEADERS }
      );
    }

    // 3. Re-autenticación obligatoria con la contraseña actual mediante cliente efímero aislado
    const supabaseUrl = (import.meta.env.PUBLIC_SUPABASE_URL || '') as string;
    const supabaseAnonKey = (import.meta.env.PUBLIC_SUPABASE_ANON_KEY || '') as string;
    const verifierClient = createClient(supabaseUrl, supabaseAnonKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    const { data: verifyData, error: verifyError } = await verifierClient.auth.signInWithPassword({
      email: currentUser.email,
      password: currentPassword,
    });

    if (verifyError || !verifyData?.user || verifyData.user.id !== currentUser.id) {
      return new Response(
        JSON.stringify({
          success: false,
          message: 'La contraseña actual es incorrecta. Verifícala e intenta nuevamente.',
        }),
        { status: 403, headers: JSON_HEADERS }
      );
    }

    // 4. Actualizar contraseña del usuario en Supabase Auth
    const { data, error } = await supabaseAdmin.auth.admin.updateUserById(currentUser.id, {
      password,
    });

    if (error) {
      console.error('Error al actualizar contraseña con supabaseAdmin:', error);
      return new Response(
        JSON.stringify({ success: false, message: error.message || 'Error al actualizar la contraseña.' }),
        { status: 400, headers: JSON_HEADERS }
      );
    }

    return new Response(
      JSON.stringify({
        success: true,
        message: 'Contraseña actualizada correctamente.',
        userId: data.user.id,
      }),
      { status: 200, headers: JSON_HEADERS }
    );
  } catch (err: any) {
    console.error('Error en POST /api/admin/profile/change-password:', err);
    return new Response(
      JSON.stringify({
        success: false,
        message: 'Error interno del servidor al procesar el cambio de contraseña.',
      }),
      { status: 500, headers: JSON_HEADERS }
    );
  }
};
