import { randomUUID } from 'node:crypto';
import { notFound } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import { isLocale, type Locale } from '@/i18n/locales';
import { Link } from '@/i18n/navigation';
import { localizedTitle } from '@/i18n/page-metadata';
import { listQuery } from '@/lib/list-search';
import { can } from '@/modules/hdc/api';
import { listCursorParam } from '@/modules/hdk/api/constants';
import { redirectsPage } from '@/modules/hdk/api/redirects';
import { requireStaffActor } from '@/modules/hdu/api';
import { Alert } from '@/ui/components/alert';
import { Card, CardContent } from '@/ui/components/card';
import { ConfirmSubmit } from '@/ui/components/ConfirmSubmit';
import { RowTh, Table, Td, Th, THead, Tr } from '@/ui/components/DataTable';
import { EmptyState } from '@/ui/components/EmptyState';
import { FocusNotice } from '@/ui/components/FocusNotice';
import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';
import { PageHeader } from '@/ui/components/PageHeader';
import { SearchField } from '@/ui/components/SearchField';
import { SectionNav } from '@/ui/components/SectionNav';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { SectionTitle } from '@/ui/components/typography';
import { CursorPages } from '../_flow/CursorPages';
import { KeptForm } from '../_flow/KeptForm';
import { kbSectionNav } from '../section-nav';
import { addRedirectAction, deleteRedirectAction } from './actions';

export const generateMetadata = localizedTitle('agent.kb.redirects.title');

// Прежние адреса справки (план HDK3, Ж2; решение 0676): откуда, куда, сколько раз сработал и открывается ли цель без входа.
// Только администратор портала, остальным "не найдено"; права проверяют модуль и база.

export default async function KbRedirectsPage({ searchParams }: { searchParams: Promise<{ find?: string; after?: string; done?: string; error?: string }> }) {
  const staff = await requireStaffActor();
  if (!can(staff, 'settings.manage')) notFound();
  const params = await searchParams;
  const find = listQuery(params);
  const after = listCursorParam(params.after, 'uuid');
  const page = await getLocale();
  const locale: Locale = isLocale(page) ? page : 'ru';
  const t = await getTranslations('agent');
  const r = await getTranslations('agent.kb.redirects');
  const { rows, next } = await redirectsPage(staff, { q: find, locale, ...(after ? { after } : {}) });
  const errors = { invalid_input: r('errors.invalid_input'), conflict: r('errors.conflict'), not_found: r('errors.not_found'), forbidden: r('errors.forbidden') };
  return (
    <>
      <PageHeader title={r('title')} breadcrumbs={[{ label: t('nav.groups.knowledge') }, { label: t('kb.spaces.kb'), href: '/agent/kb' }, { label: r('title') }]} breadcrumbsLabel={t('breadcrumbs')} />
      <SectionNav {...await kbSectionNav(staff, 'redirects')}>
        <SearchField q={find} name="find" {...(after || next ? {} : { total: rows.length })} />
        <div className="flex flex-col gap-4" data-testid="kb-redirects">
          <p className="max-w-prose text-secondary-foreground">{r('intro')}</p>
          {(params.done === 'added' || params.done === 'deleted') && (
            <FocusNotice key={randomUUID()} className="scroll-mt-header" dropParams={['done']}><Alert tone="success">{r(`done.${params.done}`)}</Alert></FocusNotice>
          )}
          {params.error && <FocusNotice key={randomUUID()} className="scroll-mt-header" dropParams={['error']}><Alert tone="danger">{r('errors.gone')}</Alert></FocusNotice>}
          {rows.length === 0 ? (
            <Card className="p-4"><EmptyState size="compact" {...(find ? { kind: 'no-results' as const } : {})} text={r(find ? 'notFound' : 'empty')} /></Card>
          ) : (
            <Card className="overflow-x-auto focus-ring" tabIndex={0} role="group" aria-label={r('listLabel')}>
              <Table aria-label={r('listLabel')}>
                <THead>
                  <tr>
                    <Th>{r('columns.from')}</Th>
                    <Th>{r('columns.to')}</Th>
                    <Th numeric>{r('columns.hits')}</Th>
                    <Th>{r('columns.action')}</Th>
                  </tr>
                </THead>
                <tbody>
                  {rows.map((row) => (
                    <Tr key={row.redirectId} data-redirect={row.from}>
                      <RowTh className="wrap-anywhere">{row.from}</RowTh>
                      <Td>
                        <span className="flex flex-col items-start gap-1 wrap-anywhere">
                          {'path' in row.to ? row.to.path : (
                            <Link href={`/agent/solutions/${row.to.number}`} className="text-link underline-offset-2 hover:underline">
                              {r('article', { number: row.to.number, title: row.to.title || r('untitled') })}
                            </Link>
                          )}
                          {!row.opens && <StatusLabel tone="orange">{r('closed')}</StatusLabel>}
                        </span>
                      </Td>
                      <Td numeric>{row.hits}</Td>
                      <Td>
                        <form action={deleteRedirectAction}>
                          <input type="hidden" name="redirectId" value={row.redirectId} />
                          <ConfirmSubmit size="small" label={r('delete')} ariaLabel={r('deleteOf', { path: row.from })} question={r('deleteQuestion')} confirm={r('delete')} cancel={r('cancel')} />
                        </form>
                      </Td>
                    </Tr>
                  ))}
                </tbody>
              </Table>
            </Card>
          )}
          <CursorPages path="/agent/kb/redirects" params={{ find }} after={after} next={next} />
          <Card>
            <CardContent className="flex flex-col gap-3 pt-6">
              <SectionTitle id="redirect-new">{r('add')}</SectionTitle>
              <KeptForm action={addRedirectAction} errors={errors} className="flex max-w-prose flex-col gap-3" aria-labelledby="redirect-new">
                <div className="flex flex-col gap-1">
                  <Label htmlFor="redirect-from">{r('from')}</Label>
                  <Input id="redirect-from" name="from" required maxLength={500} autoComplete="off" spellCheck={false} aria-describedby="redirect-from-hint" />
                  <p id="redirect-from-hint" className="text-sm text-secondary-foreground">{r('fromHint')}</p>
                </div>
                <div className="flex flex-col gap-1">
                  <Label htmlFor="redirect-to">{r('to')}</Label>
                  <Input id="redirect-to" name="to" required maxLength={500} autoComplete="off" spellCheck={false} aria-describedby="redirect-to-hint" />
                  <p id="redirect-to-hint" className="text-sm text-secondary-foreground">{r('toHint')}</p>
                </div>
                <SubmitButton className="self-start">{r('submit')}</SubmitButton>
              </KeptForm>
            </CardContent>
          </Card>
        </div>
      </SectionNav>
    </>
  );
}
