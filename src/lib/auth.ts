import { supabaseAdmin } from './supabase';
import type { 
  SystemModule, 
  PermissionAction, 
  RolePermissions, 
  Role 
} from '../types/roles';
export { hasModulePermission } from '../types/roles';
import { hasModulePermission } from '../types/roles';

export const SUPER_ADMIN_ROLE_NAMES = new Set(['super administrador', 'superadmin']);
export const RESERVED_ADMIN_ROLE_NAMES = new Set([
  'super administrador',
  'superadmin',
  'administrador',
  'admin',
]);

/**
 * Normaliza un nombre de rol para comparaciones seguras insensibles a mayúsculas/espacios.
 */
export function normalizeRoleName(name: string | null | undefined): string {
  return (name || '').trim().toLowerCase();
}

/**
 * Indica si un nombre o rol corresponde a Super Administrador.
 */
export function isSuperAdminRole(role: Role | { name?: string | null } | null | undefined): boolean {
  return SUPER_ADMIN_ROLE_NAMES.has(normalizeRoleName(role?.name));
}

/**
 * Indica si un nombre de rol está reservado para perfiles administrativos elevados
 * (Super Administrador / Administrador).
 */
export function isReservedAdminRoleName(name: string | null | undefined): boolean {
  return RESERVED_ADMIN_ROLE_NAMES.has(normalizeRoleName(name));
}

/**
 * Valida si un usuario puede VISUALIZAR (solo lectura) los módulos administrativos
 * críticos (/roles, /usuarios, GET /api/admin/roles).
 *
 * IMPORTANTE: NO usar esta función para autorizar operaciones de escritura
 * (POST / PUT / PATCH / DELETE). Para mutaciones usar `hasUsersWritePermission()`.
 */
export function isUserAdminOrHasAccess(
  role: Role | null | undefined,
  permissions: RolePermissions | null | undefined
): boolean {
  if (!role && !permissions) return false;

  // 1. Verificación por nombre de rol administrativo
  if (role?.name && isReservedAdminRoleName(role.name)) {
    return true;
  }

  // 2. Verificación de solo lectura por matriz granular (módulo 'usuarios')
  if (permissions) {
    if (hasModulePermission(permissions, 'usuarios', 'read')) {
      return true;
    }
  }

  return false;
}

/**
 * Valida si un usuario posee permiso explícito de escritura ('create' | 'update' | 'delete')
 * sobre el módulo 'usuarios' (Roles & Usuarios), o si es Super Administrador.
 * Desacopla completamente el permiso de lectura (`usuarios.read`) de las mutaciones.
 */
export async function hasUsersWritePermission(
  userId: string | undefined,
  role: Role | null | undefined,
  isSuperAdmin: boolean | undefined,
  action: 'create' | 'update' | 'delete'
): Promise<boolean> {
  if (!userId) return false;
  if (isSuperAdmin || isSuperAdminRole(role)) return true;
  return hasPermission(userId, 'usuarios', action);
}


/**
 * Matriz de permisos con acceso total para Super Administradores
 */
export const FULL_SUPERADMIN_PERMISSIONS: RolePermissions = {
  publicaciones: {
    read: true,
    create: true,
    update: true,
    delete: true,
    toggle_visibility: true,
  },
  galeria: {
    read: true,
    create: true,
    update: true,
    delete: true,
    toggle_visibility: true,
  },
  actividades: {
    read: true,
    create: true,
    update: true,
    delete: true,
    toggle_visibility: true,
  },
  usuarios: {
    read: true,
    create: true,
    update: true,
    delete: true,
  },
};

/**
 * Consulta si un usuario tiene un permiso específico sobre un módulo.
 * Utiliza primariamente la función RPC 'has_permission' de PostgreSQL/Supabase,
 * y cuenta con fallback directo sobre la tabla 'user_roles' y 'roles'.
 * 
 * @param userId - UUID del usuario autenticado
 * @param module - Identificador del módulo ('publicaciones' | 'galeria' | 'usuarios')
 * @param action - Acción requerida ('read' | 'create' | 'update' | 'delete' | 'toggle_visibility')
 */
