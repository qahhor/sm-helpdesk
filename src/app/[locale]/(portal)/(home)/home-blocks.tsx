import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link } from '@/i18n/navigation';
import { buttonVariants } from '@/ui/components/button';
import { SectionLabel, SectionTitle } from '@/ui/components/typography';

/**
 * Блоки главной кабинета "Помощь и новости" (холст "2 · Кабинет и обращения", метка К3; план U2, шаг U2-5ж): карточки
 * с тенью-контуром, значок в плитке цвета выбора, как разделы справки (U2-5а). Справка, известные проблемы, объявления
 * и идея блоками, а не строкой мелких ссылок (план U1, решение 4).
 */
export function HomeTiles({ title, items }: { title: string; items: { href: string; title: string; text: string; icon: LucideIcon }[] }) {
  return (
    <section aria-labelledby="home-blocks" className="flex flex-col gap-3" data-testid="home-blocks">
      <SectionTitle id="home-blocks">{title}</SectionTitle>
      <ul className="grid grid-cols-1 gap-3 tablet:grid-cols-2">
        {items.map(({ href, title: name, text, icon: Icon }) => (
          <li key={href} className="flex">
            <Link
              href={href}
              className="group flex min-h-control w-full items-center gap-3 rounded-card bg-card p-3 shadow-hairline outline-none motion-safe:transition-shadow hover:shadow-primary-ring focus-visible:ring-2 focus-visible:ring-ring"
            >
              <span data-tile-icon="" aria-hidden="true" className="inline-flex size-section-icon shrink-0 items-center justify-center rounded-control bg-selected text-primary">
                <Icon className="size-5" strokeWidth={2} />
              </span>
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="font-semibold wrap-anywhere group-hover:text-link group-focus-visible:text-link">{name}</span>
                <span className="text-sm text-secondary-foreground">{text}</span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** "Идея месяца" карточкой (метка К5): подпись раздела, идея ссылкой, голоса, статус и кнопка "Предложить идею". */
export function IdeaOfMonthCard({
  title,
  href,
  cardTitle,
  votes,
  meta,
  status,
  propose,
}: {
  title: string;
  href: string;
  cardTitle: string;
  votes: string;
  meta: string;
  status: ReactNode;
  propose: { href: string; label: string };
}) {
  return (
    <section aria-labelledby="idea-of-month" data-testid="idea-of-month" className="flex flex-col gap-2 rounded-card bg-card p-4 shadow-hairline">
      <SectionLabel id="idea-of-month">{title}</SectionLabel>
      <Link href={href} className="flex flex-col gap-1 rounded-control outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring">
        <span className="break-words font-semibold text-link">{cardTitle}</span>
        <span className="text-sm text-secondary-foreground tabular-nums">
          {votes} · {meta}
        </span>
      </Link>
      <span className="self-start">{status}</span>
      <Link href={propose.href} className={buttonVariants({ variant: 'secondary', className: 'self-start' })}>
        {propose.label}
      </Link>
    </section>
  );
}
