'use client';

import { LogIn, UserRound } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useLocale, usePathname } from '@/i18n/navigation';
import { cn } from '@/ui/cn';
import { signInPathOf } from './paths';
import { useSiteAddress, useSitePath } from './SiteAddress';

// Шапка открытой справки (решение 14 плана K3): страница собрана без сессии и одинакова для всех, поэтому в разметке
// сервера всегда "Войти в кабинет". Имя и ссылку "В кабинет" подставляет браузер запросом GET /api/me (ответ
// private, no-store): в кеш Cloudflare имя не попадает.

type Me = { name: string; kind: 'client' | 'staff' };

const LINK = 'inline-flex min-h-target min-w-target items-center justify-center gap-2 rounded-control px-3 text-sm font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring';

function isMe(value: unknown): value is Me & { signedIn: true } {
  if (value === null || typeof value !== 'object') return false;
  const data = value as { signedIn?: unknown; name?: unknown; kind?: unknown };
  return data.signedIn === true && typeof data.name === 'string' && (data.kind === 'client' || data.kind === 'staff');
}

/** Ссылка входа с возвратом на ту же страницу справки в кабинете. Её же берёт страница "не найдено" открытой справки. */
export function SignInLink({ label, className, iconOnPhone = false }: { label: string; className?: string; iconOnPhone?: boolean }) {
  const locale = useLocale();
  const path = usePathname();
  const site = useSiteAddress();
  const short = useSitePath();
  // На домене базы адрес статьи короткий (/a/12-...): возврат после входа строится от прежнего (/kb/a/12-...).
  const page = site && /^\/(?:a|s)\//.test(path) ? `/kb${path}` : path;
  return (
    // Вход и кабинет закрыты от поисковиков: ссылки шапки с nofollow (план IMP2, решение 13; находка P3-21).
    <a href={short(signInPathOf(locale, page))} rel="nofollow" className={className} data-testid="reader-sign-in">
      {iconOnPhone && <LogIn className="size-5 tablet:hidden" aria-hidden />}
      <span className={iconOnPhone ? 'max-tablet:sr-only' : undefined}>{label}</span>
    </a>
  );
}

export function AccountLink({ labels, className }: { labels: { signIn: string; cabinet: string; workplace: string }; className?: string }) {
  const locale = useLocale();
  const [me, setMe] = useState<Me | null>(null);
  const site = useSiteAddress();
  useEffect(() => {
    // Кука сессии привязана к адресу портала: на домене базы вошедших нет, спрашивать не о чем.
    if (site) return;
    let alive = true;
    fetch('/api/me', { credentials: 'same-origin', headers: { accept: 'application/json' } })
      .then((response) => (response.ok ? response.json() : null))
      .then((data: unknown) => {
        if (alive && isMe(data)) setMe({ name: data.name, kind: data.kind });
      })
      // Без ответа шапка остаётся с кнопкой входа: страница читается и так.
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [site]);
  // "Войти в кабинет" от планшета белой кнопкой на тёмной шапке, на телефоне значком (план U2, шаг U2-5а; холст, метка Ш3).
  if (!me)
    return (
      <SignInLink
        label={labels.signIn}
        className={cn(LINK, 'tablet:ms-2 tablet:h-control-small tablet:min-h-0 tablet:bg-card tablet:text-foreground tablet:hover:bg-card-soft', className)}
        iconOnPhone
      />
    );
  const staff = me.kind === 'staff';
  return (
    <a href={staff ? `/${locale}/agent` : `/${locale}/help`} rel="nofollow" className={cn(LINK, className)} data-testid="reader-account">
      <UserRound className="size-5 shrink-0" aria-hidden />
      <span className="max-w-40 truncate max-tablet:sr-only" data-testid="reader-account-name">
        {me.name}
      </span>
      <span className="max-laptop:sr-only">{staff ? labels.workplace : labels.cabinet}</span>
    </a>
  );
}
