'use client';

import type { TransitionStartFunction } from 'react';
import { Link } from '@/i18n/navigation';
import { AnnouncementBanner } from '@/ui/components/AnnouncementBanner';
import { Button } from '@/ui/components/button';
import { KnownProblemBanner } from '@/ui/components/KnownProblemBanner';
import { reportAffectedAction, type SuggestResult } from './actions';
import type { FormAnnouncement, NewTicketLabels } from './NewTicketForm';

// Баннеры над формой нового обращения: известная проблема (план M5c, решение 13) и объявления выбранного модуля
// (решение 24 плана M5c). Появляются только после ответа подсказки или выбора модуля, поэтому форма грузит их отдельным
// чанком (React.lazy): скрипты первого экрана страницы держатся с запасом в бюджете 170 КБ (ТЗ 8.9; решение 0390, раздел Д).

export function ModuleAnnouncements({ items }: { items: FormAnnouncement[] }) {
  return items.map((a) => <AnnouncementBanner key={a.id} kind={a.kind} kindLabel={a.kindLabel} title={a.title} body={a.body} />);
}

export function KnownProblem({
  problem,
  labels,
  reporting,
  pending,
  startReport,
}: {
  problem: NonNullable<SuggestResult['knownProblem']>;
  labels: NewTicketLabels['problem'];
  reporting: boolean;
  /** Обращение уже отправляется: кнопка недоступна. */
  pending: boolean;
  startReport: TransitionStartFunction;
}) {
  return (
    <KnownProblemBanner
      testId="known-problem-banner"
      heading={labels.heading}
      title={problem.publicTitle}
      status={labels.status.replace('{status}', labels.statuses[problem.status] ?? '')}
      body={problem.publicBody}
      workaround={
        problem.workaround
          ? {
              label: labels.workaround,
              link: (
                <Link href={`/help/a/${problem.workaround.number}-${problem.workaround.slug}`} className="text-link underline underline-offset-2">
                  {problem.workaround.title}
                </Link>
              ),
            }
          : null
      }
    >
      {/* Кнопка не отправляет форму: Enter в поле и кнопка формы по умолчанию создают обращение клиента, а не
          "затронуло". По нажатию действие получает поля формы: описание и видимость из полей уходят в обращение
          (решение 0181, пункт 1). */}
      <input type="hidden" name="problemNumber" value={problem.number} />
      <Button
        type="button"
        disabled={reporting || pending}
        aria-busy={reporting || undefined}
        onClick={(event) => {
          const form = event.currentTarget.form;
          if (!form) return;
          const data = new FormData(form);
          startReport(() => reportAffectedAction(data));
        }}
        className="tablet:self-start"
      >
        {labels.affected}
      </Button>
      <p className="text-sm">{labels.affectedHint}</p>
    </KnownProblemBanner>
  );
}
