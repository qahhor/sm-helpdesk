import { afterEach, beforeEach, expect, test } from 'vitest';
import { MemoryJobQueue, MemoryStorage, setJobQueueForTests, setStorageForTests } from '@/modules/hdc/testing';
import { getAgentTicket, postStaffMessage } from '@/modules/hdt/api';
import { handleEmbedReplies, handleEmbedTicket } from '@/modules/hdt/api/embed';
import { peekLine } from '@/modules/hdt/api/reply-peek';
import { signEmbedToken } from '@/modules/hdu/core/embed-token';
import { staffCtx } from './helpers/auth';
import { pools } from './helpers/db';
import { type Fixture, seedTwoOrgs } from './isolation/fixture';

// Превью нового ответа у свёрнутой кнопки виджета (план GAP1, пункт CR-2; решение 0521): число обращений с
// непрочитанным ответом, номер и первая строка последнего публичного ответа. Только своё, из токена виджета; внутренняя
// заметка в превью не попадает; открытое в виджете обращение гасит превью.

const HUB = process.env.HUB_URL as string;
const SECRET = process.env.EMBED_TOKEN_SECRET as string;
let f: Fixture;

beforeEach(async () => {
  f = await seedTwoOrgs();
  await pools.root.query(`update hdu_servers set context_key_mode = 'jwks', context_jwks_url = 'https://keys.smartup.example/jwks' where server_id = $1`, [f.server.serverId]);
  setStorageForTests(new MemoryStorage());
  setJobQueueForTests(new MemoryJobQueue());
  // Прежние уведомления пользователей набора не мешают счёту.
  await pools.root.query(`update hdn_notifications set read_on = now() where user_id = any($1) and read_on is null`, [[f.aUser.userId, f.aAdmin.userId, f.bUser.userId]]);
});
afterEach(() => {
  setStorageForTests(null);
  setJobQueueForTests(null);
});

const tokenFor = (member: { userId: string }, orgId: string) => signEmbedToken({ userId: member.userId, orgId, serverId: f.server.serverId, platform: 'web' }, { secret: SECRET, issuer: HUB });
const get = (path: string, token: string | undefined) => new Request(`${HUB}${path}`, { headers: token ? { authorization: `Bearer ${token}` } : {} });
const say = async (number: number, body: string, internal = false) =>
  postStaffMessage(staffCtx(f.l1), { number, body, internal, seenVersion: (await getAgentTicket(staffCtx(f.l1), number))?.version ?? '' });
const peek = async (member: { userId: string }, orgId: string) => {
  const response = await handleEmbedReplies(get('/api/embed/replies', await tokenFor(member, orgId)));
  expect(response.status).toBe(200);
  return response.json();
};

test('ответ поддержки: число обращений, номер и первая строка без разметки; заметка не попадает', async () => {
  expect(await peek(f.aUser, f.orgA.orgId)).toEqual({ count: 0, number: null, text: null });
  await say(f.tickets.aMine.number, '**Проверьте** шаблон печати.\nВторая строка');
  await say(f.tickets.aOrg.number, 'Отчёт пересобран, откройте снова.');
  await say(f.tickets.aOrg.number, 'Внутренняя заметка для коллег', true);
  expect(await peek(f.aUser, f.orgA.orgId)).toEqual({ count: 2, number: f.tickets.aOrg.number, text: 'Отчёт пересобран, откройте снова.' });
});

test('открытое в виджете обращение гасит превью, остальные остаются; чужое не видно; без токена 401', async () => {
  await say(f.tickets.aMine.number, 'Первый ответ');
  await say(f.tickets.aOrg.number, 'Второй ответ');
  const token = await tokenFor(f.aUser, f.orgA.orgId);
  const number = f.tickets.aOrg.number;
  expect((await handleEmbedTicket(get(`/api/embed/tickets/${number}`, token), String(number))).status).toBe(200);
  expect(await peek(f.aUser, f.orgA.orgId)).toEqual({ count: 1, number: f.tickets.aMine.number, text: 'Первый ответ' });
  expect(await peek(f.bUser, f.orgB.orgId)).toEqual({ count: 0, number: null, text: null });
  expect((await handleEmbedReplies(get('/api/embed/replies', undefined))).status).toBe(401);
});

test('строка превью: первая непустая строка, длинная режется', () => {
  expect(peekLine('\n\n  # Заголовок  \nтекст')).toBe('Заголовок');
  expect(peekLine('   \n ')).toBeNull();
  const long = peekLine('а'.repeat(300))!;
  expect(long.length).toBe(140);
  expect(long.endsWith('...')).toBe(true);
});
