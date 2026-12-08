import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { GROUP_ERRORS, groupErrorOutcome } from '@/app/[locale]/(agent)/agent/settings/channels/group-outcome';

// Итог действия с группой Telegram на экране каналов (веха CA, CH-55; проверка 08.12.2026): Telegram не ответил на
// getChatMember при привязке - своё объяснение "повторите позже", а не "группа уже привязана или бот удалён".

test('telegram_unavailable при привязке группы даёт отдельный итог с текстом на трёх языках', () => {
  expect(groupErrorOutcome('telegram_unavailable')).toBe('group_telegram_unavailable');
  expect(groupErrorOutcome('forbidden')).toBe('group_forbidden');
  expect(groupErrorOutcome('group_bot_admin')).toBe('group_bot_admin');
  expect(groupErrorOutcome('group_unavailable')).toBe('group_unavailable');
  expect(groupErrorOutcome('invalid_input')).toBe('group_unavailable');
  for (const code of GROUP_ERRORS) {
    for (const locale of ['ru', 'en', 'uz']) {
      const messages = JSON.parse(readFileSync(`messages/${locale}.json`, 'utf8'));
      expect(messages.agent.settings.channels.groups.errors[code], `${locale}: ${code}`).toEqual(expect.any(String));
    }
  }
});

test('пометки ежедневной проверки бота постоянные: без живой области (role="alert" при каждом открытии не объявляется)', () => {
  const source = readFileSync('src/app/[locale]/(agent)/agent/settings/channels/GroupsSection.tsx', 'utf8');
  const marks = [...source.matchAll(/<Alert [^>]*>\s*\{p\('(accountOff|groupsAdmin)'/g)].map((m) => m[0]);
  expect(marks).toHaveLength(2);
  for (const mark of marks) expect(mark).toContain('live={false}');
});
