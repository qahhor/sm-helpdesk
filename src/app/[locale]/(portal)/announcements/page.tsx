import { localizedTitle } from '@/i18n/page-metadata';
import { SearchField } from '@/ui/components/SearchField';
import { filterList, listQuery } from '@/lib/list-search';
import { getLocale, getNow, getTranslations } from 'next-intl/server';
import { getClientDates } from '@/i18n/dates';
import { isLocale } from '@/i18n/locales';
import { announcementArchive } from '@/modules/hdp/api/announcements';
import { requireClientActor } from '@/modules/hdu/api';
import { AnnouncementBanner } from '@/ui/components/AnnouncementBanner';
import { Card } from '@/ui/components/card';
import { EmptyState } from '@/ui/components/EmptyState';
import { PageTitle } from '@/ui/components/typography';

export const generateMetadata = localizedTitle('client.announcements.title');

// Архив объявлений (ТЗ FR-ANN-04, 12.1; план M5c, задача 6, решение 24): действующие и закончившиеся за 90 суток
// объявления аудитории клиента, новые сверху. Закрытые баннеры здесь тоже видны. Без кеша.

export default async function AnnouncementsPage({searchParams}: { searchParams: Promise<{ find?: string }> }) {
  const find = listQuery(await searchParams);
  const client = await requireClientActor();
  const raw = await getLocale();
  const locale = isLocale(raw) ? raw : 'ru';
  const t = await getTranslations('client.announcements');
  const d = await getClientDates();
  const unfilteredItems = await announcementArchive(client, { locale });
  const items = filterList(unfilteredItems, find, (row) => [row.title, row.body]);
  const now = (await getNow()).getTime();
  return (
    <>
      <PageTitle>{t('title')}</PageTitle>
        <SearchField q={find} name="find" total={items.length} />
      {items.length === 0 ? (
        <Card>
          <EmptyState withTez title={t('empty')} text={t('emptyText')} />
        </Card>
      ) : (
        <ul className="flex flex-col gap-3" data-testid="announcements-archive">
          {items.map((a) => (
            <li key={a.announcementId} className="flex flex-col gap-1">
              <p className="text-sm text-secondary-foreground">
                {t(a.endsOn.getTime() > now ? 'activeUntil' : 'ended', {
                  start: d.dateTime(a.startsOn),
                  end: d.dateTime(a.endsOn),
                })}
              </p>
              <AnnouncementBanner kind={a.kind} kindLabel={t(`kinds.${a.kind}`)} title={a.title} body={a.body} />
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
