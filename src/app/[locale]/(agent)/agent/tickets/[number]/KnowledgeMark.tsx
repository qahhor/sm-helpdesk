import { getTranslations } from 'next-intl/server';
import { getDates } from '@/i18n/dates';
import { Link } from '@/i18n/navigation';
import { knowledgeMarkFor, knowledgeReminderDueFor } from '@/modules/hdt/api/knowledge-mark';
import type { TicketFacts } from '@/modules/hdt/api/ticket-facts';
import type { StaffContext } from '@/modules/hdu/api';
import { KnowledgeMarkForm } from './KnowledgeMarkForm';
import { KnowledgeReminder } from './KnowledgeReminder';
import { SideBlock } from './SideBlock';

// Блок "Ответ уже был в знаниях" в правой колонке обращения сотрудника (волна W9, задача 4; решение 0184): отметка
// решением для клиентов, опубликованным до создания обращения, для второго числа правила решения ТЗ 83. Отметку видят
// все сотрудники; ставят и снимают те, кто ведёт обращения, пока обращение не закрыто. На странице клиента блока нет.
// Сразу после перевода вопроса в "Решено" без отметки страница показывает ненавязчивое напоминание под сообщением о
// смене статуса (KnowledgeMarkReminder); решение обращения оно не задерживает (выбор владельца 28.11.2026).

// Сведения обращения приходят со страницы: блок и напоминание не перечитывают обращение (аудит удобства 06.12.2026,
// П3; решение 0319).
export async function KnowledgeMark({ staff, facts, canMark }: { staff: StaffContext; facts: TicketFacts; canMark: boolean }) {
  const { number } = facts;
  const mark = await knowledgeMarkFor(staff, facts);
  if (!mark && !canMark) return null;
  const t = await getTranslations('agent.ticket.knowledgeMark');
  const d = await getDates();
  return (
    <SideBlock title={t('title')} data-testid="knowledge-mark" tabIndex={-1} className="outline-none focus-visible:ring-2 focus-visible:ring-ring">
      {mark ? (
        <p className="flex flex-col items-start gap-1">
          <span data-knowledge-marked={mark.solutionNumber}>
            {t('marked', { number: mark.solutionNumber, name: mark.markedBy.name ?? t('someone'), time: d.dateTime(mark.markedOn) })}
          </span>
          <Link href={`/agent/solutions/${mark.solutionNumber}`} className="font-semibold text-link underline">
            {t('open')}
          </Link>
        </p>
      ) : (
        <p className="text-muted-foreground">{t('none')}</p>
      )}
      {canMark && (
        <KnowledgeMarkForm
          number={number}
          marked={mark !== null}
          labels={{
            label: t('label'),
            hint: t('hint'),
            submit: t('submit'),
            remove: t('remove'),
            errors: {
              not_found: t('errors.not_found'),
              invalid_input: t('errors.invalid_input'),
              forbidden: t('errors.forbidden'),
              transition_refused: t('errors.transition_refused'),
              other: t('errors.other'),
            },
          }}
        />
      )}
    </SideBlock>
  );
}

/** Напоминание под сообщением "Статус изменён": вопрос решён без отметки и без ответа помощника решением. */
export async function KnowledgeMarkReminder({ staff, facts, canMark }: { staff: StaffContext; facts: TicketFacts; canMark: boolean }) {
  if (!canMark || !(await knowledgeReminderDueFor(staff, facts))) return null;
  const t = await getTranslations('agent.ticket.knowledgeMark.reminder');
  return <KnowledgeReminder labels={{ text: t('text'), mark: t('mark'), dismiss: t('dismiss') }} />;
}
