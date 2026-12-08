import { getTranslations } from 'next-intl/server';
import { Card } from '@/ui/components/card';
import { LoadingRegion, Skeleton } from '@/ui/components/skeleton';

// Скелетоны загрузки кабинета клиента (ТЗ 8.5 и 8.6; план U1, решение 10; решение 0306): форма заготовки повторяет
// страницу, чтобы содержимое встало на её место без скачка. Только серверная разметка: бюджет скриптов кабинета на
// телефоне (170 КБ) не растёт. Подключаются файлами loading.tsx в группах маршрутов своих страниц.

const label = async () => (await getTranslations('client'))('loading');

/** Строки списка обращений: номер и тема, статус справа. */
function Rows({ count }: { count: number }) {
  return (
    <Card className="flex flex-col divide-y divide-border">
      {Array.from({ length: count }, (_, index) => (
        <div key={index} className="flex items-center justify-between gap-4 p-4">
          <div className="flex min-w-0 flex-1 flex-col gap-2">
            <Skeleton className="h-4 w-24" />
            <Skeleton className="h-4 w-3/4" />
          </div>
          <Skeleton className="h-6 w-20 rounded-chip" />
        </div>
      ))}
    </Card>
  );
}

/** Главная: слева "Чем помочь?", поле и кнопки, блоки помощи; справа "Мои обращения" (на телефоне ниже). */
export async function HomeSkeleton() {
  return (
    <LoadingRegion label={await label()} wide className="grid grid-cols-1 items-start gap-6 laptop:grid-cols-2 laptop:gap-x-8">
      <div className="flex min-w-0 flex-col gap-4">
        <Skeleton className="h-8 w-48" />
        <Card className="flex flex-col gap-3 p-4">
          <Skeleton className="h-4 w-56" />
          <Skeleton className="h-24 w-full" />
          <div className="flex flex-wrap gap-2">
            <Skeleton className="h-control w-48" />
            <Skeleton className="h-control w-40" />
          </div>
        </Card>
        <div className="grid grid-cols-1 gap-3 tablet:grid-cols-2">
          {Array.from({ length: 4 }, (_, index) => (
            <Skeleton key={index} className="h-20 w-full rounded-card" />
          ))}
        </div>
      </div>
      <div className="flex min-w-0 flex-col gap-3">
        <Skeleton className="h-6 w-40" />
        <Rows count={3} />
      </div>
    </LoadingRegion>
  );
}

/** Список обращений: заголовок с кнопкой, строка поиска и отбора, строки списка. */
export async function TicketsSkeleton() {
  return (
    <LoadingRegion label={await label()} wide>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Skeleton className="h-8 w-40" />
        <Skeleton className="h-control w-44" />
      </div>
      <Skeleton className="h-field w-full tablet:w-1/2" />
      <Rows count={5} />
    </LoadingRegion>
  );
}

/** Обращение: номер и тема, линейка состояния, переписка, поле ответа. */
export async function TicketSkeleton() {
  return (
    <LoadingRegion label={await label()}>
      <div className="flex flex-col gap-2">
        <Skeleton className="h-4 w-28" />
        <Skeleton className="h-8 w-3/4" />
      </div>
      <Skeleton className="h-12 w-full" />
      {Array.from({ length: 2 }, (_, index) => (
        <Card key={index} className="flex flex-col gap-2 p-4">
          <Skeleton className="h-4 w-40" />
          <Skeleton className="h-4 w-full" />
          <Skeleton className="h-4 w-2/3" />
        </Card>
      ))}
      <Skeleton className="h-32 w-full" />
    </LoadingRegion>
  );
}

/** Справка: заголовок, строка пояснения, поиск, плитки разделов. */
export async function HelpSkeleton() {
  return (
    <LoadingRegion label={await label()}>
      <div className="flex flex-col gap-3">
        <Skeleton className="h-8 w-56" />
        <Skeleton className="h-4 w-3/4" />
        <Skeleton className="h-field w-full" />
      </div>
      <div className="grid grid-cols-1 gap-3 tablet:grid-cols-2">
        {Array.from({ length: 6 }, (_, index) => (
          <Skeleton key={index} className="h-20 w-full rounded-card" />
        ))}
      </div>
    </LoadingRegion>
  );
}
