import { supabaseAdmin } from './supabase';
import { isReservedAdminRoleName, isUserAdminOrHasAccess } from './auth';
import { createGmailTransporter, getGmailCredentials, getSiteUrl } from './mailer';
import type { Role, RolePermissions } from '../types/roles';

export interface NewCommentNotificationPayload {
  postTitle: string;
  postSlug: string;
  authorName: string;
  content: string;
  createdAt: string;
}

const ADMIN_DASHBOARD_COMMENTS_PATH =
  '/2416f50b-da02-4a5b-86a8-61ae470ed3bd/dashboard#comentarios-moderacion';
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const HTML_ESCAPE_MAP: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

function escapeEmailHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => HTML_ESCAPE_MAP[char] || char);
}

function getFallbackAdminAlertEmails(): string[] {
  const procVal =
    typeof process !== 'undefined' && process.env ? process.env.ADMIN_ALERT_EMAILS : undefined;
  const metaVal =
    typeof import.meta !== 'undefined' && import.meta.env
      ? import.meta.env.ADMIN_ALERT_EMAILS
      : undefined;
  const raw = (procVal ?? metaVal ?? '').trim();
  if (!raw) return [];

  return Array.from(
    new Set(
      raw
        .split(/[,\s;]+/)
        .map((e) => e.trim().toLowerCase())
        .filter((e) => EMAIL_REGEX.test(e))
    )
  );
}

/**
 * Obtiene los correos de todos los administradores activos desde `user_roles` + `roles`
 * cruzados con Auth/Profiles, usando `ADMIN_ALERT_EMAILS` como respaldo si no se resuelven.
 */
export async function getActiveAdminEmails(): Promise<string[]> {
  const resolvedEmails = new Set<string>();

  try {
    const { data: userRoles, error: urError } = await supabaseAdmin
      .from('user_roles')
      .select('user_id, roles(id, name, permissions)');

    if (!urError && Array.isArray(userRoles) && userRoles.length > 0) {
      const adminUserIds = new Set<string>();

      for (const row of userRoles as Array<any>) {
        const roleData = (Array.isArray(row.roles) ? row.roles[0] : row.roles) as
          | (Partial<Role> & { permissions?: RolePermissions })
          | null
          | undefined;

        if (!row.user_id || !roleData) continue;
        if (
          isReservedAdminRoleName(roleData.name) ||
          isUserAdminOrHasAccess(roleData as Role, roleData.permissions ?? null)
        ) {
          adminUserIds.add(String(row.user_id));
        }
      }

      if (adminUserIds.size > 0) {
        const profileNameSet = new Set<string>();
        try {
          const { data: profiles } = await supabaseAdmin
            .from('profiles')
            .select('id, first_name, last_name')
            .in('id', Array.from(adminUserIds));

          for (const p of profiles || []) {
            if ((p.first_name || '').trim() || (p.last_name || '').trim()) {
              profileNameSet.add(p.id);
            }
          }
        } catch {
          // Continuar con metadata de Auth
        }

        const nowMs = Date.now();
        for (let page = 1; page <= 5; page++) {
          const { data: authData, error: authErr } = await supabaseAdmin.auth.admin.listUsers({
            page,
            perPage: 200,
          });

          if (authErr) break;
          const users = authData?.users || [];

          for (const u of users) {
            if (!adminUserIds.has(u.id)) continue;
            const email = (u.email || '').trim().toLowerCase();
            if (!EMAIL_REGEX.test(email)) continue;

            const bannedUntilMs = (u as any).banned_until
              ? new Date((u as any).banned_until).getTime()
              : 0;
            if (bannedUntilMs > nowMs) continue;

            const meta = (u.user_metadata || {}) as Record<string, any>;
            const hasMetaName = Boolean(
              (meta.first_name || '').toString().trim() ||
                (meta.last_name || '').toString().trim() ||
                (meta.full_name || '').toString().trim()
            );
            const isActivated = Boolean(
              u.email_confirmed_at ||
                (u as any).confirmed_at ||
                u.last_sign_in_at ||
                profileNameSet.has(u.id) ||
                hasMetaName
            );

            if (isActivated) {
              resolvedEmails.add(email);
            }
          }

          if (users.length < 200) break;
        }
      }
    }
  } catch (err) {
    console.warn('[CommentsAlert] Error consultando administradores activos:', err);
  }

  if (resolvedEmails.size === 0) {
    for (const fallbackEmail of getFallbackAdminAlertEmails()) {
      resolvedEmails.add(fallbackEmail);
    }
  }

  return Array.from(resolvedEmails);
}

