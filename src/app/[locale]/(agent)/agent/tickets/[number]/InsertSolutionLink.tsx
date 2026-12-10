'use client';

import { Button } from '@/ui/components/button';
import { COMPOSER_INSERT } from './Composer';

// Вставка решения в поле ответа (FR-AG-05): то же событие, что у шаблонов из палитры. Текст готовит страница:
// заголовок опубликованной версии и ссылка (insert-text.ts, Р-14).
export function InsertSolutionLink({ text, label }: { text: string; label: string }) {
  return (
    <Button type="button" variant="secondary" size="small" onClick={() => window.dispatchEvent(new CustomEvent(COMPOSER_INSERT, { detail: { text, fallback: false } }))}>
      {label}
    </Button>
  );
}
