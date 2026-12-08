import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { runCli } from '@/cli/commands';
import { MemoryTelegramBot, setTelegramBotForTests } from '@/modules/hdn/telegram';

function fakeIo() {
  const lines: string[] = [];
  const errors: string[] = [];
  return {
    lines,
    errors,
    io: {
      env: { HUB_URL: 'http://localhost:3000' } as Record<string, string | undefined>,
      out: (line: string) => void lines.push(line),
      err: (line: string) => void errors.push(line),
      readSecret: async () => {
        throw new Error('секрет не должен запрашиваться');
      },
    },
  };
}

test('секрет нельзя передать аргументом', async () => {
  for (const argv of [
    ['server:add', '--code', 'x', '--client-secret', 'abc'],
    ['server:add', '--code', 'x', '--client-secret=abc'],
  ]) {
    const { io, errors } = fakeIo();
    expect(await runCli(argv, io)).toBe(2);
    expect(errors.join('\n')).toContain('HUB_OAUTH_CLIENT_SECRET');
    expect(errors.join('\n')).not.toContain('abc');
  }
});

test('неизвестная команда, лишний ключ и нехватка аргументов дают код 2 и справку', async () => {
  for (const argv of [
    [],
    ['nope'],
    ['staff:create', '--email', 'a@smartup.example'],
    ['staff:create', '--email', 'a@smartup.example', '--name', 'A', '--role', 'care', '--extra', '1'],
    ['server:disable'],
    ['staff:reset'],
  ]) {
    const { io, errors } = fakeIo();
    expect(await runCli(argv, io), argv.join(' ')).toBe(2);
    expect(errors.join('\n')).toContain('hub <команда>');
  }
});

test('справка перечисляет все команды', async () => {
  const { io, lines } = fakeIo();
  expect(await runCli(['--help'], io)).toBe(0);
  for (const name of ['staff:create', 'staff:reset', 'server:add', 'server:list', 'server:disable', 'signatures:test']) expect(lines.join('\n')).toContain(name);
});

test('telephony:reconcile: в справке; окно --hours только от 1 до 24 часов, проверка до обращения к базе (веха C7, поток Д)', async () => {
  const help = fakeIo();
  expect(await runCli(['--help'], help.io)).toBe(0);
  expect(help.lines.join('\n')).toContain('telephony:reconcile [--hours <1-24>]');
  for (const hours of ['0', '25', '48', '1.5', 'x', '']) {
    const { io, errors } = fakeIo();
    expect(await runCli(['telephony:reconcile', '--hours', hours], io), hours).toBe(2);
    expect(errors.join('\n')).toContain('--hours');
  }
});

// --- Бот Telegram (задача 16) ---

afterEach(() => setTelegramBotForTests(null));

test('сведения о боте: включён и его имя', async () => {
  const bot = new MemoryTelegramBot();
  setTelegramBotForTests(bot);
  const { io, lines } = fakeIo();
  io.env = { HUB_URL: 'https://hub.smartup24.com', TELEGRAM_BOT_TOKEN: '1:t', TELEGRAM_WEBHOOK_SECRET: MemoryTelegramBot.SECRET };
  expect(await runCli(['telegram:info'], io)).toBe(0);
  expect(lines.at(-1)).toBe('Бот включён: @hub_test_bot');
});

test('без токена бота команда нового ключа вебхука отказывает и не обращается к Telegram (веха C2: прежней команды нет)', async () => {
  const bot = new MemoryTelegramBot();
  setTelegramBotForTests(bot);
  const { io, errors } = fakeIo();
  expect(await runCli(['telegram:connect'], io)).toBe(1);
  expect(errors.join('\n')).toContain('TELEGRAM_BOT_TOKEN');
  expect(bot.webhooks).toEqual([]);
  expect(await runCli(['telegram:set-webhook'], fakeIo().io)).toBe(2);
});

// --- Сигнатуры ошибок на корпусе (план M5, задача 8) ---

test('signatures:test: синтетический корпус каталога tests/fixtures/errors группируется по меткам, код 0', async () => {
  const { io, lines } = fakeIo();
  expect(await runCli(['signatures:test'], io)).toBe(0);
  const out = lines.join('\n');
  expect(out).toContain('Корпус tests/fixtures/errors: файлов 1, текстов 15.');
  expect(out).toContain('ORA-20001 | документ №<n> от <n>.<n> не найден');
  expect(out).toContain('Итог: текстов 15, групп 7, без сигнатуры 1.');
  expect(out).toContain('Метки и сигнатуры совпадают.');
});

