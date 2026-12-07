import { afterEach, beforeEach, expect, test } from 'vitest';
import type { SystemActor } from '@/db/with-actor';
import { setLogSinkForTests } from '@/lib/log';
import { handleMcpRequest } from '@/modules/hda/api/agent';
import { runFirstLine } from '@/modules/hda/first-line/run';
import { setAiClientForTests, StubAiClient } from '@/modules/hda/testing';
import { MemoryJobQueue, setJobQueueForTests } from '@/modules/hdc/testing';
import { createDraftArticle } from '@/modules/hdk/api/articles';
import { solutionEditorState } from '@/modules/hdk/api/editor';
import { publishSolution } from '@/modules/hdk/api/publish';
import { runIndexJob } from '@/modules/hdk/api/search-jobs';
import { setEmbedderForTests } from '@/modules/hdk/embeddings';
import { createStubEmbedder } from '@/modules/hdk/embeddings/stub';
import { createTicket } from '@/modules/hdt/api';
import { createMcpClient } from '../helpers/mcp-client';
import { seedAgentToken } from './helpers/agent';
import { clientCtx, staffCtx, staffWithRole } from './helpers/auth';
import { pools } from './helpers/db';
import { pbxAccount } from './helpers/recordings';
import { type Fixture, seedTwoOrgs } from './isolation/fixture';

// C-I8 (ТЗ 19.17 "Персональные данные и AI на этапе 3", 19.20; план C7, решение 9; ответ владельца 0272, п. 4;
// решение 0273): ни AI-сотрудник через сервер MCP, ни AI-помощник первой линии не получают текста расшифровки и
// машинного итога. Расшифровка лежит в своей таблице: в переписку обращения и внутренние заметки она не пишется.
// Перечень инструментов MCP проверяет tests/unit/hdh-transcript-ai-guard.test.ts.

const TEXT = 'РАСШИФРОВКА-ДЛЯ-AI-ЗАПРЕЩЕНА номер договора 4455';
const SUMMARY = 'ИТОГ-ДЛЯ-AI-ЗАПРЕЩЁН';
let f: Fixture;

beforeEach(async () => {
  setLogSinkForTests(() => undefined);
  f = await seedTwoOrgs();
});
afterEach(() => {
  setLogSinkForTests(null);
  setAiClientForTests();
  setJobQueueForTests(null);
  setEmbedderForTests(null);
});

/** Звонок обращения и голосовое вложение того же обращения с готовой расшифровкой и итогом. */
async function transcribed(ticketId: string, orgId: string, authorId: string): Promise<void> {
  const account = await pbxAccount();
  const [call] = (
    await pools.root.query(`insert into hdh_calls (account_id, external_call_id, direction, client_number, ticket_id, status, started_on, ended_on, duration_s) values ($1, 'ai-call', 'in', '+998901117777', $2, 'ended', now(), now(), 40) returning call_id`, [
      account.accountId,
      ticketId,
    ])
  ).rows;
  await pools.root.query(`insert into hdh_call_transcripts (call_id, provider, state, body, summary, delete_after) values ($1, 'memory', 'done', $2, $3, now() + interval '1 year')`, [call.call_id, TEXT, SUMMARY]);
  const [message] = (await pools.root.query(`insert into hdt_ticket_messages (org_id, ticket_id, author_id, author_type, body, source) values ($1, $2, $3, 'client', 'Голосовое сообщение', 'telegram') returning message_id`, [orgId, ticketId, authorId])).rows;
  const [att] = (
    await pools.root.query(
      `insert into hdt_attachments (org_id, ticket_id, message_id, uploader_id, storage_key, file_name, mime, size, scan_status) values ($1, $2, $3, $4, $5, 'voice-1.ogg', 'audio/ogg', 10, 'clean') returning attachment_id`,
      [orgId, ticketId, message.message_id, authorId, `files/${orgId}/voiceai`],
    )
  ).rows;
  await pools.root.query(`insert into hdh_call_transcripts (attachment_id, provider, state, body, summary, delete_after) values ($1, 'memory', 'done', $2, $3, now() + interval '1 year')`, [att.attachment_id, TEXT, SUMMARY]);
}

