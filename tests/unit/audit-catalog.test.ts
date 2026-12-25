import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { AUDIT_ACTIONS } from '@/audit-registry';
import { AUDIT_GROUP_KEYS, auditActionGroups, auditGroupActions } from '@/modules/hdc/audit-groups';
import { AUDIT_OBJECT_TYPES, AUDIT_READ_ACTIONS } from '@/modules/hdc/pref';
import { SECTION_AUDIT_GROUP, SETTINGS_GROUPS } from '@/ui/shell/agent/settings-groups';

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

test('действия группы для отбора журнала совпадают с группами в списке действий (UX7, Н6)', () => {
  for (const group of auditActionGroups()) expect(auditGroupActions(group.key), group.key).toEqual(group.actions);
  for (const key of AUDIT_GROUP_KEYS) expect(auditGroupActions(key).every((action) => (AUDIT_ACTIONS as readonly string[]).includes(action)), key).toBe(true);
  expect(auditGroupActions('settings')).toEqual(expect.arrayContaining(['sla.policy_changed', 'sla.calendar_changed', 'sla.holidays_changed']));
});

test('у каждого раздела настроек, кроме самого журнала, есть непустая группа истории (UX7, Н6)', () => {
  const sections = SETTINGS_GROUPS.flatMap((group) => group.items.map((item) => item.key)).filter((key) => key !== 'audit');
  for (const section of sections) {
    const group = SECTION_AUDIT_GROUP[section];
    expect(group, section).toBeDefined();
    expect(auditGroupActions(group as (typeof AUDIT_GROUP_KEYS)[number]).length, section).toBeGreaterThan(0);
  }
  expect(SECTION_AUDIT_GROUP.audit).toBeUndefined();
  expect(SECTION_AUDIT_GROUP.sla).toBe('settings');
});
