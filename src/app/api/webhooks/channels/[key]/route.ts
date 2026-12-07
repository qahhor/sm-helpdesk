import { confirmChannelWebhook, receiveChannelWebhook } from '@/modules/hdh/api/webhook';

// Вебхук канала связи (ТЗ 19.15, 19.16; веха C0). Случайный ключ в адресе находит аккаунт канала, подпись или секрет
// проверяет адаптер. Обработчик только записывает событие, разбор идёт в фоновом процессе. Любая ошибка: 404.
export const dynamic = 'force-dynamic';

export async function POST(request: Request, { params }: { params: Promise<{ key: string }> }): Promise<Response> {
  return receiveChannelWebhook(request, (await params).key);
}

/** Подтверждение адреса вебхука при подключении WhatsApp (ТЗ 19.16, веха C5): проверочный код, ответ числом канала. */
export async function GET(request: Request, { params }: { params: Promise<{ key: string }> }): Promise<Response> {
  return confirmChannelWebhook(request, (await params).key);
}
