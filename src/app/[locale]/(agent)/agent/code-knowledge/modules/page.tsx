import { deskHref, deskQuery, parseDesk, type Search } from '../desk';
import { DirectorySearch } from '../DirectorySearch';
import { Link } from '@/i18n/navigation';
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
import { CodeTabs, TicketReturn } from '../CodeTabs';
import { CODE_STATUS_TONE } from '../status-tone';
import { ConfirmDialog } from '@/ui/components/ConfirmDialog';
import { Table, THead, Th, Tr, Td } from '@/ui/components/DataTable';

export const generateMetadata = localizedTitle('agent.codeKnowledge.tabs.modules');

// Карта модулей и экранов из сканирования (ТЗ FR-CODE-13, 8.12; план M8c, задача 4, решение 14): чем заметка
// отличается от справочника модулей портала. Применить к справочнику или отклонить может только администратор.

export default async function CodeModulesPage({ searchParams }: { searchParams: Promise<Search> }) {
  const staff = await requireStaffActor({ roles: [...CODE_READER_ROLES] });
  const search = await searchParams;
  const desk = parseDesk(search);
  const find = (firstParam(search.find) ?? '').trim().slice(0, 120);
  const t = await getTranslations('agent');
  const s = await getTranslations('agent.codeKnowledge');
  const c = await getTranslations('common');
  const locale = await getLocale();
  const notes = await listModuleNotes(staff, { q: find });
  const isAdmin = staff.actor.staffRole === 'admin';
  const done = firstParam(search.done);
  const error = firstParam(search.error);
  const nameOf = (name: Record<string, string>) => name[locale] ?? name.ru ?? '';
  return (
    <>
      <PageHeader
        title={s('tabs.modules')}
        breadcrumbs={[{ label: t('home.title'), href: '/agent' }, { label: s('title'), href: deskHref(desk) }, { label: s('tabs.modules') }]}
        action={desk.ticket ? <TicketReturn number={desk.ticket} /> : undefined}
        breadcrumbsLabel={t('breadcrumbs')}
      />
      <div className="flex flex-col gap-4">
        <CodeTabs current="modules" desk={desk} />
        <DirectorySearch desk={desk} view="modules" find={find} count={notes.length} />
        <p className="text-sm text-secondary-foreground">{s('modules.intro')}</p>
        {done === 'approved' && <Alert tone="success">{s('modules.done')}</Alert>}
        {done === 'rejected' && <Alert tone="success">{s('modules.doneRejected')}</Alert>}
        {error && <Alert tone="danger">{s.has(`errors.${error}`) ? s(`errors.${error}`) : s('errors.not_found')}</Alert>}
        {notes.length === 0 ? (
          <Card>
            <EmptyState title={find ? s('desk.empty') : s('modules.empty')} text={find ? s('desk.searchHint') : s('emptyText')} />
          </Card>
        ) : (
          <Card className="@container min-w-0 overflow-hidden">
            <Table className="@max-4xl:block" aria-label={s('tabs.modules')} data-testid="code-modules">
              <THead className="@max-4xl:sr-only">
                <tr>
                  {(['module', 'screens', 'directory', 'status'] as const).map((column) => (
                    <Th key={column}>
                      {s(`modules.columns.${column}`)}
                    </Th>
                  ))}
                </tr>
              </THead>
              <tbody className="@max-4xl:block">
                {notes.map((note) => (
                  <Tr className="@max-4xl:flex @max-4xl:flex-col @max-4xl:gap-2 @max-4xl:p-3" key={note.moduleCode} data-code-module={note.moduleCode}>
                    <Td className="@max-4xl:h-auto @max-4xl:p-0">
                      <Link className="break-words font-semibold text-link hover:underline" href={deskHref(desk, { module: note.moduleCode, q: '', page: 0, status: 'all', change: undefined, kind: undefined })}>{nameOf(note.name) || note.moduleCode}</Link> <span className="break-all text-secondary-foreground">{note.moduleCode}</span>
                      {note.summary && <p className="wrap-anywhere text-secondary-foreground">{note.summary}</p>}
                    </Td>
                    <Td className="@max-4xl:h-auto @max-4xl:p-0 break-words"><span className="text-secondary-foreground @4xl:sr-only">{s('modules.columns.screens')} </span>{note.screens.map((screen) => nameOf(screen.name) || screen.code).join(', ')}</Td>
                    <Td className="@max-4xl:h-auto @max-4xl:p-0">{s(`modules.directory.${note.directory}`)}</Td>
                    <Td className="@max-4xl:h-auto @max-4xl:p-0">
                      <div className="flex flex-col items-start gap-2">
                        <StatusLabel tone={CODE_STATUS_TONE[note.status]}>{s(`statuses.${note.status}`)}</StatusLabel>
                        {isAdmin && note.directory !== 'same' && (
                          // Применение меняет справочник модулей портала (HDA1, часть Е, находка У3): с подтверждением.
                          <ConfirmDialog
                            action={approveModuleAction}
                            fields={{ code: note.moduleCode, context: deskQuery(desk), find }}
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
                            fields={{ code: note.moduleCode, context: deskQuery(desk), find }}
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
