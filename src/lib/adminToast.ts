export type AdminToastVariant = 'success' | 'warning' | 'error' | 'info';

export interface AdminToastOptions {
  message: string;
  variant?: AdminToastVariant;
  durationMs?: number;
}

declare global {
  interface Window {
    __adminToast?: (options: AdminToastOptions) => void;
  }
}

/**
 * Dispara una notificación flotante global por encima de cualquier modal del panel administrativo (z-[110]).
 */
export function showAdminToast(
  message: string,
  variant: AdminToastVariant = 'success',
  durationMs?: number
): void {
  if (typeof window === 'undefined') return;

  if (typeof window.__adminToast === 'function') {
    window.__adminToast({ message, variant, durationMs });
    return;
  }

  window.dispatchEvent(
    new CustomEvent<AdminToastOptions>('admin:toast', {
      detail: { message, variant, durationMs },
    })
  );
}

