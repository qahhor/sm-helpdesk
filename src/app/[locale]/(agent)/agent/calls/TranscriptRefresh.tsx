'use client';

import { useRouter } from 'next/navigation';
import { useEffect } from 'react';

// Расшифровка готовится (HDH1, У10): страница обновляется сама раз в 10 секунд, пока блок в состоянии "готовится".
// Готовый текст или ошибка убирают этот компонент со страницы, и опрос останавливается. Не дольше 30 минут: час звука
// распознаётся за несколько минут, дольше значит, что задача ждёт повтора фонового процесса.

const EVERY_MS = 10_000;
const LIMIT_MS = 30 * 60_000;

export function TranscriptRefresh() {
  const router = useRouter();
  useEffect(() => {
    const started = Date.now();
    const timer = window.setInterval(() => {
      if (Date.now() - started > LIMIT_MS) window.clearInterval(timer);
      else router.refresh();
    }, EVERY_MS);
    return () => window.clearInterval(timer);
  }, [router]);
  return null;
}
