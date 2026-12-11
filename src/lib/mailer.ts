import nodemailer from 'nodemailer';
import type { Transporter } from 'nodemailer';

export const DEFAULT_SITE_URL = 'https://870tivo-web.vercel.app';
export const DEFAULT_GMAIL_USER = '870colectivo@gmail.com';

function readRuntimeEnv(procValue: string | undefined, metaValue: string | undefined): string | undefined {
  const value = procValue ?? metaValue;
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : undefined;
}

/**
 * Resuelve la URL pública del sitio usando PUBLIC_SITE_URL con fallback a producción.
 * Prioriza `process.env` en runtime (Vercel Serverless) y usa `import.meta.env` como respaldo.
 */
export function getSiteUrl(): string {
  const procSiteUrl = typeof process !== 'undefined' && process.env ? process.env.PUBLIC_SITE_URL : undefined;
  const metaSiteUrl =
    typeof import.meta !== 'undefined' && import.meta.env ? import.meta.env.PUBLIC_SITE_URL : undefined;
  const raw = readRuntimeEnv(procSiteUrl, metaSiteUrl) || DEFAULT_SITE_URL;
  return raw.replace(/\/+$/, '');
}

/**
 * Obtiene las credenciales SMTP de Gmail desde las variables de entorno.
 * Normaliza espacios internos de GMAIL_APP_PASSWORD (formato de 16 caracteres de Google).
 */
export function getGmailCredentials(): { user: string; pass: string | undefined } {
  const procUser = typeof process !== 'undefined' && process.env ? process.env.GMAIL_USER : undefined;
  const metaUser = typeof import.meta !== 'undefined' && import.meta.env ? import.meta.env.GMAIL_USER : undefined;
  const user = readRuntimeEnv(procUser, metaUser) || DEFAULT_GMAIL_USER;

  const procPass = typeof process !== 'undefined' && process.env ? process.env.GMAIL_APP_PASSWORD : undefined;
  const metaPass =
    typeof import.meta !== 'undefined' && import.meta.env ? import.meta.env.GMAIL_APP_PASSWORD : undefined;
  const rawPass = readRuntimeEnv(procPass, metaPass);
  const pass = rawPass ? rawPass.replace(/\s+/g, '') : undefined;

  return { user, pass: pass && pass.length > 0 ? pass : undefined };
}

/**
 * Crea el transporte de Nodemailer configurado para Gmail SMTP.
 * Retorna null si falta configurar GMAIL_APP_PASSWORD.
 */
export function createGmailTransporter(): Transporter | null {
  const { user, pass } = getGmailCredentials();
  if (!pass) {
    return null;
  }

  return nodemailer.createTransport({
    service: 'gmail',
    auth: {
      user,
      pass,
    },
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 15_000,
  });
}

