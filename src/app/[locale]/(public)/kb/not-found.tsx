import { getLocale, getTranslations } from 'next-intl/server';
import { buttonVariants } from '@/ui/components/button';
import { EmptyState } from '@/ui/components/EmptyState';
import { SignInLink } from '@/ui/reader/AccountLink';
import { ReaderLink } from '@/ui/reader/ReaderLink';

// "Не найдено" открытой справки (решение 4 плана K3; ТЗ 18.10, K-I16). Клиентская, внутренняя, архивная статья,
// черновик, пустой раздел и неверный номер дают эту одну страницу: по ней нельзя понять, существует ли номер. Вход
// ведёт в кабинет на тот же адрес справки: клиентскую статью клиент прочитает там.
export default async function KbNotFound() {
  const t = await getTranslations('kbReader');
  const locale = await getLocale();
  return (
    <div data-testid="reader-not-found" data-own-ask="">
      <EmptyState
        withTez
        heading="h1"
        title={t('notFound.title')}
        text={t('notFound.text')}
        action={
          <div className="flex flex-wrap justify-center gap-3">
            <SignInLink label={t('account.signIn')} className={buttonVariants()} />
            <a href={`/${locale}/tickets/new`} className={buttonVariants({ variant: 'secondary' })}>
              {t('ask.button')}
            </a>
            <ReaderLink href={`/${locale}/kb`} className={buttonVariants({ variant: 'ghost' })}>
              {t('notFound.home')}
            </ReaderLink>
          </div>
        }
      />
    </div>
  );
}
