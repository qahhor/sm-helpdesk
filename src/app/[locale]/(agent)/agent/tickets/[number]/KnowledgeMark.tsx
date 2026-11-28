import { getFormatter, getTranslations } from 'next-intl/server';
import { Link } from '@/i18n/navigation';
import { knowledgeMarkOf, knowledgeReminderDue } from '@/modules/hdt/api/knowledge-mark';
import type { StaffContext } from '@/modules/hdu/api';
import { Card, CardContent } from '@/ui/components/card';
import { KnowledgeMarkForm } from './KnowledgeMarkForm';
import { KnowledgeReminder } from './KnowledgeReminder';

// Блок "Ответ уже был в знаниях" в правой колонке обращения сотрудника (волна W9, задача 4; решение 0184): отметка
// решением для клиентов, опубликованным до создания обращения, для второго числа правила решения ТЗ 83. Отметку видят
// все сотрудники; ставят и снимают те, кто ведёт обращения, пока обращение не закрыто. На странице клиента блока нет.
// Сразу после перевода вопроса в "Решено" без отметки страница показывает ненавязчивое напоминание под сообщением о
// смене статуса (KnowledgeMarkReminder); решение обращения оно не задерживает (выбор владельца 28.11.2026).

export async function KnowledgeMark({ staff, number, canMark }: { staff: StaffContext; number: number; canMark: boolean }) {
  const mark = await knowledgeMarkOf(staff, number);
  if (!mark && !canMark) return null;
  const t = await getTranslations('agent.ticket.knowledgeMark');
  const format = await getFormatter();
  return (
    <Card data-testid="knowledge-mark" tabIndex={-1} className="focus-visible:ring-2 focus-visible:ring-ring">
      <CardContent className="flex flex-col gap-2 pt-6 text-sm">
        <h2 className="text-xs font-medium text-secondary-foreground">{t('title')}</h2>
        {mark ? (
          <p className="flex flex-col items-start gap-1">
            <span data-knowledge-marked={mark.solutionNumber}>
              {t('marked', { number: mark.solutionNumber, name: mark.markedBy.name ?? t('someone'), time: format.dateTime(mark.markedOn, { dateStyle: 'medium', timeStyle: 'short' }) })}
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
      </CardContent>
    </Card>
  );
}

/** Напоминание под сообщением "Статус изменён": вопрос решён без отметки и без ответа помощника решением. */
export async function KnowledgeMarkReminder({ staff, number, canMark }: { staff: StaffContext; number: number; canMark: boolean }) {
  if (!canMark || !(await knowledgeReminderDue(staff, number))) return null;
  const t = await getTranslations('agent.ticket.knowledgeMark.reminder');
  return <KnowledgeReminder labels={{ text: t('text'), mark: t('mark'), dismiss: t('dismiss') }} />;
}
