import { expect, test, vi } from 'vitest';

vi.mock('server-only', () => ({}));

const { JOB_NAMES, SINGLETON_FIELDS, singletonKeyOf } = await import('@/modules/hdc/jobs');

// Ключ одиночки задачи (план HDC1, шаг 7; разбор hdc К3): поле ключа задано таблицей для каждой задачи, а не угадывается
// по первому строковому полю данных. Снимок: те же ключи, что давал прежний код на данных из вызовов enqueue в коде.

const SNAPSHOT: [name: string, data: Record<string, string>, key: string | undefined][] = [
  ['kb.quality', { versionId: 'v', reportId: 'r' }, 'v'],
  ['kb.links', { versionId: 'v' }, 'v'],
  ['attachment.scan', { attachmentId: 'a' }, 'a'],
  ['ideas.scan', { attachmentId: 'a' }, 'a'],
  ['channel.inbound', { inboundId: 'i' }, 'i'],
  ['email.inbound', { inboundId: 'i' }, 'i'],
  ['kb.scan', { fileId: 'f' }, 'f'],
  ['kb.index', { articleId: 'a' }, 'a'],
  ['kb.draft', { articleId: 'a' }, 'a'],
  ['kb.translate', { articleId: 'a', locale: 'uz' }, 'a'],
  ['kb.article_draft', { articleId: 'a', sourceKind: 'idea' }, 'a'],
  ['ideas.index', { ideaId: 'i' }, 'i'],
  ['ideas.translate', { ideaId: 'i' }, 'i'],
  ['ai.message_translation', { translationId: 't' }, 't'],
  ['ai.reply_translation', { translationId: 't' }, 't'],
  ['ai.thanks', { messageId: 'm' }, 'm'],
  ['problems.broadcast', { broadcastId: 'b' }, 'b'],
  ['ai.first_line', { ticketId: 't' }, 't'],
  ['ai.triage', { ticketId: 't' }, 't'],
  ['channel.transcribe', { transcriptId: 't' }, 't'],
  // HDA1 (решение 0564): сводка на строку, кандидат на обращение.
  ['ai.ticket_summary', { summaryId: 's' }, 's'],
  ['ai.candidate', { ticketId: 't' }, 't'],
  // Без ключа: одинаковые задачи этих видов не сливаются.
  ['ai.watchdog', { ticketId: 't' }, undefined],
  ['ai.free_answer', { ticketId: 't', locale: 'ru', articles: '' }, undefined],
  ['announcements.translate', { announcementId: 'a', locale: 'uz' }, undefined],
  ['problems.translate', { broadcastId: 'b', locale: 'uz' }, undefined],
  ['kb.ocr', { mediaId: 'm' }, undefined],
  ['kb.answer', { answerId: 'a' }, undefined],
  ['kb.release_draft', { jobId: 'j' }, undefined],
  ['automation.process', {}, undefined],
];

test.each(SNAPSHOT)('%s: ключ одиночки как у прежнего кода', (name, data, key) => {
  expect(singletonKeyOf(name as never, data)).toBe(key);
});

test('новое поле в данных не меняет ключ: у первой линии ключ обращение, а не сообщение', () => {
  expect(singletonKeyOf('ai.first_line', { ticketId: 't', messageId: 'm' })).toBe('t');
  expect(singletonKeyOf('kb.index', { articleId: 'a', attachmentId: 'x' })).toBe('a');
  expect(singletonKeyOf('ai.watchdog', { ticketId: 't', messageId: 'm' })).toBeUndefined();
});

test('поле ключа без строкового значения: задача без ключа', () => {
  expect(singletonKeyOf('kb.index', { articleId: null })).toBeUndefined();
  expect(singletonKeyOf('kb.index', {})).toBeUndefined();
});

test('у каждой задачи с ключом задача есть в перечне JOB_NAMES', () => {
  for (const name of Object.keys(SINGLETON_FIELDS)) expect(JOB_NAMES as readonly string[]).toContain(name);
});
