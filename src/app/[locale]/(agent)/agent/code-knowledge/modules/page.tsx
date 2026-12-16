import { localizedTitle } from '@/i18n/page-metadata';
import { getLocale, getTranslations } from 'next-intl/server';
import { firstParam } from '@/lib/search-params';
import { listModuleNotes } from '@/modules/hda/api/code-knowledge';
import { CODE_READER_ROLES } from '@/modules/hda/api/constants';
import { requireStaffActor } from '@/modules/hdu/api';
import { Alert } from '@/ui/components/alert';

import { Card } from '@/ui/components/card';
import { EmptyState } from '@/ui/components/EmptyState';
import { PageHeader } from '@/ui/components/PageHeader';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { approveModuleAction, rejectModuleAction } from '../actions';
import { CodeTabs } from '../CodeTabs';
import { CODE_STATUS_TONE } from '../status-tone';
import { ConfirmDialog } from '@/ui/components/ConfirmDialog';
import { Table, THead, Th, Tr, Td } from '@/ui/components/DataTable';

export const generateMetadata = localizedTitle('agent.codeKnowledge.tabs.modules');

// Карта модулей и экранов из сканирования (ТЗ FR-CODE-13, 8.12; план M8c, задача 4, решение 14): чем заметка
// отличается от справочника модулей портала. Применить к справочнику или отклонить может только администратор.

export default async function CodeModulesPage({ searchParams }: { searchParams: Promise<{ done?: string; error?: string }> }) {
  const staff = await requireStaffActor({ roles: [...CODE_READER_ROLES] });
  const t = await getTranslations('agent');
  const s = await getTranslations('agent.codeKnowledge');
  const c = await getTranslations('common');
  const locale = await getLocale();
  const search = await searchParams;
  const notes = await listModuleNotes(staff);
  const isAdmin = staff.actor.staffRole === 'admin';
  const done = firstParam(search.done);
  const error = firstParam(search.error);
  const nameOf = (name: Record<string, string>) => name[locale] ?? name.ru ?? '';
  return (
    <>
      <PageHeader
        title={s('tabs.modules')}
        breadcrumbs={[{ label: t('home.title'), href: '/agent' }, { label: s('title'), href: '/agent/code-knowledge' }, { label: s('tabs.modules') }]}
        breadcrumbsLabel={t('breadcrumbs')}
      />
      <div className="flex flex-col gap-4">
        <CodeTabs current="modules" />
        <p className="text-secondary-foreground">{s('modules.intro')}</p>
        {done === 'approved' && <Alert tone="success">{s('modules.done')}</Alert>}
        {done === 'rejected' && <Alert tone="success">{s('modules.doneRejected')}</Alert>}
        {error && <Alert tone="danger">{s.has(`errors.${error}`) ? s(`errors.${error}`) : s('errors.not_found')}</Alert>}
        {notes.length === 0 ? (
          <Card>
            <EmptyState title={s('modules.empty')} text={s('emptyText')} />
          </Card>
        ) : (
          <Card className="overflow-x-auto">
            <Table aria-label={s('tabs.modules')} data-testid="code-modules">
              <THead>
                <tr>
                  {(['module', 'screens', 'directory', 'status'] as const).map((column) => (
                    <Th key={column}>
                      {s(`modules.columns.${column}`)}
                    </Th>
                  ))}
                </tr>
              </THead>
              <tbody>
                {notes.map((note) => (
                  <Tr key={note.moduleCode} data-code-module={note.moduleCode}>
                    <Td>
                      <span className="font-semibold">{nameOf(note.name)}</span> <span className="break-all text-secondary-foreground">{note.moduleCode}</span>
                      {note.summary && <p className="break-words text-secondary-foreground">{note.summary}</p>}
                    </Td>
                    <td className="break-words px-3 py-3">{note.screens.map((screen) => nameOf(screen.name) || screen.code).join(', ')}</td>
                    <Td>{s(`modules.directory.${note.directory}`)}</Td>
                    <Td>
                      <div className="flex flex-col items-start gap-2">
                        <StatusLabel tone={CODE_STATUS_TONE[note.status]}>{s(`statuses.${note.status}`)}</StatusLabel>
                        {isAdmin && note.directory !== 'same' && (
                          // Применение меняет справочник модулей портала (HDA1, часть Е, находка У3): с подтверждением.
                          <ConfirmDialog
                            action={approveModuleAction}
                            fields={{ code: note.moduleCode }}
                            tone="primary"
                            triggerVariant="primary"
                            size="small"
                            testId={`module-approve-${note.moduleCode}`}
                            labels={{ open: s('modules.approve'), title: s('modules.approveTitle', { code: note.moduleCode }), text: s('modules.approveText'), confirm: s('modules.approve'), cancel: s('card.cancel'), close: c('close') }}
                          />
                        )}
                        {isAdmin && note.status === 'draft' && (
                          <ConfirmDialog
                            action={rejectModuleAction}
                            fields={{ code: note.moduleCode }}
                            tone="danger"
                            triggerVariant="secondary"
                            size="small"
                            testId={`module-reject-${note.moduleCode}`}
                            labels={{ open: s('modules.reject'), title: s('modules.rejectTitle', { code: note.moduleCode }), text: s('modules.rejectText'), confirm: s('modules.reject'), cancel: s('card.cancel'), close: c('close') }}
                          />
                        )}
                      </div>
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
