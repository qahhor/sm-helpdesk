import 'server-only';
import { refresh } from 'next/cache';
import { redirect } from 'next/navigation';

/**
 * Переход после действия базы знаний с итогом в адресе (done, error, flowDone). Только для серверных действий.
 *
 * Страница снимает итог из адреса после показа (FocusNotice, dropParams; план HDK2, У17), поэтому второе действие с
 * тем же итогом ведёт на тот же адрес, что и первое. Маршрутизатор Next.js 16 сравнивает параметры такого перехода с
 * уже показанной страницей, считает её той же и оставляет прежние данные: второй добавленный раздел или второе
 * закрытое замечание не были видны до перезагрузки (план HO1, часть Д). refresh() велит маршрутизатору взять данные
 * из ответа действия. Тест tests/unit/kb-result-redirect.test.ts не пропускает прямой redirect в действиях раздела.
 */
export function resultRedirect(href: string): never {
  refresh();
  redirect(href);
}
