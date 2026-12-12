import { ChevronRight, FileText } from "lucide-react";
import { ReaderLink } from "./ReaderLink";

export type ReaderArticleItem = {
  href: string;
  title: string;
  summary: string;
  /** Язык показанной копии, если он не язык страницы. */ lang?: string;
  note?: string;
};

/**
 * Список статей раздела и блок "Ещё в разделе": заголовок ссылкой и "коротко" под ним. Строка целиком не ниже 44 px,
 * длинный заголовок и длинное слово переносятся. Вид строки списка Smartup Web 11.11.2026 (план U2, шаг U2-1): значок
 * 32 px в плитке, две строки, стрелка справа, подсветка строки под указателем внутри карточки с полями.
 */
export function ArticleList({
  items,
  testId = "reader-articles",
}: {
  items: ReaderArticleItem[];
  testId?: string;
}) {
  return (
    <ul
      className="flex flex-col rounded-card bg-card p-2 shadow-hairline"
      data-testid={testId}
    >
      {items.map((item) => (
        <li key={item.href} className="min-w-0">
          <ReaderLink
            href={item.href}
            className="flex min-h-11 items-center gap-3 rounded-control p-2 outline-none hover:bg-card-soft focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          >
            <span
              data-row-icon=""
              aria-hidden
              className="inline-flex size-row-icon shrink-0 items-center justify-center rounded-control bg-card-soft text-primary"
            >
              <FileText className="size-4" />
            </span>
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span
                className="font-semibold text-link wrap-anywhere"
                lang={item.lang}
              >
                {item.title}
              </span>
              {item.summary && (
                <span
                  className="text-sm text-muted-foreground wrap-anywhere"
                  lang={item.lang}
                >
                  {item.summary}
                </span>
              )}
              {item.note && (
                <span className="text-xs text-muted-foreground">
                  {item.note}
                </span>
              )}
            </span>
            <ChevronRight
              aria-hidden
              className="size-4 shrink-0 text-muted-foreground rtl:rotate-180"
            />
          </ReaderLink>
        </li>
      ))}
    </ul>
  );
}
