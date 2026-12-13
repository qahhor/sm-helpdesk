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
// Две игры на выбор: "Сборка заказа" и шахматы (решение 0461), каждая своим куском.
// Игра ничего не отправляет на сервер. Тез в карточке неподвижный значок (ТЗ 8.13): героя игры из него не делаем.

const OrderSort = lazy(() => import('./OrderSort'));
// Шахматы (решение 0461): свой кусок, грузится только при выборе вкладки "Шахматы".
const Chess = lazy(() => import('./ChessGame'));

type Pick = 'sort' | 'chess';
/** Выбранная игра на время вкладки. */
const PICK_KEY = 'hub:wait-game-pick';

function readPick(): Pick {
  try {
    return window.sessionStorage.getItem(PICK_KEY) === 'chess' ? 'chess' : 'sort';
  } catch {
    return 'sort';
  }
}

function writePick(pick: Pick): void {
  try {
    window.sessionStorage.setItem(PICK_KEY, pick);
  } catch {
    // выбор живёт до закрытия панели
  }
}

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
  const [pick, setPick] = useState<Pick | null>(null);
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
    if (pick === null) setPick(readPick());
    setPhase('playing');
  };
  const choose = (next: Pick) => {
    setPick(next);
    writePick(next);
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

  const current = pick ?? 'sort';
  const reply = phase === 'paused' ? { onToReply: close, onResume: () => setPhase('playing') } : null;
  return (
    <section ref={(node) => void (root.current = node)} tabIndex={-1} aria-label={labels.title} className="flex flex-col gap-2 rounded-card border border-border bg-card-soft p-3" data-wait-game={phase}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div role="group" aria-label={labels.gamePick} className="inline-flex gap-0.5 rounded-control border border-border bg-card p-0.5">
          {(['sort', 'chess'] as const).map((game) => (
            <button
              key={game}
              type="button"
              aria-pressed={current === game}
              data-wait-game-pick={game}
              onClick={() => choose(game)}
              className={cn(
                'min-h-control-small rounded-control px-3 text-sm font-semibold',
                current === game ? 'bg-selected text-selected-foreground' : 'text-secondary-foreground hover:bg-card-soft',
              )}
            >
              {game === 'sort' ? labels.gameSort : labels.gameChess}
            </button>
          ))}
        </div>
        <Button type="button" size="small" variant="ghost" onClick={close}>
          {labels.hide}
        </Button>
      </div>
      <Suspense fallback={<p className="text-sm text-secondary-foreground">{labels.loading}</p>}>
        {current === 'chess' ? <Chess labels={labels} reply={reply} /> : <OrderSort labels={labels} reply={reply} />}
      </Suspense>
    </section>
  );
}
