import { getFormatter, getTranslations } from 'next-intl/server';
import { Link } from '@/i18n/navigation';
import { knowledgeMarkOf, knowledgeReminderDue } from '@/modules/hdt/api/knowledge-mark';
import type { StaffContext } from '@/modules/hdu/api';
import { Card, CardContent } from '@/ui/components/card';
import { KnowledgeMarkForm } from './KnowledgeMarkForm';

// Блок "Ответ уже был в знаниях" в правой колонке обращения сотрудника (волна W9, задача 4; решение 0184): отметка
// решением для клиентов, опубликованным до создания обращения, для второго числа правила решения ТЗ 83. Отметку видят
// все сотрудники; ставят и снимают те, кто ведёт обращения, пока обращение не закрыто. На странице клиента блока нет.
// Сразу после перевода вопроса в "Решено" без отметки (justResolved: страница открыта действием смены статуса) блок
// показывает ненавязчивое напоминание; решение обращения оно не задерживает (выбор владельца 28.11.2026).

export async function KnowledgeMark({ staff, number, canMark, justResolved = false }: { staff: StaffContext; number: number; canMark: boolean; justResolved?: boolean }) {
  const mark = await knowledgeMarkOf(staff, number);
  if (!mark && !canMark) return null;
  const remind = canMark && !mark && justResolved && (await knowledgeReminderDue(staff, number));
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
              reminder: remind ? { text: t('reminder.text'), mark: t('reminder.mark'), dismiss: t('reminder.dismiss') } : null,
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
