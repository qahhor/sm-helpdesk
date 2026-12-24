import 'server-only';
import { createTranslator } from 'next-intl';
import { getEnv } from '@/env';
import { formatDateTime } from '@/i18n/format';
import { logEvent } from '@/lib/log';
import ru from '../../../../messages/ru.json';
import { adminWatchEmails, oncallEmails } from '../core/mail-settings';
import { oncallSenderTo, oncallSender } from '../core/oncall';
import { renderMail } from '../mail/render';
import { type EmailProvider, getEmailProvider } from '../provider';

// Модуль hdn, слой api: сигналы о действиях администратора (план HDC2, 0.2; решение 0656). Получатели: отдельный список
// адресов (пуст: адреса дежурных) и чат дежурных. Служебные сообщения идут на русском, как остальные сигналы дежурным.

export type AdminAlertText = {
  action: string;
  /** Имя сотрудника; null: действие выполнила команда на сервере или фоновая задача. */
  who: string | null;
  object: string | null;
  from: string | null;
  to: string | null;
  ip: string | null;
  at: Date;
};

const t = createTranslator({ locale: 'ru', messages: ru, namespace: 'bot.adminAlert' });
const LABELS = ru.agent.settings.audit.actions as unknown as Record<string, Record<string, string>>;
const ROLES = ru.agent.settings.staff.roles as Record<string, string>;
const VALUES = ru.bot.adminAlert.values as Record<string, string>;

/** Подпись действия из журнала аудита: сигнал и журнал называют действие одинаково. */
export function adminActionLabel(action: string): string {
  const [group = '', name = ''] = action.split('.');
  return LABELS[group]?.[name] ?? action;
}

const valueLabel = (value: string): string => ROLES[value] ?? VALUES[value] ?? value;
const auditUrl = (): string => `${getEnv().HUB_URL}/ru/agent/settings/audit`;

export function adminAlertText(alert: AdminAlertText): string {
  return [
    t('title'),
    adminActionLabel(alert.action),
    t('who', { who: alert.who ?? t('console') }),
    alert.object ? t('object', { object: alert.object }) : null,
    alert.from !== null && alert.to !== null ? t('change', { from: valueLabel(alert.from), to: valueLabel(alert.to) }) : alert.to !== null ? t('now', { to: valueLabel(alert.to) }) : null,
    alert.ip ? t('ip', { ip: alert.ip }) : null,
    t('at', { at: formatDateTime(alert.at, 'ru') }),
    t('hint', { url: auditUrl() }),
  ]
    .filter((line) => line !== null)
    .join('\n');
}

export function adminDigestText(rows: { action: string; count: number }[]): string {
  if (rows.length === 0) return [t('digestTitle'), t('digestEmpty')].join('\n');
  return [t('digestTitle'), ...rows.map((row) => t('digestRow', { action: adminActionLabel(row.action), count: row.count })), t('hint', { url: auditUrl() })].join('\n');
}

export type AdminAlertDeps = { provider?: EmailProvider };

/**
 * Отправляет сообщение получателям сигналов и, если получателей сменили, прежним тоже. Возвращает, сколько было
 * получателей и до скольких дошло. Сбой одного получателя не мешает другим. key: ключ письма от повторов.
 */
export async function sendAdminAlert(
  message: { text: string; key: string; previousEmails?: string[]; previousChat?: string | null },
  deps: AdminAlertDeps = {},
): Promise<{ targets: number; delivered: number }> {
  const watch = await adminWatchEmails();
  const emails = [...new Set([...(watch.length > 0 ? watch : await oncallEmails()), ...(message.previousEmails ?? [])])];
  const senders = [await oncallSender(), message.previousChat ? await oncallSenderTo(message.previousChat) : null].filter((sender) => sender !== null);
  let delivered = 0;
  const attempt = async (channel: 'telegram' | 'email', send: () => Promise<unknown>) => {
    try {
      await send();
      delivered++;
    } catch (error) {
      logEvent('error', 'ops.admin_alert_not_sent', { channel, error });
    }
  };
  for (const sender of senders) await attempt('telegram', () => sender.send(message.text));
  if (emails.length > 0) {
    const env = getEnv();
    const provider = deps.provider ?? (await getEmailProvider());
    // В письме строка текста становится абзацем.
    const text = message.text.replaceAll('\n', '\n\n');
    const mail = await renderMail('ops_alert', 'ru', { template: 'ops_alert', text, url: auditUrl(), hubUrl: env.HUB_URL, supportAddress: null });
    for (const [index, to] of emails.entries())
      await attempt('email', () => provider.send({ to, subject: t('title'), html: mail.html, text: mail.text, headers: { 'Auto-Submitted': 'auto-generated' } }, `admin-${message.key}-${index}`));
  }
  return { targets: senders.length + emails.length, delivered };
}