export function buildNewCommentAlertHtml(payload: NewCommentNotificationPayload): string {
  const siteUrl = getSiteUrl();
  const moderationUrl = `${siteUrl}${ADMIN_DASHBOARD_COMMENTS_PATH}`;
  const postUrl = `${siteUrl}/blog/${encodeURIComponent(payload.postSlug)}`;
  const { user: gmailUser } = getGmailCredentials();

  const safeSiteUrl = escapeEmailHtml(siteUrl);
  const safeModerationUrl = escapeEmailHtml(moderationUrl);
  const safePostUrl = escapeEmailHtml(postUrl);
  const safeTitle = escapeEmailHtml(payload.postTitle || 'Publicación editorial');
  const safeAuthor = escapeEmailHtml(payload.authorName || 'Visitante');
  const safeContent = escapeEmailHtml(payload.content).replace(/\n/g, '<br/>');
  const safeSender = escapeEmailHtml(gmailUser.toUpperCase());

  const formattedDate = (() => {
    try {
      return new Intl.DateTimeFormat('es-CO', {
        timeZone: 'America/Bogota',
        dateStyle: 'medium',
        timeStyle: 'short',
      }).format(new Date(payload.createdAt));
    } catch {
      return payload.createdAt;
    }
  })();

  return `
<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Nuevo comentario pendiente · 870tivo</title>
</head>
<body style="margin:0;padding:32px 16px;background-color:#0d0d0f;font-family:'Inter','Helvetica Neue',Helvetica,Arial,sans-serif;color:#e4e4e7;">
  <div style="max-width:580px;margin:0 auto;background-color:#17171a;border:1px solid #27272a;border-radius:4px;overflow:hidden;">
    <div style="padding:24px 32px 20px;border-bottom:1px solid #27272a;">
      <a href="${safeSiteUrl}" target="_blank" rel="noopener noreferrer" style="font-size:18px;font-weight:900;letter-spacing:0.15em;color:#ffffff;text-decoration:none;">
        870tivo
      </a>
    </div>

    <div style="padding:32px;">
      <div style="font-size:10px;font-weight:700;letter-spacing:0.25em;text-transform:uppercase;color:#f97316;margin-bottom:10px;">
        Moderación de Comentarios
      </div>
      <h1 style="font-size:24px;line-height:1.3;margin:0 0 12px;color:#ffffff;font-weight:700;">
        Nuevo comentario en «${safeTitle}»
      </h1>
      <p style="font-size:14px;line-height:1.6;color:#d4d4d8;margin:0 0 20px;">
        Un lector ha enviado un comentario desde el portal público y está pendiente de revisión por el equipo administrativo.
      </p>

      <div style="background-color:#121214;border:1px solid #27272a;border-radius:4px;padding:16px 20px;margin-bottom:20px;">
        <div style="font-size:12px;color:#a1a1aa;margin-bottom:6px;">
          <strong style="color:#ffffff;">Autor:</strong> ${safeAuthor}
          &nbsp;·&nbsp;
          <span style="color:#71717a;">${escapeEmailHtml(formattedDate)}</span>
        </div>
        <div style="font-size:14px;line-height:1.65;color:#faf6f0;border-left:3px solid #E4572E;padding-left:12px;margin-top:10px;">
          ${safeContent}
        </div>
      </div>

      <div style="margin:26px 0 16px;">
        <a href="${safeModerationUrl}" target="_blank" rel="noopener noreferrer" style="display:inline-block;background-color:#E4572E;color:#ffffff;text-decoration:none;font-size:11px;font-weight:700;letter-spacing:0.18em;text-transform:uppercase;padding:14px 26px;border-radius:2px;">
          Moderar en el Panel Admin
        </a>
      </div>

      <div style="font-size:12px;color:#a1a1aa;">
        Artículo público:
        <a href="${safePostUrl}" target="_blank" rel="noopener noreferrer" style="color:#F2B134;text-decoration:underline;">
          ${safeTitle}
        </a>
      </div>
    </div>

    <div style="padding:20px 32px;background-color:#121214;border-top:1px solid #27272a;font-size:11px;color:#71717a;line-height:1.6;">
      Notificación automática para administradores activos de 870tivo.<br/>
      Remitente oficial: <strong style="color:#a1a1aa;">${safeSender}</strong>
    </div>
  </div>
</body>
</html>
  `.trim();
}

export function buildNewCommentAlertText(payload: NewCommentNotificationPayload): string {
  const siteUrl = getSiteUrl();
  const moderationUrl = `${siteUrl}${ADMIN_DASHBOARD_COMMENTS_PATH}`;
  const postUrl = `${siteUrl}/blog/${encodeURIComponent(payload.postSlug)}`;

  return [
    'Nuevo comentario pendiente de moderación · 870tivo',
    '',
    `Artículo: ${payload.postTitle}`,
    `Autor: ${payload.authorName}`,
    '',
    'Comentario:',
    payload.content,
    '',
    `Moderar en el panel: ${moderationUrl}`,
    `Ver artículo público: ${postUrl}`,
  ].join('\n');
}

/**
 * Envía alerta por correo a los administradores activos sin lanzar excepciones
 * para no interrumpir ni bloquear el envío público de comentarios.
 */
export async function notifyAdminsOnNewComment(
  payload: NewCommentNotificationPayload
): Promise<{ success: boolean; sentCount: number }> {
  try {
    const adminEmails = await getActiveAdminEmails();
    if (adminEmails.length === 0) {
      console.warn('[CommentsAlert] No se encontraron administradores activos para notificar.');
      return { success: false, sentCount: 0 };
    }

    const { user: gmailUser } = getGmailCredentials();
    const transporter = createGmailTransporter();

    if (!transporter) {
      console.warn(
        `[CommentsAlert] GMAIL_APP_PASSWORD no configurada; omitiendo alerta a ${adminEmails.length} administrador(es).`
      );
      return { success: false, sentCount: 0 };
    }

    await transporter.sendMail({
      from: `"870tivo · Moderación" <${gmailUser}>`,
      to: adminEmails.join(', '),
      subject: `Nuevo comentario en «${payload.postTitle}» · 870tivo`,
      html: buildNewCommentAlertHtml(payload),
      text: buildNewCommentAlertText(payload),
    });

    return { success: true, sentCount: adminEmails.length };
  } catch (err) {
    console.error('[CommentsAlert] Error enviando notificación de comentario:', err);
    return { success: false, sentCount: 0 };
  }
}

