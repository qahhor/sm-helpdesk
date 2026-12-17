'use client';

import { Info } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Button } from '@/ui/components/button';
import { revealElement } from '@/ui/reveal';

// Напоминание об отметке "ответ уже был в знаниях" после перевода вопроса в "Решено" (решение 0184, правка после
// проверки W9): под сообщением "Статус изменён" вверху страницы, а не в правой колонке, где его не было видно.
// Живая область отрисовывается пустой, текст появляется после загрузки: так программа экранного доступа его
// объявляет. "Отметить решение" ведёт к полю формы в блоке отметки, "Не было в знаниях" (или Escape) закрывает
// напоминание и ничего не пишет; фокус возвращается на сообщение о смене статуса.

export type KnowledgeReminderLabels = { text: string; mark: string; dismiss: string };

/** Поле номера решения в блоке отметки (KnowledgeMarkForm). */
export const KNOWLEDGE_FIELD = 'ticket-knowledge';

export function KnowledgeReminder({ labels }: { labels: KnowledgeReminderLabels }) {
  const region = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  // Текст появляется кадром позже пустой области: изменение, а не готовое содержимое, объявляется.
  useEffect(() => {
    const frame = requestAnimationFrame(() => setShown(true));
    return () => cancelAnimationFrame(frame);
  }, []);
  // Фокус на сообщении о статусе прокрутил страницу до появления текста: напоминание могло встать под прилипшее поле
  // ответа на телефоне (решение 0575, пункт 17). Отступ прокрутки на высоту поля задаёт src/app/globals.css.
  useEffect(() => {
    if (shown) region.current?.scrollIntoView({ block: 'nearest' });
  }, [shown]);
  const dismiss = () => {
    const notice = region.current?.closest<HTMLElement>('[data-focus-notice]');
    setDismissed(true);
    notice?.focus();
  };
  return (
    <div ref={region} role="status">
      {shown && !dismissed && (
        <div
          data-testid="knowledge-reminder"
          className="flex items-start gap-2 rounded-control border border-border bg-card-soft px-3 py-2 text-sm text-foreground"
          onKeyDown={(event) => {
            if (event.key === 'Escape') dismiss();
          }}
        >
          <Info className="mt-0.5 size-5 shrink-0 text-secondary-foreground" aria-hidden />
          <div className="flex min-w-0 flex-col items-start gap-2">
            <p>{labels.text}</p>
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="secondary"
                size="small"
                onClick={() => {
                  // Поле в разделе "Связи": если раздел свёрнут, он раскрывается (решение 0300).
                  const field = revealElement(document.getElementById(KNOWLEDGE_FIELD));
                  field?.scrollIntoView({ block: 'center' });
                  field?.focus();
                }}
              >
                {labels.mark}
              </Button>
              <Button type="button" variant="ghost" size="small" onClick={dismiss}>
                {labels.dismiss}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
