import 'server-only';
import { Client } from 'pg';
import { env } from '@/env';

// Отдельное соединение для LISTEN (ТЗ 19.15 "соединение с базой для уведомлений прямое, не через пул"; веха C0).
// Соединение не выполняет запросов к данным: только LISTEN и приём уведомлений с идентификатором обращения. Данные
// подписчик читает через withActor от своего актора. Этот файл импортируют только src/db и src/modules.

export type ListenClient = Pick<Client, 'connect' | 'query' | 'on' | 'end'>;

export function createListenClient(): ListenClient {
  return new Client({ connectionString: env.DATABASE_URL_APP, application_name: 'hub-listen', keepAlive: true, connectionTimeoutMillis: 5_000 });
}
