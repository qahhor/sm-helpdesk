'use client';

import { useEffect, useState } from 'react';
import { useWidget } from './session';

// Чтение справки виджета по токену: общий хук главной (HelpView) и читателя статьи (HelpReader).

/** Ответ привязан к адресу: запоздалый ответ прежнего экрана не попадёт в новую подборку. */
export function useHelpResource<T>(path: string) {
  const { request } = useWidget();
  const [result, setResult] = useState<{ path: string; data: T | null }>();
  useEffect(() => {
    let current = true;
    request(path)
      .then(async (response) => (response.ok ? ((await response.json()) as T) : null))
      .catch(() => null)
      .then((data) => {
        if (current) setResult({ path, data });
      });
    return () => {
      current = false;
    };
  }, [request, path]);
  return result?.path === path ? result.data : undefined;
}
