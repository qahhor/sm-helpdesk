import { localizedTitle } from '@/i18n/page-metadata';
import { SearchField } from '@/ui/components/SearchField';
import { listQuery } from '@/lib/list-search';
import { notFound } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import { getDates } from '@/i18n/dates';
import { Link } from '@/i18n/navigation';
import { isLocale, type Locale, LOCALES } from '@/i18n/locales';
import { KB_AUDIENCES, KB_LEVELS, listCursorParam, REUSABLE_NAME_MAX, STAFF_AUDIENCES } from '@/modules/hdk/api/constants';
import { visibleSections } from '@/modules/hdk/api/kb-list';
import { blocksPage } from '@/modules/hdk/api/reusable';
import { requireStaffActor } from '@/modules/hdu/api';
import { Alert } from '@/ui/components/alert';
import { Card, CardContent } from '@/ui/components/card';
import { EmptyState } from '@/ui/components/EmptyState';
import { FocusNotice } from '@/ui/components/FocusNotice';
import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';
import { PageHeader } from '@/ui/components/PageHeader';
import { SectionNav } from '@/ui/components/SectionNav';
import { kbSectionNav } from '../section-nav';
import { Select } from '@/ui/components/select';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { CursorPages } from '../_flow/CursorPages';
import { spaceName } from '../spaces/names';
import { createBlockAction } from './actions';
import { Table, THead, Th, Tr, Td } from '@/ui/components/DataTable';
import { SectionTitle } from '@/ui/components/typography';

export const generateMetadata = localizedTitle('agent.kb.reusable.title');

// Повторно используемые блоки (веха K1, задача 6; KB-27, KB-66; решение 0206): список видимых сотруднику блоков с
// языками и числом статей, где блок использован; новый блок создаёт автор (уровень 2) пространства-владельца.

const ERRORS = new Set(['forbidden', 'invalid_input', 'not_found', 'conflict']);

