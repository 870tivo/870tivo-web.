/**
 * ============================================================
 * SISTEMA TIPOGRÁFICO — 870tivo
 * ============================================================
 *
 * Tipografía fija global (Portal Público y Panel Administrativo):
 *   --font-sans  → "Inter", "Helvetica Neue", Helvetica, Arial, sans-serif
 *   --font-serif → "Helvetica Neue", Helvetica, "Inter", Arial, sans-serif
 *   --font-mono  → "Inter", "Helvetica Neue", Helvetica, Arial, sans-serif
 *
 * ============================================================
 */

/**
 * URL canónica de Google Fonts para cargar únicamente Inter.
 * Inter: 400 (normal) | 400 italic | 500 (medium) | 600 (semibold) | 700 (bold)
 */
export const FONTS_URL =
  'https://fonts.googleapis.com/css2?family=Inter:ital,wght@0,400;0,500;0,600;0,700;1,400&display=swap';

/**
 * Tokens tipográficos de referencia para el Panel Administrativo (Inter y Helvetica).
 */
export const ADMIN_FONT_TOKENS = {
  sans: '"Inter", "Helvetica Neue", Helvetica, Arial, sans-serif',
  serif: '"Helvetica Neue", Helvetica, "Inter", Arial, sans-serif',
  mono: '"Inter", "Helvetica Neue", Helvetica, Arial, sans-serif',
} as const;
