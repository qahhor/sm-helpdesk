import { useEffect, useState } from 'react';
import type { WaitGameLabels } from './labels';

export type RoundProps = { labels: WaitGameLabels; paused: boolean; onWin: () => void };

const memory = new Map<string, string>();

/** Запрет хранилища в рамке оставляет игру доступной до перезагрузки. */
export function readPlay(key: string, permanent = false): unknown {
  const fallback = memory.get(key);
  if (fallback) return JSON.parse(fallback);
  try {
    const raw = (permanent ? window.localStorage : window.sessionStorage).getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function writePlay(key: string, value: unknown, permanent = false) {
  const raw = JSON.stringify(value);
  try {
    (permanent ? window.localStorage : window.sessionStorage).setItem(key, raw);
    memory.delete(key);
  } catch {
    memory.set(key, raw);
  }
}

/** Сохраняем и стартовую раскладку. Награду за победу выдаёт только игровой ход. */
export function useRound<T>(name: string, initial: () => T, valid: (value: T) => boolean) {
  const key = 'hub:wait-game-v1:' + name;
  const [state, setState] = useState<T>(() => {
    const saved = readPlay(key) as T;
    if (saved) {
      try {
        if (valid(saved)) return saved;
      } catch {
        // Старая или повреждённая партия.
      }
    }
    return initial();
  });
  useEffect(() => writePlay(key, state), [key, state]);
  return [state, setState] as const;
}

export function isLevel(index: number, length: number) {
  return Number.isInteger(index) && index >= 0 && index < length;
}

export function uniqueIndices(items: number[], length: number) {
  return Array.isArray(items) && new Set(items).size === items.length && items.every((i) => isLevel(i, length));
}
