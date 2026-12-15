import { getTranslations } from 'next-intl/server';
import type { Locale } from '@/i18n/locales';
import type { StaffContext } from '@/modules/hdc/api';
import { linkReport } from '@/modules/hdk/api/link-checks';
import { LinkCheckPanel, type LinkPanelLabels } from './LinkCheckPanel';
import { SectionTitle } from '@/ui/components/typography';

// Ссылки версии статьи (веха K5, задача 12; UX-W-19, UX-W-07; решение 18 плана K5): итог последней проверки каждой
// ссылки и кнопка "Проверить ссылки" у автора. Список и опрос после запроса живут в клиентской панели (решение 0244,
// U-I2). Пункт готовности "ссылки" предупреждает, публикацию не закрывает.

/** Панель для сотрудника, который пишет статью (уровень автора): итоги и кнопка проверки. */
export async function LinkChecks({ staff, number, locale, versionId }: { staff: StaffContext; number: number; locale: Locale; versionId: string }) {
  const t = await getTranslations('agent.kb.links');
  const rows = await linkReport(staff, { number, locale, versionId }).catch(() => []);
  const labels: LinkPanelLabels = {
    never: t('panel.never'),
    check: t('panel.check'),
    requested: t('panel.requested'),
    updated: t('panel.updated'),
    failed: t('panel.failed'),
    states: t.raw('states') as LinkPanelLabels['states'],
    articleLink: t.raw('articleLink') as string,
    redirectTo: t.raw('redirectTo') as string,
    httpStatus: t.raw('httpStatus') as string,
  };
  return (
    <section aria-labelledby="solution-links" className="flex flex-col gap-2" data-testid="solution-links">
      <SectionTitle id="solution-links">
        {t('panel.title')}
      </SectionTitle>
      <p className="text-sm text-secondary-foreground">{t('panel.hint')}</p>
      <LinkCheckPanel number={number} locale={locale} versionId={versionId} rows={rows.map((row) => ({ ...row, checkedOn: row.checkedOn.toISOString() }))} canCheck labels={labels} />
    </section>
  );
}
