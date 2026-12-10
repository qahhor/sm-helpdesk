import { localizedTitle } from '@/i18n/page-metadata';
import { getLocale, getTranslations } from 'next-intl/server';
import { getDates } from '@/i18n/dates';
import { Link } from '@/i18n/navigation';
import { isLocale, type Locale } from '@/i18n/locales';
import { SPACE_CODE_PATTERN } from '@/modules/hdk/api/constants';
import { visibleSections } from '@/modules/hdk/api/kb-list';
import { listBrokenLinks } from '@/modules/hdk/api/link-checks';
import { requireStaffActor } from '@/modules/hdu/api';
import { Alert } from '@/ui/components/alert';

import { Card } from '@/ui/components/card';
import { Label } from '@/ui/components/label';
import { PageHeader } from '@/ui/components/PageHeader';
import { SectionNav } from '@/ui/components/SectionNav';
import { kbSectionNav } from '../section-nav';
import { Select } from '@/ui/components/select';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { spaceName } from '../spaces/names';

import { SubmitButton } from '@/ui/components/SubmitButton';
export const generateMetadata = localizedTitle('agent.kb.links.title');

// "Ссылки статей" (веха K5, задача 12; UX-W-19, решение 18 плана K5, ответ владельца 0245): нерабочие ссылки
// опубликованных статей видимых пространств по итогам ночного обхода и проверок по кнопке, новые первыми. Права и
// видимость проверяют модуль hdk и база (строки статей пространств с уровнем 1). Кеша нет: страница читает базу на
// каждый запрос. Адрес ссылки показывается текстом: по непроверенному адресу из списка не переходят.

const TONE = { redirect: 'orange', broken: 'danger', blocked: 'danger', ok: 'green', unreachable: 'orange', skipped: 'gray' } as const;

export default async function KbLinksPage({ searchParams }: { searchParams: Promise<{ space?: string }> }) {
  const staff = await requireStaffActor();
  const t = await getTranslations('agent');
  const lk = await getTranslations('agent.kb.links');
  const d = await getDates();
  const page = await getLocale();
  const place: Locale = isLocale(page) ? page : 'ru';
  const { space } = await searchParams;
  const spaces = (await visibleSections(staff)).filter((row) => row.level >= 1);
  const spaceCode = space && SPACE_CODE_PATTERN.test(space) && spaces.some((row) => row.code === space) ? space : undefined;
  const rows = spaces.length > 0 ? await listBrokenLinks(staff, spaceCode ? { spaceCode } : {}) : [];

  return (
    <>
      <PageHeader title={lk('title')} breadcrumbs={[{ label: t('nav.groups.knowledge') }, { label: lk('kb'), href: '/agent/kb' }, { label: lk('title') }]} breadcrumbsLabel={t('breadcrumbs')} />
      <SectionNav {...await kbSectionNav(staff, 'links')}>
        <div className="flex flex-col gap-4" data-testid="kb-links">
          <p className="max-w-prose text-secondary-foreground">{lk('intro')}</p>
          <form method="get" className="flex flex-wrap items-end gap-3" aria-label={lk('space')}>
            <div className="flex flex-col gap-1">
              <Label htmlFor="links-space">{lk('space')}</Label>
              <Select id="links-space" name="space" defaultValue={spaceCode ?? ''}>
                <option value="">{lk('anySpace')}</option>
                {spaces.map((row) => (
                  <option key={row.code} value={row.code}>
                    {spaceName(row.names, place, row.code)}
                  </option>
                ))}
              </Select>
            </div>
            <SubmitButton variant="secondary">
              {lk('apply')}
            </SubmitButton>
          </form>
          {rows.length === 0 ? (
            <Alert tone="info">{lk('empty')}</Alert>
          ) : (
            <Card className="overflow-x-auto outline-none focus-visible:ring-2 focus-visible:ring-ring" tabIndex={0} role="group" aria-label={lk('tableLabel')}>
              <table className="w-full text-sm" aria-label={lk('tableLabel')}>
                <thead>
                  <tr className="border-b border-border text-muted-foreground">
                    <th scope="col" className="px-3 py-2 text-start font-medium">
                      {lk('columns.article')}
                    </th>
                    <th scope="col" className="px-3 py-2 text-start font-medium">
                      {lk('columns.url')}
                    </th>
                    <th scope="col" className="px-3 py-2 text-start font-medium">
                      {lk('columns.state')}
                    </th>
                    <th scope="col" className="px-3 py-2 text-start font-medium">
                      {lk('columns.checked')}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => {
                    const article = /^article:([0-9]+)$/.exec(row.url)?.[1];
                    return (
                      <tr key={`${row.number} ${row.locale} ${row.blockId} ${row.url}`} className="border-b border-border align-top last:border-b-0" data-link-state={row.state}>
                        <th scope="row" className="px-3 py-3 text-start font-normal">
                          <Link href={`/agent/solutions/${row.number}?locale=${row.locale}`} className="text-link underline-offset-2 hover:underline">
                            {lk('articleRef', { number: row.number })}
                          </Link>
                          <span className="block break-words text-secondary-foreground" lang={row.locale}>
                            {row.title}
                          </span>
                        </th>
                        <td className="px-3 py-3 break-all">{article ? lk('articleLink', { number: article }) : row.url}</td>
                        <td className="px-3 py-3">
                          <span className="flex flex-col gap-1">
                            <StatusLabel tone={TONE[row.state]}>{lk(`states.${row.state}`)}</StatusLabel>
                            {row.state === 'redirect' && row.locationHost && <span className="text-secondary-foreground">{lk('redirectTo', { host: row.locationHost })}</span>}
                            {row.httpStatus !== null && <span className="text-secondary-foreground">{lk('httpStatus', { status: row.httpStatus })}</span>}
                          </span>
                        </td>
                        <td className="px-3 py-3 whitespace-nowrap">
                          <time dateTime={row.checkedOn.toISOString()}>{d.dateTime(row.checkedOn)}</time>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </Card>
          )}
        </div>
      </SectionNav>
    </>
  );
}