test('signatures:test: распавшаяся и смешанная метки дают код 1 и названы в сводке; нет каталога: код 1', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'corpus-'));
  try {
    writeFileSync(join(dir, 'a.txt'), '[x] ORA-20001: Документ 1 не найден\n\n[x] ORA-20001: Период 1 закрыт\n\n[y] ORA-20001: Документ 2 не найден\n');
    const { io, lines } = fakeIo();
    expect(await runCli(['signatures:test', '--dir', dir], io)).toBe(1);
    expect(lines.join('\n')).toContain('Одна ошибка дала несколько сигнатур, метки: x.');
    expect(lines.join('\n')).toContain('Разные ошибки дали одну сигнатуру:');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  const { io, errors } = fakeIo();
  expect(await runCli(['signatures:test', '--dir', join(tmpdir(), 'нет-такого-каталога-corpus')], io)).toBe(1);
  expect(errors.join('\n')).toContain('Каталог не прочитан');
});

// Волна 7, T4 (FR-I18N-10): предварительный перевод файла нового языка на заглушке модели.
test('i18n:pretranslate: черновик нового языка с теми же ключами; существующий файл не перезаписывается', async () => {
  const { readFileSync } = await import('node:fs');
  const { setAiClientForTests } = await import('@/modules/hda/client');
  const { StubAiClient } = await import('@/modules/hda/client/stub');
  const dir = mkdtempSync(join(tmpdir(), 'hub-i18n-'));
  const out = join(dir, 'kk.draft.json');
  const stub = new StubAiClient();
  setAiClientForTests(stub);
  try {
    const { io, lines, errors } = fakeIo();
    expect(await runCli(['i18n:pretranslate', '--to', 'kk', '--name', 'казахский', '--out', out], io)).toBe(0);
    expect(errors).toEqual([]);
    const draft = JSON.parse(readFileSync(out, 'utf8')) as Record<string, unknown>;
    const source = JSON.parse(readFileSync('messages/ru.json', 'utf8')) as Record<string, unknown>;
    const keys = (tree: unknown, prefix = ''): string[] => (typeof tree === 'string' ? [prefix] : Object.entries(tree as Record<string, unknown>).flatMap(([key, value]) => keys(value, `${prefix}.${key}`)));
    expect(keys(draft)).toEqual(keys(source));
    expect(lines.join('\n')).toMatch(/Черновик языка kk: .*kk\.draft\.json\. Строк \d+, переведено \d+/);
    // В модель ушли только строки интерфейса: ни пути, ни переменных окружения, ни ключей строк с точками.
    const sent = stub.calls.map((call) => call.data).join('\n');
    expect(stub.calls.length).toBeGreaterThan(1);
    expect(sent).not.toMatch(/messages\/|DATABASE_URL|ENCRYPTION_KEY|agent\.ticket\.ai/);
    // Повтор без --force файл не трогает.
    const again = fakeIo();
    expect(await runCli(['i18n:pretranslate', '--to', 'kk', '--out', out], again.io)).toBe(1);
    expect(again.errors.join('\n')).toContain('--force');
    // Неверный код языка: отказ со справкой.
    expect(await runCli(['i18n:pretranslate', '--to', '../etc', '--out', out], fakeIo().io)).toBe(2);
    expect(await runCli(['i18n:pretranslate', '--to', 'ru', '--out', out], fakeIo().io)).toBe(2);
  } finally {
    setAiClientForTests();
    rmSync(dir, { recursive: true, force: true });
  }
});

// --- Перенос glossary.csv в глоссарий статей (веха K5, поток Б, задача 7; решение 0241) ---

test('kb:glossary-import: справка, обязательный файл, нечитаемый и неверный файл без обращения к базе', async () => {
  const help = fakeIo();
  expect(await runCli(['--help'], help.io)).toBe(0);
  expect(help.lines.join('\n')).toContain('kb:glossary-import --file <csv> [--dry-run]');
  // Без файла: код 2 и справка.
  const bare = fakeIo();
  expect(await runCli(['kb:glossary-import'], bare.io)).toBe(2);
  expect(bare.errors.join('\n')).toContain('hub <команда>');
  // Файла нет: код 1, база не нужна.
  const dir = mkdtempSync(join(tmpdir(), 'hub-glossary-'));
  try {
    const missing = fakeIo();
    expect(await runCli(['kb:glossary-import', '--file', join(dir, 'nope.csv')], missing.io)).toBe(1);
    expect(missing.errors.join('\n')).toContain('Файл не прочитан');
    // Неверный заголовок и незакрытая кавычка: код 1 с номером строки, до записи в базу.
    for (const [content, line] of [
      ['term,lang\nзаказ,ru\n', 1],
      ['ru,uz,en,note\nзаказ,buyurtma,order,"без конца\n', 2],
    ] as const) {
      const file = join(dir, `bad-${line}.csv`);
      writeFileSync(file, content);
      const bad = fakeIo();
      expect(await runCli(['kb:glossary-import', '--file', file, '--dry-run'], bad.io), content).toBe(1);
      expect(bad.errors.join('\n')).toContain(`строка ${line}`);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
