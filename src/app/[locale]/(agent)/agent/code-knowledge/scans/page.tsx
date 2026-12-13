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
import { CodeTabs } from '../CodeTabs';
import { Table, THead, Th, Tr, Td } from '@/ui/components/DataTable';

export const generateMetadata = localizedTitle('agent.codeKnowledge.tabs.scans');

// История сканирований кода (ТЗ FR-CODE-14, FR-ADM-15; план M8c, задача 4): дата, репозиторий, версия кода, числа
// новых, изменённых и исчезнувших ошибок; у отклонённого отчёта правила, по которым он отклонён. Кода нет.

const RULES = ['code_too_long', 'regex', 'bad_placeholder', 'template_too_loose'] as const;

export default async function CodeScansPage() {
  const staff = await requireStaffActor({ roles: [...CODE_READER_ROLES] });
  const t = await getTranslations('agent');
  const s = await getTranslations('agent.codeKnowledge');
  const d = await getDates();
  const scans = await listCodeScans(staff);
  return (
    <>
      <PageHeader
        title={s('tabs.scans')}
        breadcrumbs={[{ label: t('home.title'), href: '/agent' }, { label: s('title'), href: '/agent/code-knowledge' }, { label: s('tabs.scans') }]}
        breadcrumbsLabel={t('breadcrumbs')}
      />
      <div className="flex flex-col gap-4">
        <CodeTabs current="scans" />
        {scans.length === 0 ? (
          <Card>
            <EmptyState title={s('scans.empty')} text={s('emptyText')} />
          </Card>
        ) : (
          <Card className="overflow-x-auto">
            <Table aria-label={s('tabs.scans')} data-testid="code-scans">
              <THead>
                <tr>
                  {(['date', 'repository', 'commit', 'result'] as const).map((column) => (
                    <Th key={column}>
                      {s(`scans.columns.${column}`)}
                    </Th>
                  ))}
                </tr>
              </THead>
              <tbody>
                {scans.map((scan) => (
                  <Tr key={scan.scanId} data-code-scan={scan.scanKey}>
                    <td className="whitespace-nowrap px-3 py-3">{d.dateTime(scan.receivedOn)}</td>
                    <td className="break-all px-3 py-3">{scan.repository}</td>
                    <Td className="font-mono text-xs">{scan.commit}</Td>
                    <Td>
                      {scan.status === 'accepted' ? (
                        s('scans.accepted', { added: scan.added, changed: scan.changed, removed: scan.removed })
                      ) : (
                        <StatusLabel tone="gray">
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
