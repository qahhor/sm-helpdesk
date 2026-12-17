'use client';

import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { TezMark } from '@/ui/brand/TezMark';
import { Button } from '@/ui/components/button';
import { cn } from '@/ui/cn';
import type { WaitGameLabels } from './labels';
import { offerDueAt, type WaitState } from './offer';

// Мини-игра, пока клиент ждёт ответа в живом чате (план GAME1, решение 0460). Общая для кабинета, виджета Smartup
// (и /m/report) и чата сайта: её рисует полоса чата (ChatBar), состояние приходит с сервера (awaitingSince,
// waitGameAfter). Через порог настройки в переписке одна карточка "Сотрудник скоро ответит" с кнопками "Поиграть" и
// "Не предлагать", без всплывающих окон. Код игры грузится отдельным куском только по кнопке "Поиграть" (бюджет
// скриптов первого экрана, ТЗ 8.9). Пришёл ответ: игра на паузе с кнопками "К ответу" и "Доиграть", партия сохранена.
// Меню и магазин загружаются после нажатия, правила и доски семи игр по выбору клиента.
const Arcade = lazy(() => import('./Arcade'));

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
  const [offeredFor, setOfferedFor] = useState<string | null>(null);
  const declined = useRef(false);
  const toReply = useRef<HTMLButtonElement | null>(null);
  const root = useRef<HTMLElement | null>(null);
  const refocus = useRef(false);

  // Ответ пришёл (ожидание снялось): карточка уходит, игра встаёт на паузу. Прежнее значение хранится в состоянии,
  // поэтому смена фазы считается при отрисовке, без лишнего прохода эффекта.
  const [seenAwaiting, setSeenAwaiting] = useState(awaiting);
  if (awaiting !== seenAwaiting) {
    setSeenAwaiting(awaiting);
    if (awaiting === null && seenAwaiting !== null) {
      if (phase === 'playing') setPhase('paused');
    }
  }

  // Порог может пропасть без ответа (ушёл сотрудник, сменился режим чата).
  // Отзыв приглашения не прерывает уже начатую игру и не считается отказом.
  if (phase === 'offer' && (due === null || awaiting !== offeredFor)) setPhase('idle');

  useEffect(() => {
    if (phase !== 'idle' || due === null || awaiting === null || offeredFor === awaiting || declined.current) return;
    const timer = window.setTimeout(() => {
      if (readOff()) return;
      setOfferedFor(awaiting);
      setPhase('offer');
    }, Math.max(0, due - Date.now()));
    return () => window.clearTimeout(timer);
  }, [phase, due, awaiting, offeredFor]);

  useEffect(() => {
    // Карточку или игру закрыли кнопкой: фокус остаётся в этом месте чата, а не уходит в начало страницы.
    if (phase === 'paused') toReply.current?.focus();
    else if (refocus.current) root.current?.focus();
    refocus.current = false;
  }, [phase]);

  const play = () => {
    refocus.current = true;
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
      <div ref={(node) => void (root.current = node)} tabIndex={-1} className="flex flex-wrap items-center gap-3 rounded-card border border-primary/25 bg-linear-to-r from-selected to-card p-3 text-sm" data-wait-game-offer="">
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
              declined.current = true;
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

  const paused = phase === 'paused';
  return (
    <section ref={(node) => void (root.current = node)} tabIndex={-1} aria-label={labels.title} className="relative overflow-hidden rounded-card border border-border bg-card shadow-card outline-none" data-wait-game={phase}>
      <div inert={paused} className={cn(paused && 'opacity-10')}>
        <Suspense fallback={<p role="status" className="min-h-48 p-3 text-sm text-secondary-foreground">{labels.loading}</p>}>
          <Arcade labels={labels} paused={paused} close={close} />
        </Suspense>
      </div>
      {paused && (
        <div role="alertdialog" aria-labelledby="wait-game-reply" aria-describedby="wait-game-reply-text" className="absolute inset-0 flex flex-col items-center justify-center gap-2 overflow-auto bg-card/80 p-3 text-center">
          <TezMark size={64} pose="virazh" />
          <p id="wait-game-reply" className="text-lg font-semibold">{labels.replyTitle}</p>
          <p id="wait-game-reply-text" className="text-sm text-secondary-foreground">{labels.replyText}</p>
          <div className="flex flex-wrap justify-center gap-2">
            <Button ref={toReply} type="button" size="small" onClick={close}>{labels.toReply}</Button>
            <Button type="button" size="small" variant="secondary" onClick={play}>{labels.resume}</Button>
          </div>
        </div>
      )}
    </section>
  );
}
