import { getTranslations } from 'next-intl/server';
import { LoadingRegion, Skeleton } from '@/ui/components/skeleton';

// Скелетоны загрузки кабинета клиента (ТЗ 8.5 и 8.6; план U1, решение 10; решение 0306): форма заготовки повторяет
// страницу, чтобы содержимое встало на её место без скачка. Только серверная разметка: бюджет скриптов кабинета на
// телефоне (170 КБ) не растёт. Подключаются файлами loading.tsx в группах маршрутов своих страниц. У главной, списка
// обращений и обращения скелетонов нет (решение 0470, п. 3 и 9): при первой загрузке они задерживали главное
// содержимое до конца скриптов и сдвигали подвал; отклик на нажатие даёт полоса ожидания ссылки (LinkPending).

const label = async () => (await getTranslations('client'))('loading');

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