export default async function KbBlocksPage({ searchParams }: { searchParams: Promise<{ error?: string; after?: string }> }) {
  const find = listQuery(await searchParams);
  const staff = await requireStaffActor();
  const spaces = await visibleSections(staff);
  if (!spaces.some((space) => space.level >= KB_LEVELS.reader)) notFound();
  const t = await getTranslations('agent');
  const r = await getTranslations('agent.kb.reusable');
  const s = await getTranslations('agent.solutions');
  const page = await getLocale();
  const place: Locale = isLocale(page) ? page : 'ru';
  const d = await getDates();
  const { error, after: afterParam } = await searchParams;
  const after = listCursorParam(afterParam, 'uuid');
  const nameOf = new Map(spaces.map((space) => [space.code, spaceName(space.names, place, space.code)]));
  const { rows: blocks, next } = await blocksPage(staff, { q: find, ...(after ? { after } : {}) }, {
    spaceNames: nameOf,
    audiences: new Map(KB_AUDIENCES.map(code => [code, r(`audiences.${code}`)])),
  });
  const writable = spaces.filter((space) => space.level >= KB_LEVELS.author);

  return (
    <>
      <PageHeader title={r('title')} breadcrumbs={[{ label: t('nav.groups.knowledge') }, { label: r('kb'), href: '/agent/kb' }, { label: r('title') }]} breadcrumbsLabel={t('breadcrumbs')} />
      <SectionNav {...await kbSectionNav(staff, 'blocks')}>
        <SearchField q={find} name="find" {...(after || next ? {} : { total: blocks.length })} />
        <div className="flex flex-col gap-6">
          <p className="max-w-prose text-secondary-foreground">{r('intro')}</p>
          {error && ERRORS.has(error) && (
            <FocusNotice className="scroll-mt-header" dropParams={['error']}>
              <Alert tone="danger">{r(`errors.${error}`)}</Alert>
            </FocusNotice>
          )}
          {blocks.length === 0 ? (
            <EmptyState title={r('empty.title')} text={r('empty.text')} />
          ) : (
            <Card className="overflow-x-auto outline-none focus-visible:ring-2 focus-visible:ring-ring" tabIndex={0} role="group" aria-label={r('listLabel')}>
              <Table aria-label={r('listLabel')} data-testid="kb-blocks">
                <THead>
                  <tr>
                    {(['name', 'space', 'audience', 'languages', 'usages', 'updated'] as const).map((column) => (
                      <Th key={column}>
                        {r(`columns.${column}`)}
                      </Th>
                    ))}
                  </tr>
                </THead>
                <tbody>
                  {blocks.map((block) => (
                    <Tr key={block.blockId} data-block={block.blockId}>
                      <th scope="row" className="h-row px-3 py-2 text-start align-middle font-normal">
                        <span className="flex flex-wrap items-center gap-2">
                          <Link href={`/agent/kb/blocks/${block.blockId}`} className="break-words font-semibold text-link underline-offset-2 hover:underline">
                            {block.name}
                          </Link>
                          {block.status === 'archived' && <StatusLabel tone="orange">{r('archived')}</StatusLabel>}
                        </span>
                      </th>
                      <Td>{nameOf.get(block.spaceCode) ?? block.spaceCode}</Td>
                      <Td>{r(`audiences.${block.audience}`)}</Td>
                      <Td>
                        <span className="flex flex-wrap gap-1">
                          {LOCALES.map((locale) => (
                            <StatusLabel key={locale} tone={block.languages[locale].published ? 'green' : block.languages[locale].draft ? 'blue' : 'gray'}>
                              {locale.toUpperCase()}: {r(block.languages[locale].published ? 'language.published' : block.languages[locale].draft ? 'language.draft' : 'language.none')}
                            </StatusLabel>
                          ))}
                        </span>
                      </Td>
                      <Td className="tabular-nums">{block.usages}</Td>
                      <Td className="whitespace-nowrap">{d.dateTime(block.modifiedOn)}</Td>
                    </Tr>
                  ))}
                </tbody>
              </Table>
            </Card>
          )}
          <CursorPages path="/agent/kb/blocks" params={{ find }} after={after} next={next} />

          {writable.length > 0 && (
            <section aria-labelledby="block-create" className="flex flex-col gap-3">
              <SectionTitle id="block-create">
                {r('create.title')}
              </SectionTitle>
              <p className="max-w-prose text-sm text-secondary-foreground">{r('create.hint')}</p>
              <Card className="max-w-prose">
                <CardContent className="pt-6">
                  <form action={createBlockAction} className="flex flex-col gap-4">
                    <div className="flex flex-col gap-1">
                      <Label htmlFor="block-name">{r('fields.name')}</Label>
                      <Input id="block-name" name="name" required maxLength={REUSABLE_NAME_MAX} autoComplete="off" />
                    </div>
                    <div className="flex flex-col gap-1">
                      <Label htmlFor="block-space">{r('fields.space')}</Label>
                      <Select id="block-space" name="spaceCode" defaultValue={writable.find((space) => space.code === 'clients')?.code ?? writable[0]!.code}>
                        {writable.map((space) => (
                          <option key={space.code} value={space.code}>
                            {spaceName(space.names, place, space.code)}
                          </option>
                        ))}
                      </Select>
                    </div>
                    <div className="flex flex-col gap-1">
                      <Label htmlFor="block-audience">{r('fields.audience')}</Label>
                      <Select id="block-audience" name="audience" defaultValue="clients" aria-describedby="block-audience-hint">
                        {STAFF_AUDIENCES.map((audience) => (
                          <option key={audience} value={audience}>
                            {r(`audiences.${audience}`)}
                          </option>
                        ))}
                      </Select>
                      <span id="block-audience-hint" className="text-xs text-secondary-foreground">
                        {r('fields.audienceHint')}
                      </span>
                    </div>
                    <div className="flex flex-col gap-1">
                      <Label htmlFor="block-locale">{r('fields.locale')}</Label>
                      <Select id="block-locale" name="locale" defaultValue={place}>
                        {LOCALES.map((locale) => (
                          <option key={locale} value={locale}>
                            {s(`locales.${locale}`)}
                          </option>
                        ))}
                      </Select>
                    </div>
                    <SubmitButton className="self-start">{r('create.submit')}</SubmitButton>
                  </form>
                </CardContent>
              </Card>
            </section>
          )}
        </div>
      </SectionNav>
    </>
  );
}
