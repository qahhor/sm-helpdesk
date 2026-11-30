'use client';

import dynamic from 'next/dynamic';

// Сравнение версий показывается только по действию сотрудника ("Что изменилось", "Опубликовать", история версий), а
// его файл несёт DocDiff и весь DocView. Он догружается при первом показе и не входит в первый экран редактора
// (бюджет скриптов рабочего места, решение 0046; tests/e2e/budget-agent.spec.ts).
export const ComparisonView = dynamic(() => import('./ComparisonView').then((m) => m.ComparisonView), {
  ssr: false,
  loading: () => <div className="min-h-row" aria-busy="true" />,
});