test('C-I8: get_ticket обращения со звонком и голосовым сообщением не содержит расшифровки и итога; выдуманный инструмент отклонён', async () => {
  await transcribed(f.tickets.aOrg.ticketId, f.orgA.orgId, f.aUser.userId);
  const token = await seedAgentToken({ tools: ['get_ticket', 'search_tickets'] });
  const client = createMcpClient({ token: token.value, ip: '10.0.3.12', send: (request) => handleMcpRequest(request) });
  const result = await client.callTool('get_ticket', { number: f.tickets.aOrg.number });
  const dump = JSON.stringify(result);
  expect(dump).toContain(String(f.tickets.aOrg.number));
  expect(dump).not.toContain('РАСШИФРОВКА-ДЛЯ-AI');
  expect(dump).not.toContain('ИТОГ-ДЛЯ-AI');
  for (const name of ['get_transcript', 'get_call_transcript', 'get_recording', 'list_calls']) {
    const denied = (await client.callTool(name, { number: f.tickets.aOrg.number })) as { isError?: boolean; content: { text: string }[] };
    expect(denied.isError, name).toBe(true);
    expect(JSON.stringify(denied)).not.toContain('РАСШИФРОВКА-ДЛЯ-AI');
  }
  // Сам актор agent таблиц расшифровок и записей не читает (C7-I1; строка изоляции agent: none).
  expect((await client.listTools()).map((tool) => tool.name).join(' ')).not.toMatch(/transcri|record|call/i);
});

test('C-I8: вход модели первой линии не содержит расшифровки и итога голосового сообщения обращения', async () => {
  setJobQueueForTests(new MemoryJobQueue());
  setEmbedderForTests(createStubEmbedder());
  const stub = new StubAiClient();
  setAiClientForTests(stub);
  await pools.root.query(`insert into hdc_settings (code, value) values ('ai.enabled', 'true'::jsonb), ('kb.allowed_domains', '["smartup.uz"]'::jsonb) on conflict (code) do update set value = excluded.value`);
  const moduleId = (await pools.root.query(`insert into hdr_product_modules (code, name) values ('tr-ai-${Date.now()}', '{"ru": "Заказы"}') returning module_id`)).rows[0].module_id as string;
  // Решение, которое найдёт первая линия: модель вызывается с данными обращения.
  let serial = 0;
  const p = (text: string) => ({ type: 'paragraph' as const, attrs: { id: `tr${String(++serial).padStart(10, '0')}` }, content: [{ type: 'text' as const, text }] });
  const created = await createDraftArticle(staffCtx(f.l1), {
    summary: 'Ответ в одном предложении.',
    locale: 'ru',
    title: 'Заказ не сохраняется: нет остатка на складе',
    audience: 'clients',
    moduleId,
    doc: { version: 1, blocks: [p('При сохранении заказа выходит ошибка о нехватке остатка на складе'), { type: 'step' as const, attrs: { id: `tr${String(++serial).padStart(10, '0')}` }, content: [p('Откройте Склад')] }] },
  });
  const state = await solutionEditorState(staffCtx(f.l1), { number: created.number });
  await publishSolution(staffCtx(await staffWithRole('agent_l2')), { number: created.number, locale: 'ru', versionId: state!.current.versionId, revision: state!.current.revision, confirmFindings: false });
  await runIndexJob({ type: 'system', job: 'kb.index' }, { articleId: created.articleId });
  const { number } = await createTicket(await clientCtx(f.aUser), { description: 'При сохранении заказа ошибка: нет остатка на складе', type: 'bug', impact: 'minor', locale: 'ru' });
  const ticketId = (await pools.root.query(`select ticket_id from hdt_tickets where number = $1`, [number])).rows[0].ticket_id as string;
  await transcribed(ticketId, f.orgA.orgId, f.aUser.userId);
  const SYSTEM: SystemActor = { type: 'system', job: 'ai.first_line' };
  await runFirstLine(SYSTEM, ticketId);
  expect(stub.calls.length).toBeGreaterThan(0);
  for (const call of stub.calls) {
    expect(call.data).not.toContain('РАСШИФРОВКА-ДЛЯ-AI');
    expect(call.data).not.toContain('ИТОГ-ДЛЯ-AI');
    expect(call.system).not.toContain('РАСШИФРОВКА-ДЛЯ-AI');
  }
});
