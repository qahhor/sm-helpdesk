import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { auditActionGroups } from '@/app/[locale]/(agent)/agent/settings/audit/groups';
import { AUDIT_ACTIONS, AUDIT_OBJECT_TYPES, AUDIT_READ_ACTIONS } from '@/modules/hdc/pref';

// Аудит удобства 06.12.2026, А1, А2, А5: экран журнала знал 25 видов объектов из примерно 60, действия шли списком из
// 268 пунктов без групп, чтения (просмотр обращения, скачивание вложения) смешивались с изменениями.

const messages = (locale: string) => JSON.parse(readFileSync(`messages/${locale}.json`, 'utf8')).agent.settings.audit;

test('у каждого вида объекта журнала есть подпись на трёх языках', () => {
  for (const locale of ['ru', 'uz', 'en']) {
    const types = messages(locale).objectTypes as Record<string, string>;
    const missing = AUDIT_OBJECT_TYPES.filter((type) => !types[type]);
    expect(missing, locale).toEqual([]);
  }
});

test('каждое действие попадает ровно в одну группу, и у группы есть подпись', () => {
  const groups = auditActionGroups();
  const listed = groups.flatMap((group) => group.actions);
  expect([...listed].sort()).toEqual([...AUDIT_ACTIONS].sort());
  expect(groups.find((group) => group.key === 'other')).toBeUndefined();
  for (const locale of ['ru', 'uz', 'en']) {
    const labels = messages(locale).actionGroups as Record<string, string>;
    expect(groups.filter((group) => !labels[group.key]).map((group) => group.key), locale).toEqual([]);
  }
});

test('чтения - это действия журнала', () => {
  expect(AUDIT_READ_ACTIONS.every((action) => (AUDIT_ACTIONS as readonly string[]).includes(action))).toBe(true);
  expect(AUDIT_READ_ACTIONS).toEqual(expect.arrayContaining(['ticket.viewed_by_staff', 'attachment.downloaded_by_staff']));
});
