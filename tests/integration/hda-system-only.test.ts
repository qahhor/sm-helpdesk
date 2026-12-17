import { afterEach, beforeEach, expect, test } from 'vitest';
import type { SystemActor } from '@/db/with-actor';
import { requestSolutionDraft } from '@/modules/hda/api/draft';
import { requestArticleDraft } from '@/modules/hda/api/kb-draft';
import { releaseWording } from '@/modules/hda/api/release-wording';
import { requestExplanationDraft, requestIdeaTranslation, requestPublicTextTranslation, requestTranslation } from '@/modules/hda/api/translate';
import { setAiClientForTests, StubAiClient } from '@/modules/hda/testing';
import { type Fixture, seedTwoOrgs } from './isolation/fixture';

// Задачи модели только от имени системы (разбор модуля hda, план MR3, задача М; решение 0360). Тип SystemActor
// проверяет компилятор, но актор приходит из задачи очереди: проверка во время работы, как у первой линии. Чужой актор
// бросает ошибку до вызова модели.

let f: Fixture;
let stub: StubAiClient;

beforeEach(async () => {
  f = await seedTwoOrgs();
  stub = new StubAiClient();
  setAiClientForTests(stub);
});
afterEach(() => setAiClientForTests());

test('MR3 М: черновики, переводы и подписи релиза бросают ошибку для актора не системы, модель не вызывается', async () => {
  const staff = f.l1.actor as unknown as SystemActor;
  const id = f.tickets.aOrg.ticketId;
  const calls: (() => Promise<unknown>)[] = [
    () => requestSolutionDraft(staff, { ticketId: id, locale: 'ru', articleId: id }),
    () => requestArticleDraft(staff, { articleId: id, type: 'faq', locale: 'ru', source: { kind: 'tickets', ticketIds: [id, id] } }),
    () => releaseWording(staff, id, 'ru'),
    () => requestTranslation(staff, { articleId: id, from: 'ru', to: 'en', segments: [] }),
    () => requestIdeaTranslation(staff, { ideaId: id, orgId: f.orgA.orgId, from: 'ru', to: 'en', title: 'Идея', body: 'Текст', profile: { name: 'Орг', inn: null, isAiEnabled: true, people: [], memberNames: [], channelNames: [], staffNames: [] }, authorName: 'Автор' }),
    () => requestExplanationDraft(staff, { from: 'ru', to: 'en', text: 'Текст' }),
    () => requestPublicTextTranslation(staff, { purpose: 'problem_translation', refId: id, from: 'ru', to: 'en', title: 'Заголовок', body: 'Текст' }),
  ];
  // Один вид отказа для не-системного актора (HDA2, К10): HdaError forbidden из guards.ts.
  for (const call of calls) await expect(call()).rejects.toMatchObject({ name: 'HdaError', code: 'forbidden' });
  expect(stub.calls).toHaveLength(0);
});
