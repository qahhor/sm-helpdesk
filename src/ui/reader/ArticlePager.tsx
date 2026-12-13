import { ArrowLeft, ArrowRight } from 'lucide-react';
import { ReaderLink } from './ReaderLink';

type PagerItem = { href: string; title: string; lang?: string };

/**
 * "Назад / Далее" внизу статьи (DOC1-2, решение 0490): соседние статьи раздела в порядке раздела, как "Предыдущая и
 * следующая страница" в GitBook. Соседей даёт сервер из видимых читателю копий; нет ни одного: блока нет. Серверный
 * компонент без состояния, на телефоне ссылки встают одна под другой, на широком экране по краям.
 */
export function ArticlePager({ prev, next, labels }: { prev: PagerItem | null; next: PagerItem | null; labels: { nav: string; prev: string; next: string } }) {
  if (!prev && !next) return null;
  const link = (item: PagerItem, direction: 'prev' | 'next') => (
    <ReaderLink
      href={item.href}
      rel={direction}
      data-testid={`reader-pager-${direction}`}
      className={
        'flex min-h-control-small min-w-0 flex-1 items-center gap-3 rounded-control border border-border bg-card p-3 text-start outline-none hover:border-link focus-visible:ring-2 focus-visible:ring-ring ' +
        (direction === 'next' ? 'tablet:flex-row-reverse tablet:text-end' : '')
      }
    >
      {direction === 'prev' ? <ArrowLeft className="size-4 shrink-0 text-muted-foreground" aria-hidden /> : <ArrowRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />}
      <span className="flex min-w-0 flex-col">
        <span className="text-xs text-muted-foreground">{direction === 'prev' ? labels.prev : labels.next}</span>
        <span className="break-words font-semibold text-link" {...(item.lang ? { lang: item.lang } : {})}>{item.title}</span>
      </span>
    </ReaderLink>
  );
  return (
    <nav aria-label={labels.nav} data-testid="reader-pager" className="flex flex-col gap-3 tablet:flex-row print:hidden">
      {prev ? link(prev, 'prev') : <span className="hidden flex-1 tablet:block" />}
      {next ? link(next, 'next') : <span className="hidden flex-1 tablet:block" />}
    </nav>
  );
}
