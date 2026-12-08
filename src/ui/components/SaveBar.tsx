import type { ReactNode } from 'react';

// Полоса "Сохранить" раздела настроек (ТЗ 8.11, образец "Настройки": явная кнопка "Сохранить"; план U1, решение 7
// и 8; решение 0298): закреплена внизу экрана, высота из токена --spacing-action-bar. Одна полоса на вкладку
// вместо отдельной кнопки у каждой карточки. Кнопку (обычно SubmitButton с атрибутом form) передаёт страница.
// status: короткое сообщение о состоянии ("Есть несохранённые изменения", "Сохранено"), объявляется.

export function SaveBar({ status, children }: { status?: string; children: ReactNode }) {
  return (
    <div className="sticky bottom-0 z-10 flex min-h-action-bar flex-wrap items-center justify-end gap-3 rounded-card border border-border bg-card px-4 py-2 shadow-card">
      <p role="status" className="me-auto text-sm text-secondary-foreground">
        {status ?? ''}
      </p>
      {children}
    </div>
  );
}
