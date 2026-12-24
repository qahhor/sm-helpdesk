'use client';

import { createContext, useEffect, useState } from 'react';
import { SubmitButton } from '@/ui/components/SubmitButton';

// Версия строки черновика для "На проверку" в редакторе (веха K2, задача 7, поток Д). Панель согласования рисует
// сервер при открытии страницы, а автосохранение редактора меняет версию строки каждые несколько секунд: поле берёт
// последнюю сохранённую версию из события рабочей области. Пока правки не сохранены, поле пустое, кнопка неактивна и
// под ней сказано, что последняя правка сохраняется (проверка K1-K2, F3 и F4): на проверку не уходит текст, которого
// рецензент не увидит. Пустое поле точка входа называет своим кодом unsaved, а не "проверьте поля".

export const DRAFT_SAVED_EVENT = 'hub:solution-draft-state';
export const SaveDraftContext = createContext<(() => Promise<boolean>) | null>(null);
export type DraftStateDetail = { number: number; locale: string; versionId: string; revision: string; saved: boolean };

export function LiveSubmit({
  number,
  locale,
  versionId,
  initial,
  label,
  saving,
  secondary = false,
}: {
  number: number;
  locale: string;
  versionId: string;
  initial: string;
  label: string;
  /** "Сохраняем последнюю правку...": пока правка не сохранена. */
  saving: string;
  /** Рядом есть "Опубликовать": главная кнопка на экране одна (план HDK3, А3). */
  secondary?: boolean;
}) {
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
  const unsaved = revision === '';
  return (
    <div className="flex flex-col gap-1">
      <input type="hidden" name="revision" value={revision} />
      <SubmitButton variant={secondary ? 'secondary' : 'primary'} className="self-start" disabled={unsaved} aria-describedby={unsaved ? 'flow-submit-saving' : undefined}>
        {label}
      </SubmitButton>
      {unsaved && (
        <p id="flow-submit-saving" className="text-sm text-secondary-foreground" role="status">
          {saving}
        </p>
      )}
    </div>
  );
}
