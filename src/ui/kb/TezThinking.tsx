import { TezMark } from '@/ui/brand/TezMark';

/**
 * "Тез думает" в справке (ТЗ 8.13, состояние "Думает": взмахи и три точки, единственный разрешённый цикл; UX-B-03; план
 * KB1, решение 2), по образцу ожидания в обращении (tickets/[number]/AiThinking.tsx). Тез 32 в позе "взмах" в круге на
 * подложке выбора, как в полосе Теза (план U2, шаг U2-5г; холст, метка П2). Движение только с вариантом motion-safe:
 * при настройке "меньше движения" Тез и точки неподвижны. Своей живой области нет: состояние объявляет одна живая
 * область страницы поиска (находка U-I1).
 */
export function TezThinking({ labels }: { labels: { title: string; hint: string } }) {
  return (
    <div className="flex items-center gap-3" data-testid="tez-thinking">
      <span data-tez-circle="" className="inline-flex size-13 shrink-0 items-center justify-center overflow-hidden rounded-chip bg-selected">
        <TezMark size={32} pose="vzmah" motion="thinking" className="p-0" />
      </span>
      <div className="flex min-w-0 flex-col">
        <span className="inline-flex items-center gap-2 font-semibold">
          {labels.title}
          <span className="inline-flex items-center gap-1" aria-hidden>
            <span data-dot="" className="size-1.5 rounded-chip bg-muted-foreground motion-safe:animate-tez-dot" />
            <span data-dot="" className="size-1.5 rounded-chip bg-muted-foreground motion-safe:animate-tez-dot-2" />
            <span data-dot="" className="size-1.5 rounded-chip bg-muted-foreground motion-safe:animate-tez-dot-3" />
          </span>
        </span>
        <span className="text-sm text-muted-foreground">{labels.hint}</span>
      </div>
    </div>
  );
}
