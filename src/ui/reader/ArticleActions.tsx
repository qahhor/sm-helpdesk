import { Printer } from 'lucide-react';
import { buttonVariants } from '@/ui/components/button';
import { cn } from '@/ui/cn';
import { ReaderLink } from './ReaderLink';

/**
 * Действия под открытой статьёй (план KB1, решение 10; находка P2-12 оценки 11.12.2026): только "Версия для печати".
 * Ссылки "Markdown" и "Скачать через кабинет" посетителю непонятны или ведут на вход, поэтому на открытой странице их
 * нет. Копия статьи в Markdown для программ и AI-поиска остаётся по <link rel="alternate" type="text/markdown">: React
 * поднимает элемент в <head> (как ленту RSS в kb/layout.tsx), метаданные страницы он не трогает.
 * Вид по холсту (план U2, шаг U2-5в; метка С7): тихая кнопка со значком принтера.
 */
export function ArticleActions({ printHref, printLabel, markdownHref }: { printHref: string; printLabel: string; markdownHref: string }) {
  return (
    <>
      <link rel="alternate" type="text/markdown" href={markdownHref} />
      <p>
        <ReaderLink href={printHref} className={cn(buttonVariants({ variant: 'ghost', size: 'small' }), 'text-link')}>
          <Printer className="size-4" aria-hidden />
          {printLabel}
        </ReaderLink>
      </p>
    </>
  );
}
