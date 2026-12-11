export type AdminConfirmVariant = 'warning' | 'danger' | 'info';

export interface AdminConfirmOptions {
  title: string;
  message: string;
  detail?: string;
  confirmText?: string;
  cancelText?: string;
  variant?: AdminConfirmVariant;
}

declare global {
  interface Window {
    __adminConfirm?: (options: AdminConfirmOptions) => Promise<boolean>;
    __isAdminConfirmOpen?: () => boolean;
  }
}

/**
 * Muestra el diálogo de confirmación editorial del panel administrativo.
 * Retorna una promesa que resuelve en `true` si el usuario confirma o `false` si cancela.
 */
export function confirmAdminDialog(options: AdminConfirmOptions): Promise<boolean> {
  if (typeof window !== 'undefined' && typeof window.__adminConfirm === 'function') {
    return window.__adminConfirm(options);
  }
  return Promise.resolve(false);
}

/**
 * Indica si el diálogo de confirmación global está abierto actualmente.
 */
export function isAdminConfirmOpen(): boolean {
  return Boolean(typeof window !== 'undefined' && window.__isAdminConfirmOpen?.());
}

