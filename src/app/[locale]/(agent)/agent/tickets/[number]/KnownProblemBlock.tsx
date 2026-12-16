import { getTranslations } from 'next-intl/server';
import { Link } from '@/i18n/navigation';
import { isProblemWriter, problemRef } from '@/modules/hdp/api';
import { activeProblemOptions, problemOfTicketFor } from '@/modules/hdp/api/problems';
import type { TicketFacts } from '@/modules/hdt/api/ticket-facts';
import type { StaffContext } from '@/modules/hdu/api';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { Input } from '@/ui/components/input';
import { createFromTicketAction, linkTicketAction, unlinkTicketAction } from '../../problems/actions';
import { PROBLEM_STATUS_TONE } from '../../problems/status-tone';
import { SideBlock } from './SideBlock';

// Блок "Известная проблема" в правой колонке обращения сотрудника (ТЗ 7.15, FR-KP-03, 04; план M5c, задачи 2 и 3).
// Видят все сотрудники. Привязать (номер KP-n или часть названия активной проблемы) и отвязать может любой, кто ведёт
// обращения; "Создать известную проблему" из обращения одним нажатием: agent_l2, care, admin.

const label = 'text-xs font-medium text-secondary-foreground';

// Сведения обращения приходят со страницы: блок не перечитывает обращение (аудит удобства 06.12.2026, П3; решение 0319).
export async function KnownProblemBlock({ staff, facts, canLink }: { staff: StaffContext; facts: TicketFacts; canLink: boolean }) {
  const { number } = facts;
  const t = await getTranslations('agent.ticket.knownProblem');
  const s = await getTranslations('agent.problems');
  const problem = await problemOfTicketFor(staff, facts);
  const canCreate = canLink && !problem && isProblemWriter(staff);
  // Активные проблемы подсказкой поля привязки (решение 27 плана M5c): только номер и название, модуль обращения первым
  // (план HDP1, Г, М5).
  const active = canLink && !problem ? await activeProblemOptions(staff, { moduleId: facts.moduleId }) : [];
  const hidden = <input type="hidden" name="ticketNumber" value={number} />;
  return (
    <SideBlock title={t('title')} data-known-problem="">
      {problem ? (
        <>
          <p>
            <Link href={`/agent/problems/${problem.number}`} className="font-semibold text-link underline-offset-2 hover:underline">
              {problemRef(problem.number)}
            </Link>{' '}
            <span className="break-words">{problem.internalTitle}</span>
          </p>
          <p className="flex flex-wrap gap-1">
            <StatusLabel tone={PROBLEM_STATUS_TONE[problem.status]}>{s(`statuses.${problem.status}`)}</StatusLabel>
            {problem.showToClients && <StatusLabel tone="teal">{s('shown')}</StatusLabel>}
          </p>
        </>
      ) : (
        <p className="text-muted-foreground">{t('none')}</p>
      )}
      {problem && canLink && (
        <form action={unlinkTicketAction}>
          {hidden}
          <SubmitButton variant="ghost" size="small">
            {t('unlink')}
          </SubmitButton>
        </form>
      )}
      {!problem && canLink && (
        <form action={linkTicketAction} className="flex flex-col gap-1">
          {hidden}
          <label htmlFor="ticket-problem" className={label}>
            {t('link')}
          </label>
          <Input id="ticket-problem" name="problem" required maxLength={200} list="ticket-problem-options" placeholder="KP-12" aria-describedby="ticket-problem-hint" />
          <datalist id="ticket-problem-options">
            {active.map((row) => (
              <option key={row.number} value={problemRef(row.number)}>
                {row.internalTitle}
              </option>
            ))}
          </datalist>
          <p id="ticket-problem-hint" className="text-xs text-muted-foreground">
            {t('linkHint')}
          </p>
          <SubmitButton variant="secondary" size="small" className="self-start">
            {t('linkSubmit')}
          </SubmitButton>
        </form>
      )}
      {canCreate && (
        <form action={createFromTicketAction}>
          {hidden}
          <SubmitButton variant="secondary" size="small">
            {t('create')}
          </SubmitButton>
        </form>
      )}
    </SideBlock>
  );
}
