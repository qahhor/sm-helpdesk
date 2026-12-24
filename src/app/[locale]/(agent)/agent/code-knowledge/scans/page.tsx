import { deskHref, parseDesk, type Search } from '../desk';
import { DirectorySearch } from '../DirectorySearch';
import { firstParam } from '@/lib/search-params';
import { localizedTitle } from '@/i18n/page-metadata';
import { getTranslations } from 'next-intl/server';
import { getDates } from '@/i18n/dates';
import { listCodeScans } from '@/modules/hda/api/code-knowledge';
import { CODE_READER_ROLES } from '@/modules/hda/api/constants';
import { requireStaffActor } from '@/modules/hdu/api';
import { Card } from '@/ui/components/card';
import { EmptyState } from '@/ui/components/EmptyState';
import { PageHeader } from '@/ui/components/PageHeader';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { CodeTabs, TicketReturn } from '../CodeTabs';
import { Table, THead, Th, Tr, Td } from '@/ui/components/DataTable';

export const generateMetadata = localizedTitle('agent.codeKnowledge.tabs.scans');

// История сканирований кода (ТЗ FR-CODE-14, FR-ADM-15; план M8c, задача 4): дата, репозиторий, версия кода, числа
// новых, изменённых и исчезнувших ошибок; у отклонённого отчёта правила, по которым он отклонён. Кода нет.

const RULES = ['code_too_long', 'regex', 'bad_placeholder', 'template_too_loose'] as const;

export default async function CodeScansPage({ searchParams }: { searchParams: Promise<Search> }) {
  const staff = await requireStaffActor({ roles: [...CODE_READER_ROLES] });
  const search = await searchParams;
  const desk = parseDesk(search);
  const find = (firstParam(search.find) ?? '').trim().slice(0, 120);
  const terms = find.toLowerCase().split(/\s+/u);
  const t = await getTranslations('agent');
  const s = await getTranslations('agent.codeKnowledge');
  const d = await getDates();
  const all = await listCodeScans(staff);
  const scans = all.filter(scan => {
    const text = [scan.repository, scan.commit, scan.scanKey].join(' ').toLowerCase();
    return terms.every(word => text.includes(word));
  });
  return (
    <>
      <PageHeader
        title={s('tabs.scans')}
        breadcrumbs={[{ label: t('home.title'), href: '/agent' }, { label: s('title'), href: deskHref(desk) }, { label: s('tabs.scans') }]}
        action={desk.ticket ? <TicketReturn number={desk.ticket} /> : undefined}
        breadcrumbsLabel={t('breadcrumbs')}
      />
      <div className="flex flex-col gap-4">
        <CodeTabs current="scans" desk={desk} />
        {all.length > 0 && <DirectorySearch desk={desk} view="scans" find={find} count={scans.length} />}
        {all.length > 0 && <p className="text-sm text-secondary-foreground">{s('desk.latest')}</p>}
        {scans.length === 0 ? (
          <Card>
            <EmptyState title={find ? s('desk.empty') : s('scans.empty')} text={find ? s('desk.searchHint') : s('emptyText')} />
          </Card>
        ) : (
          <Card className="@container min-w-0 overflow-hidden">
            <Table className="@max-4xl:block" aria-label={s('tabs.scans')} data-testid="code-scans">
              <THead className="@max-4xl:sr-only">
                <tr>
                  {(['date', 'repository', 'commit', 'result'] as const).map((column) => (
                    <Th key={column}>
                      {s(`scans.columns.${column}`)}
                    </Th>
                  ))}
                </tr>
              </THead>
              <tbody className="@max-4xl:block">
                {scans.map((scan) => (
                  <Tr className="@max-4xl:flex @max-4xl:flex-col @max-4xl:gap-2 @max-4xl:p-3" key={scan.scanId} data-code-scan={scan.scanKey}>
                    <Td className="@max-4xl:h-auto @max-4xl:p-0 break-words"><span className="block break-all font-medium">{scan.scanKey}</span><span className="text-secondary-foreground">{d.dateTime(scan.receivedOn)}</span></Td>
                    <Td className="@max-4xl:h-auto @max-4xl:p-0 break-all"><span className="@4xl:sr-only">{s('scans.columns.repository')} </span>{scan.repository}</Td>
                    <Td className="@max-4xl:h-auto @max-4xl:p-0 break-all font-mono text-xs"><span className="font-sans @4xl:sr-only">{s('scans.columns.commit')} </span>{scan.commit}</Td>
                    <Td className="@max-4xl:h-auto @max-4xl:p-0">
                      {scan.status === 'accepted' ? (
                        <StatusLabel tone="green" className="whitespace-normal">{s('scans.accepted', { added: scan.added, changed: scan.changed, removed: scan.removed })}</StatusLabel>
                      ) : (
                        <StatusLabel tone="orange" className="whitespace-normal">
                          {s('scans.rejected', {
                            rules: [...new Set(scan.reasons.map((r) => r.rule))]
                              .filter((rule): rule is (typeof RULES)[number] => (RULES as readonly string[]).includes(rule))
                              .map((rule) => s(`scans.rules.${rule}`))
                              .join(', '),
                          })}
                        </StatusLabel>
                      )}
                    </Td>
                  </Tr>
                ))}
              </tbody>
            </Table>
          </Card>
        )}
      </div>
    </>
  );
}