export async function hasPermission(
  userId: string,
  module: SystemModule,
  action: PermissionAction | string
): Promise<boolean> {
  if (!userId) return false;

  let rpcResult: unknown = undefined;
  let rpcError: { message?: string } | null = null;

  try {
    // 1. Intento primario: Llamada a la RPC 'has_permission'
    const res = await supabaseAdmin.rpc('has_permission', {
      _user_id: userId,
      _module: module,
      _action: action,
    });
    rpcResult = res.data;
    rpcError = res.error;

    if (!rpcError && rpcResult === true) {
      return true;
    }

    if (rpcError) {
      console.warn('RPC has_permission fallback to direct query:', rpcError.message);
    }
  } catch (err) {
    rpcError = { message: String(err) };
    console.warn('Error llamando a RPC has_permission, ejecutando fallback:', err);
  }

  // 2. Fallback y garantía para Super Administrador: Consulta directa a 'user_roles' uniendo con 'roles'
  try {
    const { data, error } = await supabaseAdmin
      .from('user_roles')
      .select('role_id, roles(id, name, permissions)')
      .eq('user_id', userId)
      .maybeSingle();

    if (error || !data || !data.roles) {
      return !rpcError && typeof rpcResult === 'boolean' ? rpcResult : false;
    }

    const roleData = Array.isArray(data.roles) ? data.roles[0] : data.roles;
    if (!roleData) {
      return !rpcError && typeof rpcResult === 'boolean' ? rpcResult : false;
    }

    // Super Administrador siempre conserva todos los privilegios del sistema
    if (isSuperAdminRole(roleData)) {
      return true;
    }

    if (!rpcError && typeof rpcResult === 'boolean') {
      return rpcResult;
    }

    const permissions = roleData.permissions as RolePermissions | undefined;
    if (!permissions || !permissions[module]) {
      return false;
    }

    const moduleActions = permissions[module] as unknown as Record<string, boolean | undefined>;
    return Boolean(moduleActions[action]);
  } catch (err) {
    console.error('Error verificando permiso en hasPermission:', err);
    return !rpcError && typeof rpcResult === 'boolean' ? rpcResult : false;
  }
}

/**
 * Obtiene el rol y la matriz de permisos completa del usuario en SSR
 * 
 * @param userId - UUID del usuario
 */
export async function getUserRoleAndPermissions(userId: string): Promise<{
  role: Role | null;
  permissions: RolePermissions | null;
  isSuperAdmin: boolean;
}> {
  if (!userId) {
    return { role: null, permissions: null, isSuperAdmin: false };
  }

  try {
    const { data, error } = await supabaseAdmin
      .from('user_roles')
      .select('user_id, role_id, assigned_at, roles(*)')
      .eq('user_id', userId)
      .maybeSingle();

    if (error || !data || !data.roles) {
      return { role: null, permissions: null, isSuperAdmin: false };
    }

    const rawRole = (Array.isArray(data.roles) ? data.roles[0] : data.roles) as Role;
    const isSuperAdmin = isSuperAdminRole(rawRole);
    const permissions: RolePermissions = isSuperAdmin
      ? FULL_SUPERADMIN_PERMISSIONS
      : (rawRole.permissions as RolePermissions);
    const role: Role = isSuperAdmin
      ? { ...rawRole, permissions: FULL_SUPERADMIN_PERMISSIONS }
      : rawRole;

    return {
      role,
      permissions,
      isSuperAdmin,
    };
  } catch (err) {
    console.error('Error al obtener rol y permisos del usuario:', err);
    return { role: null, permissions: null, isSuperAdmin: false };
  }
}

/**
 * Helper para obtener únicamente los permisos del usuario actual en SSR
 */
export async function getUserPermissions(userId: string): Promise<RolePermissions | null> {
  const result = await getUserRoleAndPermissions(userId);
  return result.permissions;
}

/**
 * Helper para obtener el rol asignado a un usuario
 */
export async function getUserRole(userId: string): Promise<Role | null> {
  const result = await getUserRoleAndPermissions(userId);
  return result.role;
}

/**
 * Obtiene el listado de todos los roles existentes con conteo de usuarios asignados
 */
export async function getAllRoles(): Promise<Role[]> {
  try {
    // 1. Obtener todos los roles
    const { data: roles, error: rolesError } = await supabaseAdmin
      .from('roles')
      .select('*')
      .order('created_at', { ascending: true });

    if (rolesError || !roles) {
      console.error('Error obteniendo roles:', rolesError);
      return [];
    }

    // 2. Obtener conteo de usuarios por rol desde user_roles
    const { data: userRoles, error: urError } = await supabaseAdmin
      .from('user_roles')
      .select('role_id');

    const countsByRoleId: Record<string, number> = {};
    if (!urError && userRoles) {
      for (const ur of userRoles) {
        countsByRoleId[ur.role_id] = (countsByRoleId[ur.role_id] || 0) + 1;
      }
    }

    return roles.map((r: any) => ({
      ...r,
      permissions: isSuperAdminRole(r) ? FULL_SUPERADMIN_PERMISSIONS : r.permissions,
      user_count: countsByRoleId[r.id] || 0,
    }));
  } catch (err) {
    console.error('Error en getAllRoles:', err);
    return [];
  }
}
