import type { APIRoute } from 'astro';
import { supabaseAdmin } from '../../../../lib/supabase';
import {
  getAllRoles,
  hasUsersWritePermission,
  isReservedAdminRoleName,
  isSuperAdminRole,
  isUserAdminOrHasAccess,
} from '../../../../lib/auth';
import { recordAuditLog } from '../../../../lib/auditLog';
import type { RoleFormInput } from '../../../../types/roles';

export const prerender = false;

/**
 * GET: Obtener listado de roles con número de usuarios asociados
 */
export const GET: APIRoute = async ({ locals }) => {
  if (!locals.user?.id) {
    return new Response(JSON.stringify({ success: false, message: 'No autenticado.' }), {
      status: 401,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  if (!isUserAdminOrHasAccess(locals.role, locals.permissions)) {
    return new Response(JSON.stringify({ success: false, message: 'Acceso denegado: Privilegios de administrador requeridos.' }), {
      status: 403,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  try {
    const roles = await getAllRoles();
    // Solo un Super Administrador puede ver el rol Super Administrador
    const requesterIsSuperAdmin = Boolean(locals.isSuperAdmin || isSuperAdminRole(locals.role));
    const visibleRoles = requesterIsSuperAdmin ? roles : roles.filter((r) => !isSuperAdminRole(r));
    return new Response(JSON.stringify({ success: true, roles: visibleRoles }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  } catch (err: any) {
    return new Response(
      JSON.stringify({ success: false, message: err?.message || 'Error al obtener roles' }),
      { status: 500, headers: { 'Content-Type': 'application/json' } }
    );
  }
};

/**
 * POST: Crear un nuevo rol
 */
export const POST: APIRoute = async ({ request, locals }) => {
  if (!locals.user?.id) {
    return new Response(JSON.stringify({ success: false, message: 'No autenticado.' }), {
      status: 401,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const canCreate = await hasUsersWritePermission(
    locals.user.id,
    locals.role,
    locals.isSuperAdmin,
    'create'
  );
  if (!canCreate) {
    return new Response(JSON.stringify({ success: false, message: 'Acceso denegado: No tienes permisos para crear roles.' }), {
      status: 403,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  try {
    const body: RoleFormInput = await request.json();
    const { name, description, permissions } = body;

    if (!name || typeof name !== 'string' || !name.trim()) {
      return new Response(
        JSON.stringify({ success: false, message: 'El nombre del rol es obligatorio.' }),
        { status: 400, headers: { 'Content-Type': 'application/json' } }
      );
    }

    if (!permissions || typeof permissions !== 'object') {
      return new Response(
        JSON.stringify({ success: false, message: 'La estructura de permisos es requerida.' }),
        { status: 400, headers: { 'Content-Type': 'application/json' } }
      );
    }

    // Protección anti-escalada de nombres reservados (insensible a mayúsculas/espacios)
    const requesterIsSuperAdmin = Boolean(locals.isSuperAdmin || isSuperAdminRole(locals.role));
    if (isSuperAdminRole({ name })) {
      return new Response(
        JSON.stringify({ success: false, message: 'El nombre "Super Administrador" está reservado por el sistema.' }),
        { status: 403, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (!requesterIsSuperAdmin && isReservedAdminRoleName(name)) {
      return new Response(
        JSON.stringify({ success: false, message: 'Acceso denegado: Solo un Super Administrador puede crear roles administrativos reservados.' }),
        { status: 403, headers: { 'Content-Type': 'application/json' } }
      );
    }
    const { data, error } = await supabaseAdmin
      .from('roles')
      .insert({
        name: name.trim(),
        description: description?.trim() || null,
        permissions,
      })
      .select()
      .single();

    if (error) {
      if (error.code === '23505') {
        return new Response(
          JSON.stringify({ success: false, message: 'Ya existe un rol con ese nombre.' }),
          { status: 409, headers: { 'Content-Type': 'application/json' } }
        );
      }
      throw error;
    }

    await recordAuditLog({
      userEmail: locals.user.email || 'Administrador',
      action: 'creó el rol',
      target: `«${data.name}»`,
      entityType: 'role',
      details: { id: data.id, name: data.name },
    });

    return new Response(
      JSON.stringify({ success: true, message: 'Rol creado exitosamente.', role: data }),
      { status: 201, headers: { 'Content-Type': 'application/json' } }
    );
  } catch (err: any) {
    console.error('Error al crear rol:', err);
    return new Response(
      JSON.stringify({ success: false, message: err?.message || 'Error al crear el rol en el servidor' }),
      { status: 500, headers: { 'Content-Type': 'application/json' } }
    );
  }
};

/**
 * PUT: Actualizar un rol existente
 */
export const PUT: APIRoute = async ({ request, locals }) => {
  if (!locals.user?.id) {
    return new Response(JSON.stringify({ success: false, message: 'No autenticado.' }), {
      status: 401,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const canUpdate = await hasUsersWritePermission(
    locals.user.id,
    locals.role,
    locals.isSuperAdmin,
    'update'
  );
  if (!canUpdate) {
    return new Response(JSON.stringify({ success: false, message: 'Acceso denegado: No tienes permisos para modificar roles.' }), {
      status: 403,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  try {
    const body = await request.json();
    const { id, name, description, permissions } = body;

    if (!id || typeof id !== 'string') {
      return new Response(
        JSON.stringify({ success: false, message: 'El ID del rol es obligatorio.' }),
        { status: 400, headers: { 'Content-Type': 'application/json' } }
      );
    }

    if (!name || typeof name !== 'string' || !name.trim()) {
      return new Response(
        JSON.stringify({ success: false, message: 'El nombre del rol es obligatorio.' }),
        { status: 400, headers: { 'Content-Type': 'application/json' } }
      );
    }

    const requesterIsSuperAdmin = Boolean(locals.isSuperAdmin || isSuperAdminRole(locals.role));

    // Anti-auto-escalada: un usuario no Super Admin no puede modificar su propio rol
    if (!requesterIsSuperAdmin && locals.role?.id && locals.role.id === id.trim()) {
      return new Response(
        JSON.stringify({ success: false, message: 'Acceso denegado: No está permitido modificar tu propio rol.' }),
        { status: 403, headers: { 'Content-Type': 'application/json' } }
      );
    }

    // Comprobar si se intenta renombrar o escalar roles protegidos
    const { data: existingRole, error: fetchErr } = await supabaseAdmin
      .from('roles')
      .select('name')
      .eq('id', id)
      .single();

    if (fetchErr || !existingRole) {
      return new Response(
        JSON.stringify({ success: false, message: 'El rol especificado no existe.' }),
        { status: 404, headers: { 'Content-Type': 'application/json' } }
      );
    }

    if (isSuperAdminRole(existingRole)) {
      return new Response(
        JSON.stringify({
          success: false,
          message:
            'El rol Super Administrador es inmutable y siempre conserva todos los permisos del sistema.',
        }),
        { status: 403, headers: { 'Content-Type': 'application/json' } }
      );
    }

    if (isSuperAdminRole({ name })) {
      return new Response(
        JSON.stringify({
          success: false,
          message: 'El nombre "Super Administrador" está reservado por el sistema.',
        }),
        { status: 403, headers: { 'Content-Type': 'application/json' } }
      );
    }

    // Solo un Super Administrador puede modificar roles administrativos reservados
    // ni convertir otro rol en Super Administrador / Administrador (anti-escalada)
    if (
      !requesterIsSuperAdmin &&
      (isReservedAdminRoleName(existingRole.name) || isReservedAdminRoleName(name))
    ) {
      return new Response(
        JSON.stringify({ success: false, message: 'Acceso denegado: Solo un Super Administrador puede modificar o nombrar roles administrativos reservados.' }),
        { status: 403, headers: { 'Content-Type': 'application/json' } }
      );
    }

    const { data, error } = await supabaseAdmin
      .from('roles')
      .update({
        name: name.trim(),
        description: description?.trim() || null,
        permissions,
        updated_at: new Date().toISOString(),
      })
      .eq('id', id)
      .select()
      .single();

    if (error) {
      if (error.code === '23505') {
        return new Response(
          JSON.stringify({ success: false, message: 'Ya existe otro rol con ese nombre.' }),
          { status: 409, headers: { 'Content-Type': 'application/json' } }
        );
      }
      throw error;
    }

    await recordAuditLog({
      userEmail: locals.user.email || 'Administrador',
      action: 'actualizó el rol',
      target: `«${data.name}»`,
      entityType: 'role',
      details: { id: data.id, name: data.name },
    });

    return new Response(
      JSON.stringify({ success: true, message: 'Rol actualizado exitosamente.', role: data }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  } catch (err: any) {
    console.error('Error al actualizar rol:', err);
    return new Response(
      JSON.stringify({ success: false, message: err?.message || 'Error al actualizar el rol en el servidor' }),
      { status: 500, headers: { 'Content-Type': 'application/json' } }
    );
  }
};

/**
 * DELETE: Eliminar un rol
 */
export const DELETE: APIRoute = async ({ request, locals }) => {
  if (!locals.user?.id) {
    return new Response(JSON.stringify({ success: false, message: 'No autenticado.' }), {
      status: 401,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const canDelete = await hasUsersWritePermission(
    locals.user.id,
    locals.role,
    locals.isSuperAdmin,
    'delete'
  );
  if (!canDelete) {
    return new Response(JSON.stringify({ success: false, message: 'Acceso denegado: No tienes permisos para eliminar roles.' }), {
      status: 403,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  try {
    const url = new URL(request.url);
    const id = url.searchParams.get('id');

    if (!id) {
      return new Response(
        JSON.stringify({ success: false, message: 'El parámetro "id" es requerido.' }),
        { status: 400, headers: { 'Content-Type': 'application/json' } }
      );
    }

    const requesterIsSuperAdmin = Boolean(locals.isSuperAdmin || isSuperAdminRole(locals.role));
    if (!requesterIsSuperAdmin && locals.role?.id && locals.role.id === id.trim()) {
      return new Response(
        JSON.stringify({ success: false, message: 'Acceso denegado: No está permitido eliminar tu propio rol.' }),
        { status: 403, headers: { 'Content-Type': 'application/json' } }
      );
    }

    // Verificar si es Super Administrador o rol administrativo reservado
    const { data: existingRole, error: fetchErr } = await supabaseAdmin
      .from('roles')
      .select('name')
      .eq('id', id)
      .single();

    if (fetchErr || !existingRole) {
      return new Response(
        JSON.stringify({ success: false, message: 'El rol especificado no existe.' }),
        { status: 404, headers: { 'Content-Type': 'application/json' } }
      );
    }

    if (isSuperAdminRole(existingRole)) {
      return new Response(
        JSON.stringify({
          success: false,
          message:
            'El rol Super Administrador es inmutable y siempre conserva todos los permisos del sistema.',
        }),
        { status: 403, headers: { 'Content-Type': 'application/json' } }
      );
    }

    if (!requesterIsSuperAdmin && isReservedAdminRoleName(existingRole.name)) {
      return new Response(
        JSON.stringify({ success: false, message: 'Acceso denegado: Solo un Super Administrador puede eliminar roles administrativos reservados.' }),
        { status: 403, headers: { 'Content-Type': 'application/json' } }
      );
    }

    // Verificar si hay usuarios con este rol asignado
    const { count, error: countErr } = await supabaseAdmin
      .from('user_roles')
      .select('*', { count: 'exact', head: true })
      .eq('role_id', id);

    if (!countErr && (count || 0) > 0) {
      return new Response(
        JSON.stringify({ 
          success: false, 
          message: `No se puede eliminar este rol porque está asignado a ${count} usuario(s). Reasigna los usuarios antes de eliminarlo.` 
        }),
        { status: 409, headers: { 'Content-Type': 'application/json' } }
      );
    }

    // Eliminar
    const { error: deleteErr } = await supabaseAdmin
      .from('roles')
      .delete()
      .eq('id', id);

    if (deleteErr) throw deleteErr;

    await recordAuditLog({
      userEmail: locals.user.email || 'Administrador',
      action: 'eliminó el rol',
      target: `«${existingRole.name}»`,
      entityType: 'role',
      details: { id, name: existingRole.name },
    });

    return new Response(
      JSON.stringify({ success: true, message: 'Rol eliminado exitosamente.' }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  } catch (err: any) {
    console.error('Error al eliminar rol:', err);
    return new Response(
      JSON.stringify({ success: false, message: err?.message || 'Error al eliminar el rol' }),
      { status: 500, headers: { 'Content-Type': 'application/json' } }
    );
  }
};
