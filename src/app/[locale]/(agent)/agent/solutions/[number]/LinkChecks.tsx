import { getTranslations } from 'next-intl/server';
import { getDates } from '@/i18n/dates';
import type { Locale } from '@/i18n/locales';
import type { StaffContext } from '@/modules/hdc/api';
import { linkReport } from '@/modules/hdk/api/link-checks';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { LinkCheckButton } from './LinkCheckButton';

// Ссылки версии статьи (веха K5, задача 12; UX-W-19, UX-W-07; решение 18 плана K5): итог последней проверки каждой
// ссылки и кнопка "Проверить ссылки" у автора. Адрес показывается текстом, не ссылкой: сотрудник не переходит по
// непроверенному адресу из этой панели. Пункт готовности "ссылки" предупреждает, публикацию не закрывает.

const TONE = { ok: 'green', redirect: 'orange', broken: 'danger', unreachable: 'orange', blocked: 'danger', skipped: 'gray' } as const;

/** Панель для сотрудника, который пишет статью (уровень автора): итоги и кнопка проверки. */
export async function LinkChecks({ staff, number, locale, versionId }: { staff: StaffContext; number: number; locale: Locale; versionId: string }) {
  const t = await getTranslations('agent.kb.links');
  const d = await getDates();
  const rows = await linkReport(staff, { number, locale, versionId }).catch(() => []);
  return (
    <section aria-labelledby="solution-links" className="flex flex-col gap-2" data-testid="solution-links">
      <h2 id="solution-links" className="text-lg font-semibold">
        {t('panel.title')}
      </h2>
      <p className="text-sm text-secondary-foreground">{t('panel.hint')}</p>
      {rows.length === 0 ? (
        <p className="text-sm text-secondary-foreground">{t('panel.never')}</p>
      ) : (
        <ul className="flex flex-col gap-2 text-sm">
          {rows.map((row) => {
            const article = /^article:([0-9]+)$/.exec(row.url)?.[1];
            return (
              <li key={`${row.blockId} ${row.url}`} data-link-state={row.state} className="flex flex-wrap items-center gap-2">
                <StatusLabel tone={TONE[row.state]}>{t(`states.${row.state}`)}</StatusLabel>
                <span className="break-all">{article ? t('articleLink', { number: article }) : row.url}</span>
                {row.state === 'redirect' && row.locationHost && <span className="text-secondary-foreground">{t('redirectTo', { host: row.locationHost })}</span>}
                {row.httpStatus !== null && <span className="text-secondary-foreground">{t('httpStatus', { status: row.httpStatus })}</span>}
                <time className="text-xs text-secondary-foreground" dateTime={row.checkedOn.toISOString()}>
                  {d.dateTime(row.checkedOn)}
                </time>
              </li>
            );
          })}
        </ul>
      )}
      <LinkCheckButton number={number} locale={locale} versionId={versionId} labels={{ check: t('panel.check'), requested: t('panel.requested'), failed: t('panel.failed') }} />
    </section>
  );
}
