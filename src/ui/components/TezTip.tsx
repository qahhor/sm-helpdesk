import type { ReactNode } from "react";
import { TezMark } from "@/ui/brand/TezMark";
import { cn } from "@/ui/cn";

// Полоса подсказки Теза (ws-tip Smartup Web 11.11.2026; план U2, шаг U2-1): Тез 32 в белом круге, жирное начало фразы,
// пояснение и необязательное действие справа. Заменяет карточки с подписью "Тез · AI-ассистент" в подсказках. Тез в
// полосе неподвижен; motion="thinking" только пока Тез готовит ответ (ТЗ 8.13). На экране один Тез (UX-B-04).

export function TezTip({
  lead,
  text,
  action,
  motion,
  className,
  children,
}: {
  /** Жирное начало: "Не нашли ответ?", "Тез готовит ответ." */
  lead: string;
  text?: ReactNode;
  action?: ReactNode;
  motion?: "thinking";
  className?: string;
  /** Дополнение под текстом, например три точки ожидания. */
  children?: ReactNode;
}) {
  return (
    <div
      data-tez-tip=""
      className={cn(
        "flex flex-wrap items-center gap-3 rounded-card bg-selected p-3 text-foreground",
        className,
      )}
    >
      <span className="inline-flex size-11 shrink-0 items-center justify-center rounded-chip bg-card shadow-hairline">
        <TezMark
          size={32}
          {...(motion ? { pose: "vzmah" as const, motion } : {})}
          className="p-0"
        />
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <p>
          <b>{lead}</b>
          {text ? <> {text}</> : null}
        </p>
        {children}
      </div>
      {action && (
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {action}
        </div>
      )}
    </div>
  );
}
