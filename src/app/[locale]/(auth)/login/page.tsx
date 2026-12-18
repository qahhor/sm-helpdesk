import { ArrowRight, Mail, Server } from 'lucide-react';
import { localizedTitle } from '@/i18n/page-metadata';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import { getEnv } from '@/env';
import type { Locale } from '@/i18n/locales';
import { Link } from '@/i18n/navigation';
import { describeLoginServer, getBotLink, safeReturnPath, signedInKind } from '@/modules/hdu/api';
import { Alert } from '@/ui/components/alert';
import { FocusNotice } from '@/ui/components/FocusNotice';
import { buttonVariants } from '@/ui/components/button';
import { Card, CardContent, CardHeader } from '@/ui/components/card';
import { cn } from '@/ui/cn';
import { forgetServerAction } from './actions';
import { LoginLinkForm } from './LoginLinkForm';
import { ServerAddressForm } from './ServerAddressForm';
import { firstParam } from '@/lib/search-params';
import { WidgetFragmentCapture } from '@/ui/widget/WidgetFragmentCapture';
import { PageTitle } from '@/ui/components/typography';

export const generateMetadata = localizedTitle('auth.login.title');

// Вход клиента (FR-ID-01..03). Клиент общего облака видит одну кнопку. Клиент выделенного сервера
// один раз вводит адрес своего Smartup. Список серверов не показывается нигде.
export default async function LoginPage({ searchParams }: PageProps<'/[locale]/login'>) {
  const params = await searchParams;
  const locale = await getLocale();
  const next = safeReturnPath(firstParam(params.next), `/${locale}`);

  const kind = await signedInKind();
  if (kind === 'staff') redirect(`/${locale}/agent`);
  if (kind === 'client') redirect(next);

  const t = await getTranslations('auth.login');
  const tl = await getTranslations('auth.link');
  // Проверка "не робот" на формах без входа (решение 0018). Без ключа сайта виджета нет.
  const botCheck = { siteKey: getEnv().TURNSTILE_SITE_KEY, nonce: (await headers()).get('x-nonce') ?? '', locale: locale as Locale };
  const server = await describeLoginServer({ headers: new Headers(await headers()) });
  const showAddress = firstParam(params.mode) === 'server' || server.state === 'none';
  const showLink = firstParam(params.mode) === 'link';
  const lookup = firstParam(params.server);
  const error = firstParam(params.error);
  const reauth = firstParam(params.reauth) === '1';
  // Вход заново после просьбы профиля (ASVS 7.5): сервер Smartup должен спросить пароль, а не войти по своей сессии.
  const startHref = `/${locale}/login/smartup?next=${encodeURIComponent(next)}${reauth ? '&reauth=1' : ''}`;
  const botLink = await getBotLink();

  return (
    <Card>
      <CardHeader>
        <WidgetFragmentCapture />
        <PageTitle>{t('title')}</PageTitle>
        <p className="text-secondary-foreground">{t('intro')}</p>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {/* Действие в профиле попросило недавний вход (ASVS 7.5, решение 0067): человек вышел и входит снова. */}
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

        {server.state === 'unavailable' && <Alert tone="info">{t('serverUnavailable')}</Alert>}

        {(server.state === 'default' || server.state === 'remembered') && (
          // Обычная ссылка: вход начинает обработчик /login/smartup (см. его комментарий).
          <a href={startHref} className={cn(buttonVariants(), 'h-auto min-h-control flex-col gap-0 py-2')}>
            <span className="inline-flex items-center gap-2">{t('signInWithSmartup')}<ArrowRight aria-hidden className="size-4" /></span>
            {server.state === 'remembered' && <span className="text-sm font-medium opacity-90">{server.host}</span>}
          </a>
        )}

        {(server.state === 'remembered' || server.state === 'unavailable') && (
          <form action={forgetServerAction}>
            <input type="hidden" name="next" value={next} />
            <button type="submit" className="text-sm font-medium text-link underline-offset-4 hover:underline">
              {t('changeServer')}
            </button>
          </form>
        )}

        {server.state === 'default' && !showAddress && (
          <Link
            href={`/login?mode=server&next=${encodeURIComponent(next)}`}
            className="inline-flex min-h-11 items-center gap-2 self-center text-sm font-medium text-link underline-offset-4 hover:underline"
          >
            <Server className="size-4" aria-hidden />
            {t('ownServer')}
          </Link>
        )}

        {showAddress && server.state !== 'remembered' && (
          <section aria-labelledby="own-server" className="flex flex-col gap-3 border-t border-border pt-4">
            <h2 id="own-server" className="text-base font-semibold">
              {t('ownServer')}
            </h2>
            {(lookup === 'not_found' || lookup === 'rate_limited') && (
              <FocusNotice>
                <Alert tone="danger">{t(lookup === 'not_found' ? 'errors.serverNotFound' : 'errors.lookupRateLimited')}</Alert>
              </FocusNotice>
            )}
            <ServerAddressForm
              next={next}
              labels={{ address: t('address'), hint: t('addressHint'), submit: t('continue') }}
              botCheck={botCheck}
            />
          </section>
        )}

        {/* Вход по ссылке на подтверждённый email (FR-ID-06): для тех, кто уже подтвердил адрес в портале. */}
        {showLink ? (
          <section aria-labelledby="login-link" className="flex flex-col gap-3 border-t border-border pt-4">
            <h2 id="login-link" className="text-base font-semibold">
              {tl('request.title')}
            </h2>
            {firstParam(params.sent) === '1' ? (
              <FocusNotice>
                <Alert tone="success">{tl('request.sent')}</Alert>
              </FocusNotice>
            ) : (
              <p className="text-sm text-secondary-foreground">{tl('request.intro')}</p>
            )}
            <LoginLinkForm next={next} labels={{ email: tl('request.email'), submit: tl('request.submit') }} botCheck={botCheck} />
          </section>
        ) : (
          <form method="get" className="border-t border-border pt-4">
            <input type="hidden" name="mode" value="link" />
            <input type="hidden" name="next" value={next} />
            <button type="submit" className={cn(buttonVariants({ variant: 'secondary' }), 'w-full')}>
              <Mail className="size-4" aria-hidden />
              {tl('request.open')}
            </button>
          </form>
        )}

        {/* Запасной вход из бота (FR-ID-14): Smartup недоступен, а Telegram уже привязан. */}
        {botLink && (
          <p className="border-t border-border pt-4 text-sm text-secondary-foreground">
            {t('botIntro')}{' '}
            <a href={botLink} rel="noopener noreferrer" className="font-medium text-link underline-offset-4 hover:underline">
              {t('botLink')}
            </a>
          </p>
        )}

        <p className="border-t border-border pt-4 text-center text-sm text-secondary-foreground">
          <Link href="/staff/login" className="inline-flex min-h-11 items-center font-medium text-link underline-offset-4 hover:underline">
            {t('staffLink')}
          </Link>
        </p>
      </CardContent>
    </Card>
  );
}
