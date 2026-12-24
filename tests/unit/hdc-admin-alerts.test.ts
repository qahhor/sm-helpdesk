import { expect, test } from 'vitest';
import { adminAlertOf } from '@/modules/hdc/admin-alerts';

// Закрытый список действий администратора с немедленным сигналом (план HDC2, 0.2; решение 0656).

const alerted = (action: string, extra: Record<string, unknown> = {}) => adminAlertOf({ action, objectType: 'staff', ...extra } as never) !== null;

test('роль: сигнал при выдаче и снятии роли администратора, остальные смены молчат', () => {
  expect(alerted('staff.role_changed', { diff: { from: 'care', to: 'admin' } })).toBe(true);
  expect(alerted('staff.role_changed', { diff: { from: 'admin', to: 'care' } })).toBe(true);
  expect(alerted('staff.role_changed', { diff: { from: 'agent_l1', to: 'agent_l2' } })).toBe(false);
  // Смена только признака руководителя у администратора роль не меняет.
  expect(alerted('staff.role_changed', { diff: { from: 'admin', to: 'admin', isLead: true } })).toBe(false);
  expect(alerted('staff.invited', { diff: { role: 'admin' } })).toBe(true);
  expect(alerted('staff.invited', { diff: { role: 'care' } })).toBe(false);
});

test('доступ, выгрузка журнала, токены, вебхуки, серверы и получатели дают сигнал', () => {
  for (const action of [
    'staff.state_changed', 'staff.reset', 'audit.exported', 'agent.token_issued', 'agent.token_revoked', 'webhook.created', 'webhook.secret_rotated',
    'server.added', 'server.updated', 'server.disabled', 'session.revoked_bulk', 'settings.oncall_changed', 'settings.oncall_bot_replaced',
    'channel.recording_changed', 'channel.transcription_changed', 'channel.voice_auto_changed',
  ])
    expect(alerted(action), action).toBe(true);
});

test('обычная работа и просмотры сигнала не дают', () => {
  for (const action of ['staff.signed_in', 'staff.password_changed', 'staff.away_changed', 'ticket.status_changed', 'agent.tool_called', 'webhook.test_sent', 'agent.run_token_issued'])
    expect(alerted(action), action).toBe(false);
});

test('настройка: сигнал только у чувствительных функций', () => {
  const setting = (code: string) => alerted('settings.changed', { objectType: 'setting', objectId: code, diff: { code, from: false, to: true } });
  for (const code of ['staff.second_factor', 'ai.enabled', 'kb.answer_enabled', 'retention.tickets_enabled', 'hrm.kpi_export_enabled', 'cc1.dial']) expect(setting(code), code).toBe(true);
  for (const code of ['ideas.vote_mode', 'chat.wait_game', 'ai.cutoff', 'sla.callback_minutes']) expect(setting(code), code).toBe(false);
});

test('в сигнал идут только простые значения: списки и объекты остаются в журнале', () => {
  expect(adminAlertOf({ action: 'staff.state_changed', objectType: 'staff', objectId: 'u1', diff: { from: 'active', to: 'passive' } })).toEqual({
    action: 'staff.state_changed', objectType: 'staff', objectId: 'u1', name: null, from: 'active', to: 'passive',
  });
  expect(adminAlertOf({ action: 'agent.token_issued', objectType: 'agent_token', objectId: 't1', diff: { name: 'Hermes', tools: ['a', 'b'] } })).toEqual({
    action: 'agent.token_issued', objectType: 'agent_token', objectId: 't1', name: 'Hermes', from: null, to: null,
  });
  expect(adminAlertOf({ action: 'channel.recording_changed', objectType: 'setting', objectId: 'telephony.recording', diff: { on: true } })).toMatchObject({ from: null, to: 'true' });
});
