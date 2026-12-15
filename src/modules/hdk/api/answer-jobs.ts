import 'server-only';
import { eq } from 'drizzle-orm';
import * as z from 'zod';
import type { ClientActor, SystemActor } from '@/db/with-actor';
import { withActor } from '@/db/with-actor';
import { replyRole } from '@/modules/hdu/api/recipients';
import { HdkError } from '../error';
import { kbAnswers } from '../schema';
import { prepareAnswer } from './answer';
import { publicPrepareAnswer } from './public';

// Модуль hdk, слой api: задача kb.answer фонового процесса (веха K4, задача 6; решения 10 и 11 плана K4). Данные
// задачи: идентификатор строки ответа и, у клиента, его пользователь и организация (только на время задачи, в строке
// ответа их нет). Клиент снова проверяется: роль в организации действует, иначе "ответа нет". Ответ посетителю
// готовит api/public.ts: актор посетителя строится только там. Очередь без повторов: сбой задачи даёт "ответа нет"
// при опросе по сроку.

// cache: вопрос из общей справки, ответ можно сохранить для следующих посетителей (Б3 решения 0513).
// except: пространства отдельных справок для проверки сохранённого ответа в задаче (М5 решения 0513).
const jobData = z.strictObject({ answerId: z.uuid(), userId: z.uuid().optional(), orgId: z.uuid().optional(), cache: z.literal(true).optional(), except: z.string().max(8000).transform((value) => value.split(',')).pipe(z.array(z.uuid()).max(200)).optional() });

export async function runAnswerJob(system: SystemActor, data: unknown): Promise<void> {
  if (system?.type !== 'system') throw new HdkError('forbidden');
  const parsed = jobData.safeParse(data);
  if (!parsed.success) return;
  const { answerId, userId, orgId, cache, except } = parsed.data;
  const [row] = await withActor(system, (tx) => tx.select({ actorKind: kbAnswers.actorKind }).from(kbAnswers).where(eq(kbAnswers.answerId, answerId)).limit(1));
  if (!row) return;
  if (row.actorKind === 'public') {
    await publicPrepareAnswer(system, answerId, { cache: cache === true, ...(except ? { except } : {}) });
    return;
  }
  const role = userId && orgId ? await replyRole(userId, orgId) : null;
  const reader: ClientActor | null = role && userId && orgId ? { type: 'client', userId, orgId, orgRole: role } : null;
  await prepareAnswer(system, reader, answerId);
}
