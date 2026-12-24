import type { NextRequest } from 'next/server';
import { getTranslations } from 'next-intl/server';
import { formatDateTime } from '@/i18n/format';
import { isLocale } from '@/i18n/locales';
import { AUDIT_EXPORT_MAX_ROWS, AUDIT_OBJECT_TYPES, isHdcError, isOwnNavigation } from '@/modules/hdc/api';
import { buildCsv } from '@/modules/hdt/api';
import { currentStaff, exportAuditNamed } from '@/modules/hdu/api';
import { diffLines } from '../diff';
import { auditInput, auditPeriodError, readAuditFilters } from '../query';

// Выгрузка журнала аудита в CSV (аудит удобства 06.12.2026, А6; решение 0290). Сессия сотрудника; права (только
// администратор), свежий вход, предел частоты и запись самой выгрузки в журнал держит модуль hdc. Отказ возвращает на
// экран журнала с кодом ошибки: ссылку открывают из браузера, а не из скрипта. Ответ не кешируется.
export const dynamic = 'force-dynamic';

const OBJECT_TYPES: readonly string[] = AUDIT_OBJECT_TYPES;

const plain = (status: number) => new Response(null, { status, headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });

export async function GET(request: NextRequest, { params }: RouteContext<'/[locale]/agent/settings/audit/export'>): Promise<Response> {
  const { locale } = await params;
  if (!isLocale(locale)) return plain(404);
  // Выгрузка пишет журнал и тратит попытки: предзагрузка ссылки и переход с чужого сайта её не запускают.
  if (!isOwnNavigation(request.headers)) return plain(403);
  const staff = await currentStaff();
  if (!staff) return plain(401);
  const query = Object.fromEntries(request.nextUrl.searchParams);
  const filters = readAuditFilters(query);
  const back = (code: string) => {
    const url = new URL(`/${locale}/agent/settings/audit`, request.nextUrl);
    for (const [key, value] of request.nextUrl.searchParams) url.searchParams.set(key, value);
    url.searchParams.set('exportError', code);
    return new Response(null, { status: 303, headers: { Location: url.toString(), 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });
  };
  if (auditPeriodError(filters)) return back('invalid_input');
  try {
    const out = await exportAuditNamed(staff, await auditInput(staff.actor, filters));
    const t = await getTranslations({ locale, namespace: 'agent.settings.audit' });
    const word = (raw: string) => (/^[A-Za-z_][A-Za-z0-9_]*$/.test(raw) && t.has(`words.${raw}`) ? t(`words.${raw}` as never) : raw);
    const csv = buildCsv(
      [t('columns.time'), t('columns.actor'), t('columns.action'), t('columns.object'), t('columns.objectId'), t('columns.org'), t('columns.changes'), t('columns.ip')],
      out.items.map((row) => [
        formatDateTime(row.createdOn, locale),
        row.actorName ?? (row.actorId ? row.actorId : t(`actorTypes.${row.actorType === 'agent' ? 'agent' : 'system'}`)),
        `${t(`actions.${row.action}` as never)} (${row.action})`,
        OBJECT_TYPES.includes(row.objectType) ? t(`objectTypes.${row.objectType}` as never) : row.objectType,
        row.objectId,
        row.orgName ?? row.orgId,
        diffLines(row.diff, word, t('none')).join('; '),
        row.ip,
      ]),
      { notice: out.truncated ? t('exportTruncated', { count: AUDIT_EXPORT_MAX_ROWS }) : undefined },
    );
    const day = new Date().toISOString().slice(0, 10);
    return new Response(csv, {
      status: 200,
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="smartup-hub-audit-${day}.csv"`,
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch (error) {
    if (!isHdcError(error)) throw error;
    if (error.code === 'forbidden') return plain(403);
    return back(error.code);
  }
}
