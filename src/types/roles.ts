/**
 * Módulos disponibles en el sistema 870tivo
 */
export type SystemModule = 'publicaciones' | 'galeria' | 'usuarios' | 'actividades';

/**
 * Acciones CRUD estándar en el sistema
 */
export interface BaseModuleActions {
  read: boolean;
  create: boolean;
  update: boolean;
  delete: boolean;
}

/**
 * Acciones para módulos que soportan interruptores de visibilidad en el Dashboard (publicaciones, galería, actividades)
 */
export interface ContentModuleActions extends BaseModuleActions {
  toggle_visibility: boolean;
}

/**
 * Matriz de permisos granular por módulo guardada como JSONB en la base de datos
 */
export interface RolePermissions {
  publicaciones: ContentModuleActions;
  galeria: ContentModuleActions;
  actividades?: ContentModuleActions;
  usuarios: BaseModuleActions;
  [moduleKey: string]: BaseModuleActions | ContentModuleActions | undefined;
}

/**
 * Entidad Rol (representación exacta de la tabla public.roles de Supabase)
 */
export interface Role {
  id: string;
  name: string;
  description: string | null;
  permissions: RolePermissions;
  created_at: string;
  updated_at?: string;
  user_count?: number;
}

/**
 * Registro de vinculación entre usuario y rol (public.user_roles)
 */
export interface UserRole {
  user_id: string;
  role_id: string;
  assigned_at?: string;
  role?: Role;
}

/**
 * Datos de entrada para crear o editar un rol desde el Dashboard
 */
export interface RoleFormInput {
  name: string;
  description?: string | null;
  permissions: RolePermissions;
}

/**
 * Estructura de usuario con su rol asignado para la vista administrativa
 */
export interface AdminUserListItem {
  id: string;
  email: string;
  first_name?: string | null;
  last_name?: string | null;
  full_name?: string | null;
  created_at: string;
  invited_at?: string | null;
  registered_at?: string | null;
  last_sign_in_at?: string | null;
  roleId: string | null;
  roleName: string | null;
  permissions: RolePermissions | null;
}

/**
 * Acciones posibles sobre un módulo
 */
export type PermissionAction = 'read' | 'create' | 'update' | 'delete' | 'toggle_visibility';

/**
 * Permisos por defecto vacíos (todos en false) para creación de nuevos roles
 */
export const DEFAULT_EMPTY_PERMISSIONS: RolePermissions = {
  publicaciones: {
    read: false,
    create: false,
    update: false,
    delete: false,
    toggle_visibility: false,
  },
  galeria: {
    read: false,
    create: false,
    update: false,
    delete: false,
    toggle_visibility: false,
  },
  actividades: {
    read: false,
    create: false,
    update: false,
    delete: false,
    toggle_visibility: false,
  },
  usuarios: {
    read: false,
    create: false,
    update: false,
    delete: false,
  },
};

/**
 * Metadata descriptiva de cada módulo para renderizar la matriz de permisos en UI
 */
export const SYSTEM_MODULES_CONFIG: Array<{
  id: SystemModule;
  label: string;
  description: string;
  hasVisibilityToggle: boolean;
  publishImpact?: string;
}> = [
    {
      id: 'publicaciones',
      label: 'Blog',
      description: 'Gestión editorial del blog, ensayos, reseñas críticas y visibilidad en landing page.',
      hasVisibilityToggle: true,
      publishImpact: 'Permite aprobar borradores en espera y publicarlos en la landing (dispara el newsletter la primera vez).',
    },
    {
      id: 'galeria',
      label: 'Galería de Arte',
      description: 'Catálogo de obras, fichas técnicas, artistas y exposiciones presenciales.',
      hasVisibilityToggle: true,
      publishImpact: 'Permite publicar u ocultar obras y exposiciones en la galería pública.',
    },
    {
      id: 'actividades',
      label: 'Actividades & Programación',
      description: 'Ciclos de cine, club de lectura, talleres y encuentros de la agenda cultural.',
      hasVisibilityToggle: true,
      publishImpact: 'Permite publicar u ocultar eventos y programación en la web.',
    },
    {
      id: 'usuarios',
      label: 'Usuarios & Roles',
      description: 'Administración de accesos, asignación de roles y control de privilegios.',
      hasVisibilityToggle: false,
    },
  ];

/**
 * Función de utilidad sincrónica para validar permisos en memoria
 */
export function hasModulePermission(
  permissions: RolePermissions | null | undefined,
  moduleName: SystemModule,
  action: PermissionAction
): boolean {
  if (!permissions) return false;
  const mod = (permissions[moduleName] as unknown as Record<string, boolean | undefined>) || undefined;
  if (!mod) return false;
  return Boolean(mod[action]);
}
