import type { ReactNode } from 'react';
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

const LINK = 'inline-flex min-h-target items-center text-link underline-offset-2 hover:underline';
/** Номер телефона поддержки для ссылки tel: только цифры и плюс из видимой строки. */
const telOf = (phone: string) => `tel:${phone.replace(/[^\d+]/g, '')}`;

/**
 * Подвал открытой справки на всех страницах (план KB1, решение 10; находка P2-13 оценки 11.12.2026). Блок "Не нашли
 * ответ?" прячется, когда такой блок уже есть в теле страницы (поиск, "не найдено", главная помечают свой data-own-ask;
 * находка U-M12). Постоянная часть: телефон поддержки и smartup24.com (как подвал писем, ТЗ 8.13), политика обработки
 * данных, когда она утверждена (раздел 14.6 ТЗ, решение 0017), и релизы. Постоянная часть стоит полосой не ниже 44 px
 * на фоне карточки во всю ширину, как подвал Smartup Web 11.11.2026 (план U2, шаг U2-1).
 */
export function ReaderFooter({ locale, policy, labels, links }: { locale: Locale; policy: boolean; labels: ReaderFooterLabels; links?: readonly { label: string; url: string }[] }) {
  return (
    <footer className="mt-6 flex w-full flex-col print:hidden">
      <div
        className="mx-auto flex w-full max-w-client-text flex-wrap items-center gap-x-4 gap-y-2 px-4 pb-6 group-has-[[data-own-ask]]/reader:hidden"
        data-testid="reader-ask"
      >
        <p className="font-semibold">{labels.ask.title}</p>
        <VisitorAsk href={signInTicketPath(locale)} label={labels.ask.button} note={labels.ask.note} />
      </div>
      <div data-testid="reader-footer-bar" className="flex w-full justify-center border-t border-border bg-card min-h-target px-4 py-2">
        <nav aria-label={labels.label} data-testid="reader-footer" className="w-full max-w-client-text text-sm text-secondary-foreground">
          <FooterLinks locale={locale} policy={policy} labels={labels} {...(links ? { links } : {})} />
        </nav>
      </div>
    </footer>
  );
}

export type FooterLinksLabels = Pick<ReaderFooterLabels, 'phoneLabel' | 'phone' | 'site' | 'privacy' | 'releases'>;

/**
 * Постоянная часть подвала: телефон поддержки, smartup24.com, политика (когда утверждена) и релизы. Общая для справки и
 * кабинета клиента (план U2, шаг U2-6д; решение 0389): подвал на всех страницах клиента один. first: пункт перед
 * постоянными (в кабинете адрес поддержки, решение 23 вехи M4).
 */
export function FooterLinks({ locale, policy, labels, first, links = [] }: { locale: Locale; policy: boolean; labels: FooterLinksLabels; first?: ReactNode; links?: readonly { label: string; url: string }[] }) {
  return (
    <ul className="flex flex-wrap items-center gap-x-4">
      {first && <li>{first}</li>}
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
      {/* Ссылки сайта базы (план HDK3, Д2): адреса только https, проверены при сохранении. */}
      {links.map((link) => (
        <li key={`${link.url}${link.label}`}>
          <a href={link.url} rel="noopener" className={LINK}>
            {link.label}
          </a>
        </li>
      ))}
    </ul>
  );
}
