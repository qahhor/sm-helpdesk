import type { ReactNode } from 'react';
import { KeyHint } from './KeyHint';
import { type SaveBarLabels, SaveBarState } from './SaveBarState';

// Полоса "Сохранить" раздела настроек (ТЗ 8.11, образец "Настройки": явная кнопка "Сохранить"; план U1, решение 7
// и 8; решение 0298): закреплена внизу экрана, высота из токена --spacing-action-bar. Одна полоса на вкладку
// вместо отдельной кнопки у каждой карточки. Кнопку (обычно SubmitButton с атрибутом form) передаёт страница.
// labels (план U2, шаг U2-4а; решение 0384): полоса сама следит за формой, в которой стоит: после правки "Есть
// несохранённые изменения", "Отменить" и подсказка Alt+S. Без labels: status от страницы, как раньше.

export function SaveBar({ status, labels, children }: { status?: string; labels?: SaveBarLabels; children: ReactNode }) {
  return (
    <div
      data-save-bar=""
      className="sticky bottom-0 z-sticky flex min-h-action-bar flex-wrap items-center justify-end gap-3 rounded-card border border-border bg-card px-4 py-2 shadow-card"
    >
      {labels ? (
        <SaveBarState labels={labels} />
      ) : (
        <p role="status" className="me-auto text-sm text-secondary-foreground">
          {status ?? ''}
        </p>
      )}
      {labels && <KeyHint keys="Alt+S" label={labels.key} />}
      {children}
    </div>
  );
}
