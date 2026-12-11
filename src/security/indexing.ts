import { z } from 'zod';

// Индексация открытых страниц (план KB1, решение 9). PUBLIC_INDEXING=false на стендах: robots.txt закрывает всё и не
// называет карту сайта, каждый ответ страницы несёт X-Robots-Tag: noindex, nofollow. По умолчанию true: на продакшне
// индексацию забыть включить нельзя, стенды выключают её явно (docs/runbooks/launch.md).
//
// Файл без 'server-only' и без окружения целиком: его загружает прокси (src/proxy.ts), заголовок ставится при каждом
// запросе по значению переменной процесса, а не при сборке (next.config.ts читает окружение сборки).

/** Поле схемы окружения: строка true или false, по умолчанию true. */
export const publicIndexingField = z
  .enum(['true', 'false'], { error: 'ожидается true или false' })
  .default('true')
  .transform((value) => value === 'true');

/**
 * Значение PUBLIC_INDEXING для прокси. Неверное значение закрывает индексацию: запуск портала с ним всё равно
 * остановит проверка окружения (src/env.ts), а стенд с опечаткой не попадёт в поисковик.
 */
export function publicIndexingOf(source: Record<string, string | undefined>): boolean {
  const parsed = publicIndexingField.safeParse(source.PUBLIC_INDEXING);
  return parsed.success ? parsed.data : false;
}

/** Заголовок ответа при выключенной индексации. */
export const NOINDEX_HEADER = { key: 'X-Robots-Tag', value: 'noindex, nofollow' } as const;

/** robots.txt стенда: всё закрыто, карты сайта нет. */
export const CLOSED_ROBOTS_TXT = 'User-agent: *\nDisallow: /\n';
