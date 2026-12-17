import { useTranslations } from 'next-intl';
import { Link } from '@/i18n/navigation';
import { cn } from '@/ui/cn';
import type { TextLinkVariant } from './TextLink';

// Номер решения в рабочем месте (HDA2, Д5; решение 0568) по образцу TicketRef: "№12. Заголовок" или "№12" одной записью
// из messages (common.solutionRef) и ссылкой на решение сотрудника. Раньше номер писали тремя способами: "#12", "№12" и
// один заголовок без номера. Номер строкой: без разделителя разрядов, как SUP-1042. Виды ссылки как у TextLink:
// inline подчёркнута всегда (WCAG 1.4.1), standalone при наведении.

export const solutionPath = (number: number): string => `/agent/solutions/${number}`;

export function SolutionRef({ number, title, variant = 'inline', className }: { number: number; title?: string | null; variant?: TextLinkVariant; className?: string }) {
  const t = useTranslations('common.solutionRef');
  return (
    <Link href={solutionPath(number)} className={cn('break-words text-link underline-offset-2', variant === 'inline' ? 'underline' : 'hover:underline', className)}>
      {title ? t('titled', { number: String(number), title }) : t('number', { number: String(number) })}
    </Link>
  );
}
