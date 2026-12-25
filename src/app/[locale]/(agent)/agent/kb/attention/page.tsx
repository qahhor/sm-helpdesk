import { localizedTitle } from '@/i18n/page-metadata';
import { SearchField } from '@/ui/components/SearchField';
import { listQuery } from '@/lib/list-search';
import { getLocale, getTranslations } from 'next-intl/server';
import { getDates } from '@/i18n/dates';
import { Link } from '@/i18n/navigation';
import { isLocale, type Locale } from '@/i18n/locales';
import { ATTENTION_LIST_MAX, ATTENTION_REASONS, type AttentionReason, listAttention } from '@/modules/hdk/api/attention';
import { SPACE_CODE_PATTERN } from '@/modules/hdk/api/constants';
import { visibleSections } from '@/modules/hdk/api/kb-list';
import { requireStaffActor } from '@/modules/hdu/api';
import { Alert } from '@/ui/components/alert';

import { Card } from '@/ui/components/card';
import { Label } from '@/ui/components/label';
import { PageHeader } from '@/ui/components/PageHeader';
import { SectionNav } from '@/ui/components/SectionNav';
import { kbSectionNav } from '../section-nav';
import { Select } from '@/ui/components/select';
import { StatusLabel, type StatusTone } from '@/ui/components/StatusLabel';
import { spaceName } from '../spaces/names';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { Table, THead, Th, Tr, Td } from '@/ui/components/DataTable';
import { Checkbox } from '@/ui/components/checkbox';
import { KB_LEVELS } from '@/modules/hdk/api/constants';

export const generateMetadata = localizedTitle('agent.kb.attention.title');

// "Статьи, требующие внимания" (веха K8, KB-53; план K8-2, решения 8, 9): одна строка на статью с причинами,
// сортировка по числу причин и дате изменения, фильтры пространства, причины и "только мои". Права и видимость
// проверяют модуль hdk и база: статьи пространств, где у сотрудника уровень 2. Кеша нет.

const TONE: Record<AttentionReason, StatusTone> = {
  needs_review: 'danger',
  bad_outcomes: 'danger',
  quality: 'orange',
  broken_links: 'orange',
  outdated_translation: 'blue',
  tickets_after_reading: 'danger',
  no_views: 'gray',
};

export default async function KbAttentionPage({ searchParams }: { searchParams: Promise<{ space?: string; reason?: string; mine?: string }> }) {
  const find = listQuery(await searchParams);
  const staff = await requireStaffActor();
  const t = await getTranslations('agent');
  const at = await getTranslations('agent.kb.attention');
  const d = await getDates();
  const page = await getLocale();
  const place: Locale = isLocale(page) ? page : 'ru';
  const query = await searchParams;
  const spaces = (await visibleSections(staff)).filter((row) => row.level >= KB_LEVELS.author);
  const spaceCode = query.space && SPACE_CODE_PATTERN.test(query.space) && spaces.some((row) => row.code === query.space) ? query.space : undefined;
  const reason = (ATTENTION_REASONS as readonly string[]).includes(query.reason ?? '') ? (query.reason as AttentionReason) : undefined;
  const mine = query.mine === '1';
  const found = spaces.length > 0 ? await listAttention(staff, { q:find, ...(spaceCode ? { spaceCode } : {}), ...(reason ? { reason } : {}), ...(mine ? { mine } : {}) }) : [];
  const truncated = found.length > ATTENTION_LIST_MAX;
  const rows = found.slice(0, ATTENTION_LIST_MAX);
  const spaceNameOf = new Map(spaces.map((row) => [row.spaceId, spaceName(row.names, place, row.code)]));

  return (
    <>
      <PageHeader title={at('title')} breadcrumbs={[{ label: t('nav.groups.knowledge') }, { label: at('kb'), href: '/agent/kb' }, { label: at('title') }]} breadcrumbsLabel={t('breadcrumbs')} />
      <SectionNav {...await kbSectionNav(staff, 'attention')}>
        <SearchField q={find} name="find" total={found.length} />
        <div className="flex flex-col gap-4" data-testid="kb-attention">
          <p className="max-w-prose text-secondary-foreground">{at('intro')}</p>
          {spaces.length === 0 ? (
            <Alert tone="info">{at('noRights')}</Alert>
          ) : (
            <>
              <form method="get" className="flex flex-wrap items-end gap-3" aria-label={at('filters')}>
                <div className="flex flex-col gap-1">
                  <Label htmlFor="attention-space">{at('space')}</Label>
                  <Select id="attention-space" name="space" defaultValue={spaceCode ?? ''}>
                    <option value="">{at('anySpace')}</option>
                    {spaces.map((row) => (
                      <option key={row.code} value={row.code}>
                        {spaceName(row.names, place, row.code)}
                      </option>
                    ))}
                  </Select>
                </div>
                <div className="flex flex-col gap-1">
                  <Label htmlFor="attention-reason">{at('reason')}</Label>
                  <Select id="attention-reason" name="reason" defaultValue={reason ?? ''}>
                    <option value="">{at('anyReason')}</option>
                    {ATTENTION_REASONS.map((value) => (
                      <option key={value} value={value}>
                        {at(`reasons.${value}`)}
                      </option>
                    ))}
                  </Select>
                </div>
                <label className="flex min-h-target items-center gap-2 text-sm">
                  <Checkbox name="mine" value="1" defaultChecked={mine} />
                  {at('mine')}
                </label>
                <SubmitButton variant="secondary">
                  {at('apply')}
                </SubmitButton>
              </form>
              {truncated && <Alert tone="info">{at('truncated', { count: ATTENTION_LIST_MAX })}</Alert>}
              {rows.length === 0 ? (
                <Alert tone="info">{at('empty')}</Alert>
              ) : (
                <Card className="overflow-x-auto outline-none focus-visible:ring-2 focus-visible:ring-ring" tabIndex={0} role="group" aria-label={at('tableLabel')}>
                  <Table aria-label={at('tableLabel')}>
                    <THead>
                      <tr>
                        {(['article', 'space', 'reasons', 'updated'] as const).map((column) => (
                          <Th key={column}>
                            {at(`columns.${column}`)}
                          </Th>
                        ))}
                      </tr>
                    </THead>
                    <tbody>
                      {rows.map((row) => (
                        <Tr key={row.articleId} data-article={row.number} data-reasons={row.reasons.join(' ')}>
                          <th scope="row" className="h-row px-3 py-2 text-start align-middle font-normal">
                            <Link href={`/agent/solutions/${row.number}?locale=${row.locale}`} className="text-link underline-offset-2 hover:underline">
                              {at('articleRef', { number: row.number })}
                            </Link>
                            <span className="block break-words text-secondary-foreground" lang={row.locale}>
                              {row.title || at('untitled')}
                            </span>
                          </th>
                          <Td>{spaceNameOf.get(row.spaceId) ?? ''}</Td>
                          <Td>
                            <span className="flex flex-wrap gap-1">
                              {row.reasons.map((value) => (
                                <StatusLabel key={value} tone={TONE[value]}>
                                  {at(`reasons.${value}`)}
                                </StatusLabel>
                              ))}
                            </span>
                          </Td>
                          <Td className="whitespace-nowrap">
                            <time dateTime={row.modifiedOn.toISOString()}>{d.dateTime(row.modifiedOn)}</time>
                          </Td>
                        </Tr>
                      ))}
                    </tbody>
                  </Table>
                </Card>
              )}
            </>
          )}
        </div>
      </SectionNav>
    </>
  );
}
