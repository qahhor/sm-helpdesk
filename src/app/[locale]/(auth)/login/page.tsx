import { ArrowLeft, ArrowRight, ArrowUpRight, BriefcaseBusiness, ChevronRight, Mail, Send, Server, type LucideIcon } from 'lucide-react';
import { localizedTitle } from '@/i18n/page-metadata';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import { getEnv } from '@/env';
import type { Locale } from '@/i18n/locales';
import { Link } from '@/i18n/navigation';
import { describeLoginServer, getBotLink, safeReturnPath, signedInKind, type LoginServerState } from '@/modules/hdu/api';
import { Alert } from '@/ui/components/alert';
import { FocusNotice } from '@/ui/components/FocusNotice';
import { buttonVariants } from '@/ui/components/button';
import { Card, CardContent } from '@/ui/components/card';
import { cn } from '@/ui/cn';
import { forgetServerAction } from './actions';
import { LoginLinkForm } from './LoginLinkForm';
import { ServerAddressForm } from './ServerAddressForm';
import { firstParam } from '@/lib/search-params';
import { WidgetFragmentCapture } from '@/ui/widget/WidgetFragmentCapture';
import { PageTitle } from '@/ui/components/typography';

export const generateMetadata = localizedTitle('auth.login.title');

// Без общего облака адрес нужен сразу. Выбор почты заменяет и эту форму, чтобы на странице был один виджет проверки.
function loginStep(mode: string | undefined, sent: boolean, server: LoginServerState['state']) {
  if (mode === 'link') return sent ? 'sent' : 'email';
  if (server === 'none' || (mode === 'server' && server !== 'remembered')) return 'address';
  return server === 'unavailable' ? 'unavailable' : 'smartup';
}

