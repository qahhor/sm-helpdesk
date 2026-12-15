import { TezThinking } from '@/ui/kb/TezThinking';

// "Тез думает" (ТЗ 8.13, состояние "Думает"; UX-B-03; план M5b, решение 23): пока помощник готовит первый ответ.
// Ответ появляется без обновления страницы по сигналу потока событий (веха C0); раньше страница опрашивала сервер раз
// в 3 секунды. Без потока страницу обновляет запасной опрос раз в 5 секунд (src/ui/realtime/live.ts). Один вид "Тез
// думает" со справкой (HDK1 Д5): взмах крыльев и точки через токены --animate-tez-*, только motion-safe. Живая
// область своя: на странице обращения другой нет.

export function AiThinking({ labels }: { labels: { title: string; hint: string } }) {
  return (
    <div role="status" aria-live="polite" className="rounded-card bg-card-soft p-4">
      <TezThinking labels={labels} />
    </div>
  );
}
