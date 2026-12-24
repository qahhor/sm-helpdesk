import { getTranslations } from 'next-intl/server';
import { getDates } from '@/i18n/dates';
import { orgClientTasks, type StaffContext } from '@/modules/hdu/api';
import { Card } from '@/ui/components/card';
import { Table, TableFrame, Td, Th, THead, Tr } from '@/ui/components/DataTable';
import { EmptyState } from '@/ui/components/EmptyState';
import { StatusLabel } from '@/ui/components/StatusLabel';

// Вкладка "Задачи Smartup" карточки организации (план INT1, шаг INT1-3, решение 0434): задачи клиента из таск-менеджера
// Smartup живым запросом при открытии вкладки. Открытые первыми, закрытые за 180 дней, конфиденциальных нет. Сбой
// Smartup показывает строку "не ответил", остальная карточка работает. Видят все сотрудники-люди, менять нечего.

export async function OrgSmartupTasks({ staff, orgId }: { staff: StaffContext; orgId: string }) {
  const t = await getTranslations('agent.orgs.smartupTasks');
  const d = await getDates();
  const day = (value: string) => d.date(new Date(`${value}T00:00:00Z`), 'UTC');
  const result = await orgClientTasks(staff, orgId);

  if (result.state !== 'ok')
    return (
      <Card data-testid="org-smartup-tasks" data-state={result.state}>
        <EmptyState title={t('title')} text={result.state === 'rate_limited' ? t('states.rate_limited', { minutes: Math.max(1, Math.ceil(result.retryAfterSec / 60)) }) : t(`states.${result.state}`)} />
      </Card>
    );

  return (
    <div className="@container flex min-w-0 flex-col gap-3" data-testid="org-smartup-tasks" data-state="ok">
      <p className="flex flex-wrap items-center gap-3 rounded-card border border-border bg-card p-3 text-sm" data-testid="org-smartup-counts">
        <span>{t('open', { count: result.open })}</span>
        <span className={result.overdue > 0 ? 'font-semibold text-danger-foreground' : undefined}>{t('overdue', { count: result.overdue })}</span>
      </p>
      {result.tasks.length === 0 ? (
        <Card>
          <EmptyState title={t('emptyTitle')} text={t('emptyText')} />
        </Card>
      ) : (
        <TableFrame label={t('caption')}>
          <Table className="@max-2xl:block">
            <caption className="sr-only">{t('caption')}</caption>
            <THead className="@max-2xl:sr-only">
              <tr>
                <Th>{t('columns.number')}</Th>
                <Th>{t('columns.title')}</Th>
                <Th>{t('columns.status')}</Th>
                <Th>{t('columns.priority')}</Th>
                <Th>{t('columns.deadline')}</Th>
              </tr>
            </THead>
            <tbody className="@max-2xl:block">
              {result.tasks.map((task) => (
                <Tr key={task.taskId} className="@max-2xl:flex @max-2xl:flex-wrap @max-2xl:items-center @max-2xl:gap-x-3 @max-2xl:gap-y-1.5 @max-2xl:p-3 @max-2xl:[&>td]:h-auto @max-2xl:[&>td]:p-0">
                  <Td className="font-semibold wrap-anywhere tabular-nums">{task.taskNo ?? task.taskId}</Td>
                  <Td className="min-w-0 font-medium wrap-anywhere @max-2xl:w-full">{task.title}</Td>
                  <Td>
                    <span className="inline-flex flex-wrap items-center gap-2">
                      <StatusLabel className="whitespace-normal wrap-anywhere" tone={task.isClosed ? 'gray' : 'blue'}>{task.statusName ?? t(task.isClosed ? 'closed' : 'openOne')}</StatusLabel>
                      {task.isOverdue && !task.isClosed && <StatusLabel tone="danger">{t('overdueOne')}</StatusLabel>}
                    </span>
                  </Td>
                  <Td className="wrap-anywhere"><span className="me-1 @2xl:sr-only">{t('columns.priority')}</span>{task.priorityName}</Td>
                  <Td className="text-xs tabular-nums"><span className="me-1 @2xl:sr-only">{t('columns.deadline')}</span>{task.deadlineOn ? day(task.deadlineOn) : t('noDeadline')}</Td>
                </Tr>
              ))}
            </tbody>
          </Table>
        </TableFrame>
      )}
      {result.capped && <p className="text-sm text-secondary-foreground">{t('capped')}</p>}
    </div>
  );
}
