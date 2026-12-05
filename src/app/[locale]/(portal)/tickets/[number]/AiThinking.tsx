import { TezMark } from '@/ui/brand/TezMark';

// "Тез думает" (ТЗ 8.13, состояние "Думает"; UX-B-03; план M5b, решение 23): пока помощник готовит первый ответ.
// Ответ появляется без обновления страницы по сигналу потока событий (веха C0); раньше страница опрашивала сервер раз
// в 3 секунды. Без потока страницу обновляет запасной опрос раз в 5 секунд (src/ui/realtime/live.ts). Единственная
// разрешённая анимация: при системной настройке "меньше движения" её нет (motion-safe).

export function AiThinking({ labels }: { labels: { title: string; hint: string } }) {
  return (
    <div role="status" aria-live="polite" className="flex items-center gap-3 rounded-card bg-card-soft p-4" data-testid="tez-thinking">
      <TezMark size={32} className="motion-safe:animate-pulse" />
      <div className="flex flex-col">
        <span className="font-semibold">{labels.title}</span>
        <span className="text-sm text-muted-foreground">{labels.hint}</span>
      </div>
    </div>
  );
}
