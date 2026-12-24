import { localizedTitle } from '@/i18n/page-metadata';
import { SearchField } from '@/ui/components/SearchField';
import { listQuery } from '@/lib/list-search';
import { getTranslations } from 'next-intl/server';
import { getDates } from '@/i18n/dates';
import { Link } from '@/i18n/navigation';
import { isHdtError, listThanks } from '@/modules/hdt/api';
import { requireStaffActor } from '@/modules/hdu/api';
import { Card, CardContent } from '@/ui/components/card';
import { EmptyState } from '@/ui/components/EmptyState';
import { PageHeader } from '@/ui/components/PageHeader';
import { TicketRef } from '@/ui/components/TicketRef';

export const generateMetadata = localizedTitle('agent.queues.thanks.title');

// "Не открыли обращение" (FR-TK-14): ответы клиентов на решённые обращения, которые распознаны как благодарность
// и обращение заново не открыли. Сотрудник проверяет, не пропущен ли за "спасибо" новый вопрос.

export default async function ThanksPage({ searchParams }: { searchParams: Promise<{ after?: string | string[] }> }) {
  const find = listQuery(await searchParams);
  const staff = await requireStaffActor();
  const t = await getTranslations('agent');
  const d = await getDates();
  // Ключ листания (HDT2, М24): негодный ключ показывает первую страницу.
  const raw = (await searchParams).after;
  const after = typeof raw === 'string' ? raw : undefined;
  const { items, next } = await listThanks(staff, { q:find, ...(after ? {after} : {}) }).catch((error: unknown) => {
    if (isHdtError(error) && error.code === 'invalid_input') return listThanks(staff, {});
    throw error;
  });
  return (
    <>
      <PageHeader
        title={t('queues.thanks.title')}
        breadcrumbs={[{ label: t('home.title'), href: '/agent' }, { label: t('queues.title'), href: '/agent/queues' }, { label: t('queues.thanks.title') }]}
        breadcrumbsLabel={t('breadcrumbs')}
      />
        <SearchField q={find} name="find" />
      <div className="flex max-w-3xl flex-col gap-3">
        <p className="text-secondary-foreground">{t('queues.thanks.intro')}</p>
        {items.length === 0 ? (
          <Card>
            <EmptyState title={t('queues.thanks.emptyTitle')} text={t('queues.thanks.emptyText')} />
          </Card>
        ) : (
          <Card>
            <CardContent className="pt-6">
              <ul className="flex flex-col divide-y divide-border">
                {items.map((item) => (
                  <li key={`${item.number}-${item.createdOn.getTime()}`} className="flex flex-col gap-1 py-3" data-number={item.number}>
                    <p className="flex flex-wrap items-center gap-2 text-sm">
                      <TicketRef number={item.number} />
                      <span>{item.orgName}</span>
                      <span className="text-muted-foreground">{d.dateTime(item.createdOn)}</span>
                    </p>
                    <p className="break-words">{item.body}</p>
                  </li>
                ))}
              </ul>
            </CardContent>
          </Card>
        )}
        <div className="flex gap-2">
          {after && (
            <Link href="/agent/queues/thanks" className="text-sm text-link hover:underline">
              {t('queues.thanks.first')}
            </Link>
          )}
          {next && (
            <Link href={`/agent/queues/thanks?after=${next}${find ? '&find=' + encodeURIComponent(find) : ''}`} className="text-sm text-link hover:underline">
              {t('queues.next')}
            </Link>
          )}
        </div>
      </div>
    </>
  );
}
