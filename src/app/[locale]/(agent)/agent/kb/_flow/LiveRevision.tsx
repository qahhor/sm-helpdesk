'use client';

import { useEffect, useState } from 'react';

// Версия строки черновика для "На проверку" в редакторе (веха K2, задача 7, поток Д). Панель согласования рисует
// сервер при открытии страницы, а автосохранение редактора меняет версию строки каждые несколько секунд: поле берёт
// последнюю сохранённую версию из события рабочей области. Пока правки не сохранены, поле пустое: точка входа отвечает
// "проверьте поля", а не отправляет на проверку текст, которого рецензент не увидит.

export const DRAFT_SAVED_EVENT = 'hub:solution-draft-state';
export type DraftStateDetail = { number: number; locale: string; versionId: string; revision: string; saved: boolean };

export function LiveRevision({ number, locale, versionId, initial }: { number: number; locale: string; versionId: string; initial: string }) {
  const [revision, setRevision] = useState(initial);
  useEffect(() => {
    const listener = (event: Event) => {
      const detail = (event as CustomEvent<DraftStateDetail>).detail;
      if (detail.number !== number || detail.locale !== locale || detail.versionId !== versionId) return;
      setRevision(detail.saved ? detail.revision : '');
    };
    window.addEventListener(DRAFT_SAVED_EVENT, listener);
    return () => window.removeEventListener(DRAFT_SAVED_EVENT, listener);
  }, [number, locale, versionId]);
  return <input type="hidden" name="revision" value={revision} />;
}
