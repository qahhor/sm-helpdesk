'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert } from '@/ui/components/alert';
import { Button } from '@/ui/components/button';
import { type BeforeRefreshDetail, LIVE_BEFORE_REFRESH, LIVE_DIRTY_SELECTOR, type LiveSignal, useLive } from './live';
import { checkChangedSince } from './poll-check';

// Обновление страницы по сигналу потока (веха C0, решение 18): новое сообщение, смена статуса, доставка в канал.
// Пока человек работает с полем ответа (текст, файл, выбранный канал, режим заметки), страница не перечитывается сама:
// появляется плашка "Есть новое" с кнопкой. По кнопке поле ответа сначала сохраняет черновик. Сигналы подряд сливаются
// в одно обновление. Запасной опрос (поток недоступен) сначала спрашивает короткую проверку "обращение изменилось после
// показа" и перечитывает страницу или показывает плашку только при изменении (аудит 06.12.2026, П1; решение 0280).

const DEBOUNCE_MS = 300;
/**
 * Своё действие (отправка формы) само перерисует страницу ответом с переходом. Сигнал о своём же изменении приходит
 * раньше этого ответа: перечитывание в это время перебило бы переход (проверка C0). Сигналы в течение 4 секунд после
 * отправки откладываются до конца этого окна: переход к тому времени закончен, перечитывание его не перебьёт и покажет
 * то, что изменилось уже после него (например, отметку доставки).
 */
const SUBMIT_QUIET_MS = 4_000;

export type LiveRefreshLabels = { fresh: string; refresh: string };

export function LiveRefresh({ url, since, labels }: { url: string; since: string; labels: LiveRefreshLabels }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  const submitted = useRef<{ at: number } | null>(null);
  // С какого времени запасной опрос ищет изменения: время показа страницы, после найденного изменения время проверки.
  const baseline = useRef(since);
  const checking = useRef(false);
  useEffect(() => {
    if (since > baseline.current) baseline.current = since;
  }, [since]);
  useEffect(() => {
    const onSubmit = () => {
      submitted.current = { at: Date.now() };
    };
    document.addEventListener('submit', onSubmit, true);
    return () => {
      document.removeEventListener('submit', onSubmit, true);
      window.clearTimeout(timer.current);
    };
  }, []);
  const refresh = useCallback(async () => {
    const detail: BeforeRefreshDetail = { wait: [] };
    window.dispatchEvent(new CustomEvent(LIVE_BEFORE_REFRESH, { detail }));
    await Promise.allSettled(detail.wait);
    setPending(false);
    router.refresh();
  }, [router]);
  // Сигнал об изменении: перечитать страницу или, пока идёт работа с полем ответа, показать плашку.
  const schedule = () => {
    window.clearTimeout(timer.current);
    const last = submitted.current;
    const quiet = last ? Math.max(0, last.at + SUBMIT_QUIET_MS - Date.now()) : 0;
    timer.current = window.setTimeout(() => {
      const dirty = document.querySelector(LIVE_DIRTY_SELECTOR) !== null;
      if (!dirty) router.refresh();
      else setPending(true);
    }, Math.max(DEBOUNCE_MS, quiet));
  };
  useLive(
    url,
    (signal: LiveSignal) => {
      // "Печатает" (C3) страницу не меняет: перечитывание и плашка "Есть новое" на него не нужны.
      if (signal === 'presence' || signal === 'created' || signal === 'typing') return;
      if (signal !== 'poll') return schedule();
      if (checking.current) return;
      checking.current = true;
      void checkChangedSince(url, baseline.current)
        .then((check) => {
          if (!check?.changed) return;
          baseline.current = check.at;
          schedule();
        })
        .finally(() => {
          checking.current = false;
        });
    },
    since,
  );
  if (!pending) return null;
  return (
    <div data-live-pending="">
      <Alert tone="info">
        <span className="flex flex-wrap items-center gap-3">
          {labels.fresh}
          <Button type="button" variant="secondary" size="small" onClick={() => void refresh()}>
            {labels.refresh}
          </Button>
        </span>
      </Alert>
    </div>
  );
}
