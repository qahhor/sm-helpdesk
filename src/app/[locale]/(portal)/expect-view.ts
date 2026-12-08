import 'server-only';
import { getTranslations } from 'next-intl/server';
import { getClientDates } from '@/i18n/dates';
import { supportReturn } from '@/modules/hdt/api/hours';
import type { ClientContext } from '@/modules/hdu/api';

/**
 * Строка "чего ждать" вне рабочего времени (UX-C-04; план U1, решение 10; решение 0302): "Сейчас нерабочее время.
 * Сотрудник ответит в понедельник после 08:00." В рабочее время null: тогда экраны показывают свой обычный текст.
 * Одна на главную, форму нового обращения и подтверждение созданного обращения.
 */
export async function offHoursText(client: Pick<ClientContext, 'actor'>): Promise<string | null> {
  const found = await supportReturn(client).catch(() => null);
  if (!found) return null;
  const t = await getTranslations('client.expect');
  const d = await getClientDates();
  const day = t(`days.${found.day}`, { date: d.date(found.at, found.timeZone) });
  return t('offHours', { day, time: d.time(found.at, found.timeZone) });
}
