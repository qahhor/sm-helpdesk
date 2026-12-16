'use client';

import { useEffect, useState } from 'react';
import { browserDrafts, clearDraft, type Draft, saveDraft, useDraft } from '@/ui/drafts';
import { useUnsavedGuard } from './unsaved-guard';

// Черновик редактора настройки на устройстве (HDW1, находка У3; решение 0580). Пока в редакторе есть несохранённая
// правка, браузер предупреждает при закрытии вкладки (решение 0513), а сама правка лежит в хранилище браузера под
// ключом пользователя и места. Если правку не сохранили (вход устарел, вкладку закрыли), при следующем открытии
// редактор предлагает её вернуть или отбросить. Успешное сохранение черновик стирает.

/** Что лежит в хранилище: значение редактора строкой JSON и время последней правки. */
export type StoredEditorDraft = { json: string; savedOn: string };

/** Черновик из хранилища, который стоит предложить: он есть, читается и отличается от того, с чем открыт редактор. */
export function pendingDraft(stored: Draft | null, initialJson: string): StoredEditorDraft | null {
  const json = stored?.json;
  const savedOn = stored?.savedOn;
  if (typeof json !== 'string' || typeof savedOn !== 'string' || json === initialJson) return null;
  if (Number.isNaN(Date.parse(savedOn))) return null;
  try {
    JSON.parse(json);
  } catch {
    return null;
  }
  return { json, savedOn };
}

/** Правка, равная исходному значению, черновиком не хранится. */
function writeDraft(key: string, json: string, initialJson: string): void {
  if (json === initialJson) clearDraft(browserDrafts(), key);
  else saveDraft(browserDrafts(), key, { json, savedOn: new Date().toISOString() });
}

export type EditorDraft<T> = {
  /** Есть несохранённая правка: значение отличается от исходного. */
  dirty: boolean;
  /** Несохранённая правка с прошлого раза, пока сотрудник не решил, что с ней делать. */
  pending: { savedOn: Date } | null;
  /** Вернуть правку: значение для редактора. Предложение закрывается. */
  restore: () => T | null;
  /** Отбросить правку: черновик стирается. */
  discard: () => void;
  /** Перед сохранением: черновик стирается, чтобы после перехода на страницу сохранённого он не предлагался. */
  clear: () => void;
  /** Сохранение не удалось: черновик записывается снова (значение на момент нажатия "Сохранить"). */
  keep: () => void;
};

/**
 * key: ключ черновика (draftKey из src/ui/drafts.ts) или null, если черновик не нужен. value: текущее значение
 * редактора, initial: с чем редактор открыт. Значения сравниваются строкой JSON.
 */
export function useEditorDraft<T>(key: string | null, value: T, initial: T): EditorDraft<T> {
  const [initialJson] = useState(() => JSON.stringify(initial));
  const json = JSON.stringify(value);
  const dirty = json !== initialJson;
  const { hydrated, draft: stored } = useDraft(key ?? '');
  const [decided, setDecided] = useState(false);
  const offer = key && hydrated && !decided ? pendingDraft(stored, initialJson) : null;

  useUnsavedGuard(dirty);

  const offerOpen = offer !== null;
  useEffect(() => {
    // Пока предложение вернуть прошлую правку не решено, хранилище не трогается: иначе она пропала бы до выбора.
    if (!key || !hydrated || offerOpen) return;
    writeDraft(key, json, initialJson);
  }, [key, hydrated, json, initialJson, offerOpen]);

  return {
    dirty,
    pending: offer ? { savedOn: new Date(offer.savedOn) } : null,
    restore: () => {
      setDecided(true);
      return offer ? (JSON.parse(offer.json) as T) : null;
    },
    discard: () => {
      setDecided(true);
      if (key) clearDraft(browserDrafts(), key);
    },
    clear: () => {
      if (key) clearDraft(browserDrafts(), key);
    },
    keep: () => {
      if (key) writeDraft(key, json, initialJson);
    },
  };
}
