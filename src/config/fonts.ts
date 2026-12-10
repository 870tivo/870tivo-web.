/**
 * ============================================================
 * SISTEMA TIPOGRÁFICO — 870tivo
 * ============================================================
 *
 * 1. Panel Administrativo (html.admin-root — fuentes locales Fontsource, 0 externas):
 *    --font-sans  → "Host Grotesk Variable"  (UI, formularios, navegación, títulos de módulo/sección/modal)
 *    --font-serif → "Newsreader Variable"    (exclusivo para Vista Previa editorial del Blog)
 *    --font-mono  → "IBM Plex Mono"          (KPIs, fechas, contadores, paginación y auditoría)
 *
 * 2. Portal Público (:root — vigente hasta migración pública):
 *    --font-sans  → Inter                    (UI, cuerpo, nav, botones)
 *    --font-serif → Playfair Display         (títulos editoriales, h1, h2)
 *    --font-mono  → ui-monospace             (sistema)
 *
 * ============================================================
 */

/**
 * URL canónica de Google Fonts — usada EXCLUSIVAMENTE por el Portal Público (`BaseLayout.astro`).
 * El Panel Administrativo NO carga Google Fonts (usa paquetes locales @fontsource*).
 *
 * Inter:            400 (normal) | 500 (medium) | 600 (semibold) | 700 (bold)
 * Playfair Display: 400 normal | 400 italic | 600 semibold | 700 bold
 */
export const FONTS_URL =
  'https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=Playfair+Display:ital,wght@0,400;0,600;0,700;1,400&display=swap';

/**
 * Tokens tipográficos de referencia para el Panel Administrativo (Fontsource local).
 */
export const ADMIN_FONT_TOKENS = {
  sans: '"Host Grotesk Variable", ui-sans-serif, system-ui, sans-serif',
  serif: '"Newsreader Variable", Georgia, Cambria, "Times New Roman", serif',
  mono: '"IBM Plex Mono", ui-monospace, SFMono-Regular, Menlo, monospace',
} as const;
