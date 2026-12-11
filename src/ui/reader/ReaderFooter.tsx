import type { Locale } from '@/i18n/locales';
import { signInTicketPath } from '@/ui/kb/search-client';
import { VisitorAsk } from './VisitorAsk';

export type ReaderFooterLabels = {
  ask: { title: string; button: string; note: string };
  /** Название навигации подвала для программ экранного доступа. */
  label: string;
  phoneLabel: string;
  phone: string;
  site: string;
  privacy: string;
  releases: string;
};

const LINK = 'inline-flex min-h-11 items-center text-link underline-offset-2 hover:underline';
/** Номер телефона поддержки для ссылки tel: только цифры и плюс из видимой строки. */
const telOf = (phone: string) => `tel:${phone.replace(/[^\d+]/g, '')}`;

/**
 * Подвал открытой справки на всех страницах (план KB1, решение 10; находка P2-13 оценки 11.12.2026). Блок "Не нашли
 * ответ?" прячется, когда такой блок уже есть в теле страницы (поиск, "не найдено", главная помечают свой data-own-ask;
 * находка U-M12). Постоянная часть: телефон поддержки и smartup24.com (как подвал писем, ТЗ 8.13), политика обработки
 * данных, когда она утверждена (раздел 14.6 ТЗ, решение 0017), и релизы.
 */
export function ReaderFooter({ locale, policy, labels }: { locale: Locale; policy: boolean; labels: ReaderFooterLabels }) {
  return (
    <footer className="mx-auto flex w-full max-w-client-text flex-col gap-4 border-t border-border px-4 py-6 print:hidden">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 group-has-[[data-own-ask]]/reader:hidden" data-testid="reader-ask">
        <p className="font-semibold">{labels.ask.title}</p>
        <VisitorAsk href={signInTicketPath(locale)} label={labels.ask.button} note={labels.ask.note} />
      </div>
      <nav aria-label={labels.label} data-testid="reader-footer" className="text-sm text-secondary-foreground">
        <ul className="flex flex-wrap items-center gap-x-4">
          <li>
            <span>{labels.phoneLabel} </span>
            <a href={telOf(labels.phone)} className={LINK}>
              {labels.phone}
            </a>
          </li>
          <li>
            <a href="https://smartup24.com" className={LINK}>
              {labels.site}
            </a>
          </li>
          {policy && (
            <li>
              <a href={`/${locale}/legal/privacy`} className={LINK}>
                {labels.privacy}
              </a>
            </li>
          )}
          <li>
            <a href={`/${locale}/releases`} className={LINK}>
              {labels.releases}
            </a>
          </li>
        </ul>
      </nav>
    </footer>
  );
}
