import { type ClassValue, clsx } from "clsx";
import { extendTailwindMerge } from "tailwind-merge";

// Размеры текста шкалы из слоя 3 src/ui/tokens.css (решение 0298). Без них библиотека считает text-caption цветом
// и убирает его рядом с text-muted-foreground.
const twMerge = extendTailwindMerge({
  extend: {
    theme: {
      text: [
        "page-title",
        "section-title",
        "subsection-title",
        "caption",
        "figure",
        "label",
      ],
      // План U2, шаг U2-1: разрядка подписи и заголовка, тени карточки
      tracking: ["label", "title"],
      shadow: ["card", "hairline"],
    },
  },
});

/** Собирает классы и убирает противоречащие: cn('p-2', wide && 'p-4'). */
export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}
