import { Card } from '@/ui/components/card';
import { Table, Td, Th, THead, Tr } from '@/ui/components/DataTable';
import { LoadingRegion, Skeleton } from '@/ui/components/skeleton';

// Заготовки загрузки очереди (UX7-г, П4; решения 0291, 0320): форма повторяет страницу, чтобы содержимое встало на её
// место без скачка. Стоят в fallback границ Suspense внутри страницы очереди (не loading.tsx: заготовка маршрута
// пересоздавала страницу при каждой смене параметров адреса, решение 0319). У страницы обращения заготовки нет: с
// границей по номеру обращения переходы по ссылкам и действия с переходом на другую страницу не доходили до конца
// (прогоны 10.12.2026, решения 0320 и 0321), даже когда действия на той же странице перестали переходить по адресу.
// data-skeleton называет заготовку для браузерных тестов. Подпись для программ экранного доступа одна: common.loading.

/**
 * Список очереди: карточки статусов и таблица с настоящей шапкой колонок (подписи без сортировки), на месте строк
 * полосы. Шапка известна без данных, строки придут вместе со списком.
 */
export function QueueRowsSkeleton({ label, headers, rows = 8 }: { label: string; headers: string[]; rows?: number }) {
  return (
    <div data-skeleton="queue-list">
      <LoadingRegion label={label} className="gap-3">
        <div className="flex flex-wrap gap-2">
          {Array.from({ length: 4 }, (_, index) => (
            <Skeleton key={index} className="h-16 w-32 rounded-card" />
          ))}
        </div>
        <div className="overflow-x-auto rounded-card border border-border bg-card">
          <Table aria-hidden>
            <THead>
              <tr>
                {headers.map((header, index) => (
                  <Th key={index}>{header}</Th>
                ))}
              </tr>
            </THead>
            <tbody>
              {Array.from({ length: rows }, (_, row) => (
                <Tr key={row}>
                  {headers.map((_, cell) => (
                    <Td key={cell}>
                      <Skeleton className="h-4 w-full" />
                    </Td>
                  ))}
                </Tr>
              ))}
            </tbody>
          </Table>
        </div>
      </LoadingRegion>
    </div>
  );
}

/** Обращение рядом со списком: та же колонка, что у предпросмотра, только на широком экране. */
export function QueuePreviewSkeleton({ label }: { label: string }) {
  return (
    <div data-skeleton="queue-preview" className="hidden wide:block wide:w-1/3 wide:shrink-0">
      <LoadingRegion label={label} className="gap-3">
        <Card className="flex flex-col gap-3 p-4 pt-6">
          <Skeleton className="h-4 w-16 self-end" />
          <Skeleton className="h-6 w-3/4" />
          <div className="flex flex-wrap gap-2">
            <Skeleton className="h-6 w-24 rounded-chip" />
            <Skeleton className="h-6 w-12 rounded-chip" />
          </div>
          <Skeleton className="h-24 w-full" />
          <Skeleton className="h-control w-40" />
        </Card>
      </LoadingRegion>
    </div>
  );
}

/** Колонка очередей слева от списка: счётчики появятся вместе с ней. */
export function QueueNavSkeleton() {
  return (
    <div data-skeleton="queue-nav" aria-hidden className="flex w-full flex-col gap-2 laptop:w-60 laptop:shrink-0">
      {Array.from({ length: 6 }, (_, index) => (
        <Skeleton key={index} className="h-8 w-full" />
      ))}
    </div>
  );
}

