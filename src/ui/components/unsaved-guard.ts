'use client';

import { useEffect } from 'react';

// Предупреждение браузера при закрытии вкладки или перезагрузке, пока есть несохранённая правка (HDK1 У7, решение
// 0513). Текст окна задаёт браузер; переходы внутри портала не перехватываются.
export function useUnsavedGuard(active: boolean): void {
  useEffect(() => {
    if (!active) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [active]);
}
