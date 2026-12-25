import type { ReactNode } from 'react';
import { cn } from '@/ui/cn';
import { ReaderLink } from './ReaderLink';

/**
 * Цвет полосы отдельной справки: только пары фона и текста из токенов (раздел 8.11 ТЗ), контраст проверен в tokens.css.
 * В тёмной теме фон меток прозрачный: форму полосы держит рамка цвета текста (HDK1 Д6).
 */
const ACCENT: Record<string, string> = {
  brand: 'bg-primary text-primary-foreground',
  blue: 'bg-label-blue-bg text-label-blue-fg',
  green: 'bg-label-green-bg text-label-green-fg',
  orange: 'bg-label-orange-bg text-label-orange-fg',
  purple: 'bg-label-purple-bg text-label-purple-fg',
  teal: 'bg-label-teal-bg text-label-teal-fg',
};

/**
 * Полоса отдельной справки (EXT1-4d, KX-2; решение 0347) на страницах её разделов и статей: название ссылкой на главную
 * справки и строка поиска внутри неё. data-home-search скрывает строку в шапке: на экране одно поле поиска, и оно ищет
 * в этой справке, а не в общей. Логотип и Теза не рисуются: шапка справки та же (раздел 8.13 ТЗ).
 */
export function SiteBand({ name, href, accent, search }: { name: string; href: string; accent: string; search: ReactNode }) {
  return (
    <section aria-label={name} className={cn('flex flex-col gap-3 rounded-card border border-transparent dark:border-current p-4 tablet:flex-row tablet:items-center', ACCENT[accent] ?? ACCENT.brand)} data-testid="reader-site-band" data-accent={accent} data-home-search="">
      <ReaderLink href={href} className="inline-flex min-h-target items-center font-semibold underline-offset-2 outline-none wrap-anywhere hover:underline focus-visible:ring-2 focus-visible:ring-ring">
        {name}
      </ReaderLink>
      <div className="min-w-0 tablet:flex-1">{search}</div>
    </section>
  );
}

/** Класс цвета полосы для первого экрана главной справки. */
export function siteAccentClass(accent: string): string {
  return ACCENT[accent] ?? ACCENT.brand!;
}
