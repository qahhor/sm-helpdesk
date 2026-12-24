import { localizedTitle } from '@/i18n/page-metadata';
import { SearchField } from '@/ui/components/SearchField';
import { filterList, listQuery } from '@/lib/list-search';
import { getLocale, getTranslations } from 'next-intl/server';
import { getClientDates } from '@/i18n/dates';
import { Link } from '@/i18n/navigation';
import { isLocale } from '@/i18n/locales';
import { listPublicProblems } from '@/modules/hdp/api/client';
import { requireClientActor } from '@/modules/hdu/api';
import { Card, CardContent } from '@/ui/components/card';
import { EmptyState } from '@/ui/components/EmptyState';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { PageTitle } from '@/ui/components/typography';
import { Alert } from '@/ui/components/alert';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { firstParam } from '@/lib/search-params';
import { isActiveProblem } from '@/modules/hdp/api';
import { reportAffectedFromListAction } from './actions';

export const generateMetadata = localizedTitle('client.problems.page.title');

// Страница "Известные проблемы" для вошедших клиентов (ТЗ FR-KP-09, 12.1; план M5c, задача 4, решение 16): активные и
// исправленные за последние 30 суток, только публичные название, описание, статус и обходной путь. Без счётчиков и
// организаций. Без кеша: данные читаются при каждом открытии от имени клиента.

export default async function ProblemsPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const find = listQuery(await searchParams);
  const client = await requireClientActor();
  const raw = await getLocale();
  const locale = isLocale(raw) ? raw : 'ru';
  const t = await getTranslations('client.problems');
  const d = await getClientDates();
  const unfilteredItems = await listPublicProblems(client, { locale });
  const items = filterList(unfilteredItems, find, (row) => [row.number, row.publicTitle, row.publicBody, row.workaround]);
  // Нажатие не удалось (предел, проблема уже исправлена): одна понятная строка, без кода ошибки.
  const failed = Boolean(firstParam((await searchParams).error));
  return (
    <>
      <PageTitle>{t('page.title')}</PageTitle>
        <SearchField q={find} name="find" total={items.length} />
      <p className="text-secondary-foreground">{t('page.intro')}</p>
      {failed && <Alert tone="danger">{t('page.affectedFailed')}</Alert>}
      {items.length === 0 ? (
        <Card>
          <EmptyState withTez title={t('page.empty')} text={t('page.emptyText')} />
        </Card>
      ) : (
        <ul className="flex flex-col gap-3" data-testid="public-problems">
          {items.map((item) => (
            <li key={item.number} id={`problem-${item.number}`}>
              <Card>
                <CardContent className="flex flex-col gap-2 pt-4">
                  <p className="flex flex-wrap items-center gap-2">
                    <StatusLabel tone={item.status === 'fixed' ? 'green' : 'orange'}>{item.status === 'fixed' ? t('page.fixed') : t('page.active')}</StatusLabel>
                    <span className="text-sm text-secondary-foreground">{t('status', { status: t(`statuses.${item.status === 'closed' ? 'fixed' : item.status}`) })}</span>
                  </p>
                  <h2 className="break-words text-lg font-semibold">{item.publicTitle}</h2>
                  <p className="whitespace-pre-wrap break-words">{item.publicBody}</p>
                  {item.fixedOn && <p className="text-sm text-secondary-foreground">{t('page.fixedOn', { date: d.date(item.fixedOn) })}</p>}
                  {isActiveProblem(item.status) && (
                    <form action={reportAffectedFromListAction} className="flex flex-col gap-1">
                      <input type="hidden" name="problemNumber" value={item.number} />
                      <SubmitButton variant="secondary" className="self-start" aria-describedby={`problem-${item.number}-affected`}>
                        {t('affected')}
                      </SubmitButton>
                      <p id={`problem-${item.number}-affected`} className="text-xs text-muted-foreground">
                        {t('page.affectedHint')}
                      </p>
                    </form>
                  )}
                  {item.workaround && (
                    <p className="flex flex-wrap gap-2 text-sm">
                      <span>{t('workaround')}</span>
                      <Link href={`/help/a/${item.workaround.number}-${item.workaround.slug}`} className="text-link underline underline-offset-2">
                        {item.workaround.title}
                      </Link>
                    </p>
                  )}
                </CardContent>
              </Card>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
