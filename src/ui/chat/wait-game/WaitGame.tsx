'use client';

import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { TezMark } from '@/ui/brand/TezMark';
import { Button } from '@/ui/components/button';
import type { WaitGameLabels } from './labels';
import { offerDueAt, type WaitState } from './offer';

// Мини-игра, пока клиент ждёт ответа в живом чате (план GAME1, решение 0440). Общая для кабинета, виджета Smartup
// (и /m/report) и чата сайта: её рисует полоса чата (ChatBar), состояние приходит с сервера (awaitingSince,
// waitGameAfter). Через порог настройки в переписке одна карточка "Сотрудник скоро ответит" с кнопками "Поиграть" и
// "Не предлагать", без всплывающих окон. Код игры грузится отдельным куском только по кнопке "Поиграть" (бюджет
// скриптов первого экрана, ТЗ 8.9). Пришёл ответ: игра на паузе с кнопками "К ответу" и "Доиграть", партия сохранена.
// Игра ничего не отправляет на сервер. Тез в карточке неподвижный значок (ТЗ 8.13): героя игры из него не делаем.

const OrderSort = lazy(() => import('./OrderSort'));

/** "Не предлагать" на этом устройстве. */
const OFF_KEY = 'hub:wait-game-off';

function readOff(): boolean {
  try {
    return window.localStorage.getItem(OFF_KEY) === '1';
  } catch {
    return false;
  }
}

function writeOff(): void {
  try {
    window.localStorage.setItem(OFF_KEY, '1');
  } catch {
    // хранилище недоступно (запрет в рамке): отказ действует до закрытия страницы
  }
}

type Phase = 'idle' | 'offer' | 'playing' | 'paused';

export function WaitGame({ state, labels }: { state: WaitState; labels: WaitGameLabels }) {
  const due = offerDueAt(state);
  const awaiting = state?.awaitingSince ?? null;
  const [phase, setPhase] = useState<Phase>('idle');
  const [said, setSaid] = useState('');
  // Ожидание, для которого карточка уже была: одна карточка на ожидание. После отказа от игры в этом чате карточки
  // больше нет, после партии она приходит и в следующее ожидание.
  const offeredFor = useRef<string | null>(null);
  const played = useRef(false);
  const root = useRef<HTMLElement | null>(null);
  const refocus = useRef(false);

  // Ответ пришёл (ожидание снялось): карточка уходит, игра встаёт на паузу. Прежнее значение хранится в состоянии,
  // поэтому смена фазы считается при отрисовке, без лишнего прохода эффекта.
  const [seenAwaiting, setSeenAwaiting] = useState(awaiting);
  if (awaiting !== seenAwaiting) {
    setSeenAwaiting(awaiting);
    if (awaiting === null && seenAwaiting !== null) {
      if (phase === 'offer') setPhase('idle');
      if (phase === 'playing') setPhase('paused');
    }
  }

  useEffect(() => {
    if (phase !== 'idle' || due === null || awaiting === null || offeredFor.current === awaiting) return;
    if (offeredFor.current !== null && !played.current) return;
    const timer = window.setTimeout(() => {
      if (readOff()) return;
      offeredFor.current = awaiting;
      setPhase('offer');
    }, Math.max(0, due - Date.now()));
    return () => window.clearTimeout(timer);
  }, [phase, due, awaiting]);

  useEffect(() => {
    // Карточку или игру закрыли кнопкой: фокус остаётся в этом месте чата, а не уходит в начало страницы.
    if (phase === 'idle' && refocus.current) root.current?.focus();
    refocus.current = false;
  }, [phase]);

  const play = () => {
    played.current = true;
    setPhase('playing');
  };
  const close = () => {
    refocus.current = true;
    setPhase('idle');
  };

  if (phase === 'idle')
    return (
      <div ref={(node) => void (root.current = node)} tabIndex={-1} className="sr-only" aria-live="polite">
        {said}
      </div>
    );

  if (phase === 'offer')
    return (
      <div ref={(node) => void (root.current = node)} tabIndex={-1} className="flex flex-wrap items-center gap-3 rounded-card border border-dashed border-input bg-card p-3 text-sm" data-wait-game-offer="">
        <TezMark size={32} />
        <div className="flex min-w-0 grow basis-40 flex-col gap-0.5">
          <p className="font-semibold">{labels.offerTitle}</p>
          <p className="text-secondary-foreground">{labels.offerText}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button type="button" size="small" onClick={play}>
            {labels.play}
          </Button>
          <Button
            type="button"
            size="small"
            variant="secondary"
            onClick={() => {
              writeOff();
              setSaid(labels.declined);
              close();
            }}
          >
            {labels.decline}
          </Button>
        </div>
      </div>
    );

  return (
    <section ref={(node) => void (root.current = node)} tabIndex={-1} aria-label={labels.title} className="flex flex-col gap-2 rounded-card border border-border bg-card-soft p-3" data-wait-game={phase}>
      <div className="flex items-center justify-between gap-2">
        <p className="font-semibold">{labels.title}</p>
        <Button type="button" size="small" variant="ghost" onClick={close}>
          {labels.hide}
        </Button>
      </div>
      <Suspense fallback={<p className="text-sm text-secondary-foreground">{labels.loading}</p>}>
        <OrderSort labels={labels} reply={phase === 'paused' ? { onToReply: close, onResume: () => setPhase('playing') } : null} />
      </Suspense>
    </section>
  );
}
