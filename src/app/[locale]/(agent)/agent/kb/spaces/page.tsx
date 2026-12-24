import { localizedTitle } from '@/i18n/page-metadata';
import { SearchField } from '@/ui/components/SearchField';
import { filterFields, listQuery } from '@/lib/list-search';
import { notFound } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import { Link } from '@/i18n/navigation';
import { isLocale, type Locale } from '@/i18n/locales';
import { KB_LEVEL_MAX, SPACE_NAME_MAX } from '@/modules/hdk/api/constants';
import { listSpaces } from '@/modules/hdk/api/spaces';
import { requireStaffActor } from '@/modules/hdu/api';
import { Alert } from '@/ui/components/alert';
import { Card, CardContent } from '@/ui/components/card';
import { FocusNotice } from '@/ui/components/FocusNotice';
import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';
import { PageHeader } from '@/ui/components/PageHeader';
import { SectionNav } from '@/ui/components/SectionNav';
import { kbSectionNav } from '../section-nav';
import { Select } from '@/ui/components/select';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { createSpaceAction } from './actions';
import { spaceName } from './names';
import { Table, THead, Th, Tr, Td } from '@/ui/components/DataTable';
import { SectionTitle } from '@/ui/components/typography';

export const generateMetadata = localizedTitle('agent.kb.spaces.title');

// Пространства базы знаний (веха K0, задача 5; ТЗ 18.5, 18.11 "/agent/kb ... настройки пространств"; решение 0193).
// Страницу видит сотрудник с уровнем "Управляющий" хотя бы в одном пространстве, остальным "не найдено"; в списке
// только пространства, где у него уровень 5. Новое пространство создаёт администратор портала со свежим входом.
// Аудитории public в форме нет: публичных статей до K2 нет (решение 0188, пункт 5).

const ERRORS = new Set(['forbidden', 'stale_session', 'invalid_input', 'not_found', 'exists', 'conflict_space']);
/** Аудитории, которые экран предлагает новому пространству. */
const NEW_AUDIENCES = ['internal', 'clients'] as const;

export default async function KbSpacesPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const find = listQuery(await searchParams);
  const staff = await requireStaffActor();
  const unfilteredSpaces = (await listSpaces(staff)).filter((space) => space.level >= KB_LEVEL_MAX);
  if (unfilteredSpaces.length === 0) notFound();
  const spaces = filterFields(unfilteredSpaces, find, row => ({ literal: [row.code], text: Object.values(row.names) }));
  const t = await getTranslations('agent');
  const k = await getTranslations('agent.kb.spaces');
  const page = await getLocale();
  const locale: Locale = isLocale(page) ? page : 'ru';
  const { error } = await searchParams;
  const isAdmin = staff.actor.staffRole === 'admin';
  const reauth = `/${locale}/staff/login?reauth=1&next=${encodeURIComponent(`/${locale}/agent/kb/spaces`)}`;

  return (
    <>
      <PageHeader title={k('title')} breadcrumbs={[{ label: t('nav.groups.knowledge') }, { label: k('kb'), href: '/agent/kb' }, { label: k('title') }]} breadcrumbsLabel={t('breadcrumbs')} />
      <SectionNav {...await kbSectionNav(staff, 'spaces')}>
        <SearchField q={find} name="find" total={spaces.length} />
        <div className="flex flex-col gap-6">
          <p className="text-secondary-foreground">{k('intro')}</p>
          {error && ERRORS.has(error) && (
            <FocusNotice className="scroll-mt-header" dropParams={['error']}>
              <Alert tone="danger">
                {k(`errors.${error}`)}{' '}
                {error === 'stale_session' && (
                  <a href={reauth} className="font-semibold underline">
                    {k('reauth')}
                  </a>
                )}
              </Alert>
            </FocusNotice>
          )}
          <Card className="overflow-x-auto">
            <Table aria-label={k('listLabel')} data-testid="kb-spaces">
              <THead>
                <tr>
                  {(['name', 'code', 'audience', 'level'] as const).map((column) => (
                    <Th key={column}>
                      {k(`columns.${column}`)}
                    </Th>
                  ))}
                </tr>
              </THead>
              <tbody>
                {spaces.map((space) => (
                  <Tr key={space.spaceId} data-space={space.code}>
                    <th scope="row" className="h-row px-3 py-2 text-start align-middle font-normal">
                      <Link href={`/agent/kb/spaces/${space.code}`} className="break-words font-semibold text-link underline-offset-2 hover:underline">
                        {spaceName(space.names, locale, space.code)}
                      </Link>
                    </th>
                    <Td className="font-mono">{space.code}</Td>
                    <Td>{k(`audiences.${space.maxAudience}`)}</Td>
                    <Td>{k(`levels.${space.level}`)}</Td>
                  </Tr>
                ))}
              </tbody>
            </Table>
          </Card>

          {isAdmin && (
            <section aria-labelledby="space-create" className="flex flex-col gap-3">
              <SectionTitle id="space-create">
                {k('create.title')}
              </SectionTitle>
              <p className="text-sm text-secondary-foreground">
                {k('create.hint')} {k('reauthNote')}
              </p>
              <Card className="max-w-prose">
                <CardContent className="pt-6">
                  <form action={createSpaceAction} className="flex flex-col gap-4">
                    <div className="flex flex-col gap-1">
                      <Label htmlFor="space-code">{k('create.code')}</Label>
                      <Input id="space-code" name="code" required pattern="[a-z][a-z0-9_]{1,39}" autoComplete="off" aria-describedby="space-code-hint" />
                      <p id="space-code-hint" className="text-sm text-secondary-foreground">
                        {k('create.codeHint')}
                      </p>
                    </div>
                    {(['ru', 'uz', 'en'] as const).map((lang) => (
                      <div key={lang} className="flex flex-col gap-1">
                        <Label htmlFor={`space-name-${lang}`}>{k('nameIn', { language: k(`languages.${lang}`) })}</Label>
                        <Input id={`space-name-${lang}`} name={`name_${lang}`} required={lang === 'ru'} maxLength={SPACE_NAME_MAX} autoComplete="off" lang={lang} />
                      </div>
                    ))}
                    <div className="flex flex-col gap-1">
                      <Label htmlFor="space-audience">{k('settings.audience')}</Label>
                      <Select id="space-audience" name="maxAudience" defaultValue="internal">
                        {NEW_AUDIENCES.map((audience) => (
                          <option key={audience} value={audience}>
                            {k(`audiences.${audience}`)}
                          </option>
                        ))}
                      </Select>
                    </div>
                    <SubmitButton className="self-start">{k('create.submit')}</SubmitButton>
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
