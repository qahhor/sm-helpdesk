'use client';

import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { TezMark } from '@/ui/brand/TezMark';
import { Button } from '@/ui/components/button';
import type { WaitGameLabels } from './labels';
import type { Locale } from '@/i18n/locales';
import { newReplies, offerDueAt, type GameMessage, type WaitState } from './offer';

// Мини-игра, пока клиент ждёт ответа в живом чате (план GAME1, решение 0460). Общая для кабинета, виджета Smartup
// (и /m/report) и чата сайта: её рисует полоса чата (ChatBar), состояние приходит с сервера (awaitingSince,
// waitGameAfter). Через порог настройки над полем ответа одна карточка "Сотрудник скоро ответит" с кнопками "Поиграть" и
// "Не предлагать", без всплывающих окон. Код игры грузится отдельным куском только по кнопке "Поиграть" (бюджет
// скриптов первого экрана, ТЗ 8.9). На паузе виден ответ поддержки. Пока клиент пишет, партия остаётся на месте.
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

type Props = { state: WaitState; labels: WaitGameLabels; gameMessages: readonly GameMessage[]; locale: Locale; timeZone: string; replyFieldId: string };

export function WaitGame({ state, labels, gameMessages, locale, timeZone, replyFieldId }: Props) {
  const due = offerDueAt(state);
  const awaiting = state?.awaitingSince ?? null;
  const [phase, setPhase] = useState<Phase>('idle');
  const [said, setSaid] = useState('');
  const [offeredFor, setOfferedFor] = useState<string | null>(null);
  const declined = useRef(false);
  const followEnd = useRef(false);
  const root = useRef<HTMLElement | null>(null);
  const refocus = useRef(false);
  // Статус и лента обновляются независимо. Открываем уведомление по самой реплике,
  // чтобы запоздалое изменение статуса не открыло уже прочитанный ответ повторно.
  const [read, setRead] = useState<ReadonlySet<string>>(() => new Set());
  const { first, count } = newReplies(gameMessages, read);
  if (phase === 'playing' && count > 0) setPhase('paused');

  // Порог может пропасть без ответа (ушёл сотрудник, сменился режим чата).
  // Отзыв приглашения не прерывает уже начатую игру и не считается отказом.
  if (phase === 'offer' && (due === null || awaiting !== offeredFor)) setPhase('idle');

  useEffect(() => {
    if (phase !== 'idle' || due === null || awaiting === null || offeredFor === awaiting || declined.current) return;
    const timer = window.setTimeout(() => {
      if (readOff()) return;
      // Измеряем до роста панели. Когда клиент читает старые сообщения, оставляем его на месте.
      // После загрузки статуса конец переписки уже виден, хотя под формой ещё может быть ссылка на портал.
      const log = root.current?.closest('article, section')?.querySelector('[role="log"]');
      const end = log?.getBoundingClientRect().bottom;
      followEnd.current = document.documentElement.scrollHeight - window.innerHeight - window.scrollY <= 1
        || (end !== undefined && end >= 0 && end <= window.innerHeight);
      setOfferedFor(awaiting);
      setPhase('offer');
    }, Math.max(0, due - Date.now()));
    return () => window.clearTimeout(timer);
  }, [phase, due, awaiting, offeredFor]);

  useLayoutEffect(() => {
    // Закреплённая панель не должна закрывать последнюю реплику при появлении приглашения.
    if (phase === 'offer' && followEnd.current) window.scrollTo({ top: document.documentElement.scrollHeight });
  }, [phase]);

  useEffect(() => {
    // Карточку или игру закрыли кнопкой: фокус остаётся в этом месте чата, а не уходит в начало страницы.
    if (phase !== 'paused' && refocus.current) root.current?.focus();
    refocus.current = false;
  }, [phase]);

  const play = () => {
    setRead(new Set(gameMessages.map((m) => m.messageId)));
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
      <div ref={(node) => void (root.current = node)} tabIndex={-1} className="flex min-h-0 flex-wrap items-center gap-3 overflow-y-auto rounded-card border border-primary/25 bg-linear-to-r from-selected to-card p-3 text-sm" data-wait-game-offer="">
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
    <section ref={(node) => void (root.current = node)} tabIndex={-1} aria-label={labels.title} className="relative flex min-h-0 flex-col overflow-hidden rounded-card border border-border bg-card shadow-card outline-none" data-wait-game={phase}>
      <Suspense fallback={<p role="status" className="min-h-48 p-3 text-sm text-secondary-foreground">{labels.loading}</p>}>
        <Arcade labels={labels} close={close}
          openChat={gameMessages.some((m) => !m.mine) ? () => setPhase('paused') : undefined}
          dialog={paused ? { messages: gameMessages, first, count, locale, timeZone, replyFieldId, resume: play } : undefined} />
      </Suspense>
    </section>
  );
}
