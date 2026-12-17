'use client';

import { useState } from 'react';
import { type TezLast, type TezLiveLabels, tezAnnouncement } from './tez-announce';

/**
 * Постоянная невидимая живая область страницы обращения и виджета (HDA2, У3; WCAG 4.1.3). Ответ Теза приходит без
 * перехода (поток событий или опрос), и сообщение появляется вне живой области: программа экранного доступа о нём не
 * сообщала. Область стоит на странице всегда, при открытии пустая; новое последнее сообщение Теза даёт короткий
 * текст "Тез ответил" или "Тез передал обращение сотруднику". Само сообщение клиент читает в переписке.
 */
export function TezAnnouncer({ last, labels }: { last: TezLast; labels: TezLiveLabels }) {
  const [seen, setSeen] = useState(last?.id ?? null);
  const [text, setText] = useState('');
  // Смена последнего сообщения учитывается во время отрисовки, без эффекта (образец React "состояние из свойств").
  const next = tezAnnouncement(seen, last, labels);
  if (next !== null) {
    setSeen(last?.id ?? null);
    setText(next);
  }
  return (
    <p role="status" aria-live="polite" className="sr-only" data-testid="tez-live">
      {text}
    </p>
  );
}
