import { receivePbxWebhook } from '@/modules/hdh/api/calls';

// Вебхук АТС (ТЗ 19.11, 19.16; веха C6, решение 0271). Случайный ключ в адресе находит аккаунт АТС; если заданы
// адреса АТС, запрос только с них. Обработчик только записывает событие звонка, разбор и обратная проверка звонка
// идут в фоновом процессе. Любая ошибка: 404.
export const dynamic = 'force-dynamic';

export async function POST(request: Request, { params }: { params: Promise<{ key: string }> }): Promise<Response> {
  return receivePbxWebhook(request, (await params).key);
}

/** Чтение адреса вебхука АТС: 404, как любая ошибка. */
export async function GET(request: Request, { params }: { params: Promise<{ key: string }> }): Promise<Response> {
  return receivePbxWebhook(request, (await params).key);
}
