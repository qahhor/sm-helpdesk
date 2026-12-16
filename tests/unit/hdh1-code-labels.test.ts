import { createTranslator } from 'next-intl';
import { expect, test } from 'vitest';
import { THREAD_STATUSES } from '@/modules/hdh/pref';
import { type CodeTranslator, codeLabel, TRANSCRIBER_PROVIDERS, WA_TEMPLATE_STATUSES } from '@/ui/agent/code-label';
import en from '../../messages/en.json';
import ru from '../../messages/ru.json';
import uz from '../../messages/uz.json';

// План HDH1, часть З (Д2): статусы шаблонов Meta, сервисы расшифровки и состояния групп показываются переводом на
// языке экрана; неизвестный код - общей подписью, а не самим кодом.

const LOCALES = [
  ['ru', ru],
  ['uz', uz],
  ['en', en],
] as const;

const GROUPS = [
  ['agent.settings.channels.whatsapp.templates.statuses', WA_TEMPLATE_STATUSES.map((code) => code.toUpperCase())],
  ['agent.metrics.channelReport.transcriptQuality.providers', TRANSCRIBER_PROVIDERS],
  ['agent.clientCard.org.groupStates', THREAD_STATUSES],
] as const;

test.each(LOCALES)('%s: известные коды переводятся, неизвестный код общей подписью', (locale, messages) => {
  const failures: string[] = [];
  const t = createTranslator({ locale, messages, onError: (error) => failures.push(error.message) }) as unknown as CodeTranslator;
  for (const [prefix, codes] of GROUPS) {
    const unknown = t(`${prefix}.unknown`);
    expect(unknown, prefix).toBeTruthy();
    for (const code of codes) {
      const label = codeLabel(t, prefix, code);
      expect(label, `${prefix} ${code}`).not.toBe(unknown);
      // Своя подпись у каждого кода (английское слово может совпасть с кодом, поэтому сравнение по ключу).
      expect(t.has(`${prefix}.${code.toLowerCase()}`), `${prefix} ${code}`).toBe(true);
      expect(label, `${prefix} ${code}`).not.toBe(code);
    }
    for (const code of ['NO_SUCH_STATUS', 'whisper', '', null, undefined]) expect(codeLabel(t, prefix, code), `${prefix} ${String(code)}`).toBe(unknown);
  }
  expect(failures).toEqual([]);
});

test('ru: статусы Meta заглавными буквами и коды сервисов', () => {
  const t = createTranslator({ locale: 'ru', messages: ru }) as unknown as CodeTranslator;
  expect(codeLabel(t, 'agent.settings.channels.whatsapp.templates.statuses', 'PENDING')).toBe('на проверке в Meta');
  expect(codeLabel(t, 'agent.settings.channels.whatsapp.templates.statuses', 'REJECTED')).toBe('отклонён');
  expect(codeLabel(t, 'agent.metrics.channelReport.transcriptQuality.providers', 'tinyasr')).toBe('Сервер портала');
  expect(codeLabel(t, 'agent.settings.channels.whatsapp.categories', 'MARKETING')).toBe('маркетинг');
  expect(codeLabel(t, 'agent.settings.channels.whatsapp.categories', 'SOMETHING_NEW')).toBe('без категории');
});

// Д1, Д2: тексты администратора без имён переменных окружения и команд консоли.
test.each(LOCALES)('%s: тексты каналов без переменных окружения и команд', (_locale, messages) => {
  const channels = JSON.stringify(messages.agent.settings.channels);
  expect(channels).not.toMatch(/[A-Z]{3,}_[A-Z_]{3,}/);
  expect(channels).not.toMatch(/hub telegram:poll/);
  expect(channels).not.toMatch(/\(Gemini\)/);
});
