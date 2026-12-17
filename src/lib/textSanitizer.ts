import { FilterXSS } from 'xss';

const plainTextXss = new FilterXSS({
  whiteList: {},
  stripIgnoreTag: true,
  stripIgnoreTagBody: ['script', 'style', 'iframe', 'object', 'embed', 'noscript', 'template'],
  allowCommentTag: false,
  escapeHtml: (str: string) => str.replace(/[<>]/g, ''),
});

/**
 * Sanitiza texto plano ingresado por visitantes o administradores mediante `xss` (FilterXSS),
 * eliminando cualquier etiqueta HTML, script o carácter angular residual sin alterar comillas
 * ni acentos en texto plano.
 */
export function sanitizePlainText(raw: unknown, maxLength?: number): string {
  if (raw === null || raw === undefined) return '';
  const asString = String(raw)
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '');

  const cleaned = plainTextXss
    .process(asString)
    .replace(/[<>]/g, '')
    .trim();

  if (typeof maxLength === 'number' && maxLength > 0 && cleaned.length > maxLength) {
    return cleaned.slice(0, maxLength).trim();
  }

  return cleaned;
}

