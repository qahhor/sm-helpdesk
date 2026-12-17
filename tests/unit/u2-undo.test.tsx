import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

// Веха U2, шаг U2-4в (docs/archive/plans/U2.md; решение 0384): "Отменить" 8 с у смены статуса обращения. Владелец выбрал
// 12.12 задержку перед отправкой: действие уходит на сервер через 8 с, "Отменить" в это время ничего не отправляет,
// поэтому клиент не получает уведомление о статусе, которого не было.

const dir = 'src/app/[locale]/(agent)/agent/tickets/[number]';
const { deferAction, UNDO_DELAY_MS } = await import('@/app/[locale]/(agent)/agent/tickets/[number]/deferred-action');
const { PendingNotice } = await import('@/app/[locale]/(agent)/agent/tickets/[number]/TicketActionForm');

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

test('задержка 8 с: действие уходит один раз по истечении срока', () => {
  expect(UNDO_DELAY_MS).toBe(8_000);
  const run = vi.fn();
  const deferred = deferAction(run);
  vi.advanceTimersByTime(7_999);
  expect(run).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(run).toHaveBeenCalledTimes(1);
  deferred.flush();
  vi.advanceTimersByTime(10_000);
  expect(run).toHaveBeenCalledTimes(1);
});

test('"Отменить": действие не уходит вовсе, в том числе при уходе со страницы после отмены', () => {
  const run = vi.fn();
  const deferred = deferAction(run);
  vi.advanceTimersByTime(3_000);
  deferred.cancel();
  deferred.flush();
  vi.advanceTimersByTime(10_000);
  expect(run).not.toHaveBeenCalled();
});

test('уход со страницы или "Применить сейчас": действие уходит сразу и один раз', () => {
  const run = vi.fn();
  const deferred = deferAction(run);
  deferred.flush();
  expect(run).toHaveBeenCalledTimes(1);
  deferred.cancel();
  vi.advanceTimersByTime(10_000);
  expect(run).toHaveBeenCalledTimes(1);
});

test('сообщение ожидания: текст, "Отменить" и "Применить сейчас", вежливая живая область', () => {
  const out = renderToStaticMarkup(
    <PendingNotice text="Статус изменится на «Решено» через 8 с." undo="Отменить" now="Применить сейчас" onUndo={() => undefined} onNow={() => undefined} />,
  );
  expect(out).toContain('data-pending-action=""');
  expect(out).toContain('role="status"');
  expect(out).toContain('Статус изменится на «Решено» через 8 с.');
  expect(out).toMatch(/<button[^>]*>Отменить<\/button>/);
  expect(out).toMatch(/<button[^>]*>Применить сейчас<\/button>/);
});

test('смена статуса и "Решено" отложены, "Взять себе" уходит сразу', () => {
  const header = readFileSync(`${dir}/TicketHeaderActions.tsx`, 'utf8');
  expect(header.match(/<TicketActionForm action=\{statusAction\}[^>]*deferred/g)?.length).toBe(2);
  expect(header).toMatch(/<TicketActionForm action=\{takeAction\}>/);
});

test('подписи ожидания на трёх языках', () => {
  for (const locale of ['ru', 'en', 'uz']) {
    const pending = JSON.parse(readFileSync(`messages/${locale}.json`, 'utf8')).agent.ticket.controls.pending;
    expect(pending?.status && pending?.undo && pending?.now && pending?.undone, locale).toBeTruthy();
    expect(pending.status, locale).toContain('{status}');
    expect(pending.status, locale).toContain('{seconds}');
  }
});

test('команда палитры "Сменить статус" тоже отложена', () => {
  const keys = readFileSync(`${dir}/TicketKeys.tsx`, 'utf8');
  expect(keys).toMatch(/deferStatus\(\(\) => void statusAction\(/);
});
