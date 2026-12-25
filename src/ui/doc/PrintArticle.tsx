import type { ReactNode } from 'react';
import type { Locale } from '@/i18n/locales';
import { PrintButton } from './PrintButton';
import { PageTitle, SectionTitle } from '@/ui/components/typography';

/**
 * Версия статьи для печати (веха K3, задача Г3; решение 15 плана K3): общая для открытой справки и кабинета, её же
 * берёт печать K7. Заголовок, "Коротко", строка сведений (дата обновления, версия Smartup), документ и полный адрес
 * статьи внизу. Шапки, оценки, комментариев, хлебных крошек и "Ещё в разделе" нет: страница их не передаёт, а оболочку
 * зоны прячет правило globals.css по признаку data-print-article (на экране и на бумаге). Кнопка печати на бумагу не
 * попадает. Документ передаётся готовым (DocView с expandDetails): у зон разные адреса файлов и ссылок.
 */
export function PrintArticle({
  title,
  locale,
  meta,
  summary,
  summaryLabel,
  summaryId = 'print-summary',
  notices,
  address,
  addressLabel,
  printLabel,
  addressQr,
  children,
}: {
  title: string;
  /** Язык показанной копии. */
  locale: Locale;
  /** Готовые строки сведений: "Обновлено ...", "Актуально для версии Smartup ...". */
  meta: string[];
  summary: string;
  summaryLabel: string;
  summaryId?: string;
  /** Пометки запасного языка и перевода. */
  notices?: ReactNode;
  /** Полный адрес статьи (https://.../ru/kb/a/12-...): на бумаге ссылку не нажать. */
  address: string;
  addressLabel: string;
  printLabel?: string;
  addressQr?: ReactNode;
  children: ReactNode;
}) {
  return (
    <article data-print-article="" data-testid="print-article" className="flex flex-col gap-4 print:gap-3">
      {printLabel && (
        <div className="flex justify-end print:hidden">
          <PrintButton label={printLabel} />
        </div>
      )}
      <header className="flex flex-col gap-2" lang={locale}>
        <PageTitle className="wrap-anywhere">{title}</PageTitle>
        {meta.length > 0 && <p className="text-sm text-secondary-foreground">{meta.join(' · ')}</p>}
      </header>
      {summary && (
        <section aria-labelledby={summaryId} className="flex flex-col gap-1 rounded-card border border-border p-4" lang={locale}>
          <SectionTitle size="sub" id={summaryId} className="text-secondary-foreground">
            {summaryLabel}
          </SectionTitle>
          <p className="wrap-anywhere">{summary}</p>
        </section>
      )}
      {notices}
      <div lang={locale}>{children}</div>
      <footer className="flex flex-col gap-1 border-t border-border pt-3 text-sm">
        <span className="text-secondary-foreground">{addressLabel}</span>
        <span data-testid="print-address" className="wrap-anywhere">
          {address}
        </span>
        {addressQr}
      </footer>
    </article>
  );
}