// Вход клиента (FR-ID-01..03). Клиент общего облака видит одну кнопку. Клиент выделенного сервера
// один раз вводит адрес своего Smartup. Список серверов не показывается нигде.
export default async function LoginPage({ searchParams }: PageProps<'/[locale]/login'>) {
  const params = await searchParams;
  const locale = await getLocale();
  const next = safeReturnPath(firstParam(params.next), `/${locale}`);

  const kind = await signedInKind();
  if (kind === 'staff') redirect(`/${locale}/agent`);
  if (kind === 'client') redirect(next);

  const [t, tl, requestHeaders] = await Promise.all([getTranslations('auth.login'), getTranslations('auth.link.request'), headers()]);
  const server = await describeLoginServer({ headers: new Headers(requestHeaders) });
  const step = loginStep(firstParam(params.mode), firstParam(params.sent) === '1', server.state);
  const showChoices = step === 'smartup' || step === 'unavailable' || (step === 'address' && server.state === 'none');
  const lookup = firstParam(params.server);
  const error = firstParam(params.error);
  const reauth = firstParam(params.reauth) === '1';
  const query = `next=${encodeURIComponent(next)}${reauth ? '&reauth=1' : ''}`;
  const botCheck = { siteKey: getEnv().TURNSTILE_SITE_KEY, nonce: requestHeaders.get('x-nonce') ?? '', locale: locale as Locale };
  const botLink = showChoices ? await getBotLink() : null;
  const title = step === 'email' || step === 'sent' ? tl('title') : step === 'address' ? t('serverTitle') : t('title');
  const intro = step === 'email' ? tl('intro') : step === 'smartup' ? t('intro') : null;

  return (
    <Card data-client-login="">
      <WidgetFragmentCapture />
      <CardContent className="flex flex-col gap-5 px-4 py-6 tablet:px-8 tablet:pt-8">
        <div className="flex flex-col gap-2 text-center text-balance">
          <PageTitle>{title}</PageTitle>
          {intro && <p className="text-sm leading-relaxed text-secondary-foreground">{intro}</p>}
        </div>
        {reauth && <Alert tone="info">{t('reauth')}</Alert>}
        {error && (
          <FocusNotice>
            <Alert tone="danger">
              {t(
                error === 'no_server'
                  ? 'errors.noServer'
                  : error === 'rate_limited'
                    ? 'errors.rateLimited'
                    : error === 'server_unavailable'
                      ? 'errors.serverDown'
                      : 'errors.sso',
              )}
            </Alert>
          </FocusNotice>
        )}

        {step === 'sent' && (
          <>
            <FocusNotice>
              <Alert tone="success">{tl('sent')}</Alert>
            </FocusNotice>
            <Link
              href={`/login?mode=link&${query}`}
              className={cn(buttonVariants({ variant: 'secondary', size: null }), 'min-h-control whitespace-normal px-4 py-2 text-center')}
            >
              {tl('changeEmail')}
            </Link>
          </>
        )}
        {step === 'email' && (
          <LoginLinkForm next={next} reauth={reauth} variant="primary" labels={{ email: tl('email'), submit: tl('submit') }} botCheck={botCheck} />
        )}
        {step === 'address' && (
          <ServerAddressForm
            next={next}
            reauth={reauth}
            initialError={lookup === 'not_found' || lookup === 'rate_limited' ? lookup : undefined}
            labels={{
              address: t('address'),
              hint: t('addressHint'),
              submit: t('continue'),
              notFound: t('errors.serverNotFound'),
              rateLimited: t('errors.lookupRateLimited'),
            }}
            botCheck={botCheck}
          />
        )}
        {step === 'unavailable' && <Alert tone="info">{t('serverUnavailable')}</Alert>}
        {step === 'smartup' && (
          // Обычная ссылка: вход начинает обработчик /login/smartup. При повторном входе он запрашивает пароль.
          <a
            href={`/${locale}/login/smartup?${query}`}
            className={cn(buttonVariants({ size: null }), 'min-h-12 flex-col gap-0 whitespace-normal px-4 py-3 text-center text-base')}
          >
            <span className="inline-flex items-center gap-2">
              {t('signInWithSmartup')}
              <ArrowRight aria-hidden className="size-5 shrink-0" />
            </span>
            {server.state === 'remembered' && <span className="max-w-full text-sm font-medium wrap-anywhere">{server.host}</span>}
          </a>
        )}

        {showChoices && (
          <div>
            {server.state !== 'unavailable' && (
              <div className="mb-2 flex items-center gap-3 text-sm text-muted-foreground">
                <span className="h-px flex-1 bg-border" />
                {t('or')}
                <span className="h-px flex-1 bg-border" />
              </div>
            )}
            <form method="get">
              <input type="hidden" name="mode" value="link" />
              <input type="hidden" name="next" value={next} />
              {reauth && <input type="hidden" name="reauth" value="1" />}
              <button type="submit" className={optionClass}>
                <OptionLabel icon={Mail} label={tl('open')} />
              </button>
            </form>
            {server.state === 'default' && (
              <Link href={`/login?mode=server&${query}`} className={optionClass}>
                <OptionLabel icon={Server} label={t('ownServer')} />
              </Link>
            )}
            {(server.state === 'remembered' || server.state === 'unavailable') && (
              <form action={forgetServerAction}>
                <input type="hidden" name="next" value={next} />
                {reauth && <input type="hidden" name="reauth" value="1" />}
                <button type="submit" className={optionClass}>
                  <OptionLabel icon={Server} label={t('changeServer')} />
                </button>
              </form>
            )}
            {botLink && (
              <a href={botLink} rel="noopener noreferrer" className={optionClass}>
                <OptionLabel icon={Send} label={t('botLink')} hint={t('botIntro')} external />
              </a>
            )}
          </div>
        )}
      </CardContent>

      <div className="rounded-b-card border-t border-border bg-card-soft px-4 py-2 text-center">
        <Link href={showChoices ? '/staff/login' : `/login?${query}`} className="inline-flex min-h-control items-center justify-center gap-2 rounded-control text-sm font-medium text-link underline-offset-4 hover:underline">
          {showChoices ? <BriefcaseBusiness aria-hidden className="size-4 shrink-0" /> : <ArrowLeft aria-hidden className="size-4 shrink-0" />}
          {showChoices ? t('staffLink') : t('back')}
        </Link>
      </div>
    </Card>
  );
}

// Подсказка Telegram и длинные переводы увеличивают всю область нажатия.
const optionClass = cn(buttonVariants({ variant: 'ghost', size: null }), 'flex min-h-14 w-full gap-3 whitespace-normal py-2 text-start hover:text-link');

function OptionLabel({ icon: Icon, label, hint, external }: { icon: LucideIcon; label: string; hint?: string; external?: boolean }) {
  const Arrow = external ? ArrowUpRight : ChevronRight;
  return (
    <>
      <span className="flex size-9 shrink-0 items-center justify-center rounded-control bg-selected text-link">
        <Icon className="size-5" aria-hidden />
      </span>
      <span className="flex-1 text-balance">
        {label}
        {hint && <span className="mt-1 block font-normal text-secondary-foreground">{hint}</span>}
      </span>
      <Arrow className="size-4 shrink-0 text-muted-foreground" aria-hidden />
    </>
  );
}
