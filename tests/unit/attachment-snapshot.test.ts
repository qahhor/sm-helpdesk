import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test as anyTest } from 'vitest';

const test = anyTest.skipIf(process.platform === 'win32');
const script = join(process.cwd(), 'scripts/ops/attachment-snapshot.sh');

test('сбой после получения описи сохраняет те же байты для повтора, сборщик не получает ключи', () => {
  const root = mkdtempSync(join(tmpdir(), 'rdy1-collect-'));
  const get = join(root, 'collect');
  const file = (name: string) => join(root, 'state', name);
  try {
    writeFileSync(get, `#!/bin/sh
[ -z "$FILES_VAULT_SECRET_ACCESS_KEY" ] || exit 6
echo next >> "${root}/calls"
echo sample
`, { mode: 0o700 });
    writeFileSync(join(root, 'node'), `#!/bin/sh
if [ "$2" = receipt-number ]; then
  case "$(cat "$3")" in receipt1) echo 1;;receipt2) echo 2;;*) exit 1;;esac
  exit 0
fi
if [ "$2" = validate ]; then [ "$(cat "$3")" = sample ]; exit $?; fi
[ "$2" = capture ] && [ "$(cat "$3")" = sample ] || exit 1
if [ "$BROKEN" = 1 ]; then echo partial; exit 11; fi
if [ "$BROKEN" = 2 ]; then echo unexpected; exit 0; fi
if [ "$4" = first ]; then echo receipt1; else echo receipt2; fi
`, { mode: 0o700 });
    const run = (broken = '0') => spawnSync('bash', [script], { encoding: 'utf8', env: {
      ...process.env, PATH: root + ':' + process.env.PATH, FILES_STATE: file(''), FILES_COLLECT: get,
      FILES_VAULT_SECRET_ACCESS_KEY: 'synthetic', BROKEN: broken,
    } });
    expect(run('1').status).not.toBe(0);
    expect(existsSync(file('head.json'))).toBe(false);
    expect(readFileSync(file('pending.json'), 'utf8')).toBe('sample\n');
    expect(run().status).toBe(0);
    expect(readFileSync(file('head.json'), 'utf8')).toBe('receipt1\n');
    expect(statSync(file('head.json')).mode & 0o777).toBe(0o600);
    expect(readFileSync(join(root, 'calls'), 'utf8')).toBe('next\n');
    expect(run('2').status).not.toBe(0);
    expect(readFileSync(file('head.json'), 'utf8')).toBe('receipt1\n');
    expect(existsSync(file('pending.json'))).toBe(true);
    expect(readFileSync(file('receipts/1.json'), 'utf8')).toBe('receipt1\n');
    writeFileSync(file('receipts/2.json'), 'conflict\n', { mode: 0o600 });
    expect(run().status).not.toBe(0);
    expect(readFileSync(file('head.json'), 'utf8')).toBe('receipt1\n');
    expect(readFileSync(file('receipts/2.json'), 'utf8')).toBe('conflict\n');
    writeFileSync(file('receipts/2.json'), 'receipt2\n');
    expect(run().status).toBe(0);
    expect(readFileSync(file('receipts/1.json'), 'utf8')).toBe('receipt1\n');
    expect(readFileSync(file('receipts/2.json'), 'utf8')).toBe('receipt2\n');
    expect(readFileSync(file('head.json'), 'utf8')).toBe('receipt2\n');
    writeFileSync(get, '#!/bin/sh\necho partial; exit 1\n');
    expect(run().status).not.toBe(0);
    expect(existsSync(file('pending.json'))).toBe(false);
    expect(readFileSync(file('head.json'), 'utf8')).toBe('receipt2\n');
    writeFileSync(get, '#!/bin/sh\necho partial; exit 0\n');
    expect(run().status).not.toBe(0);
    expect(existsSync(file('pending.json'))).toBe(false);
    expect(readFileSync(file('head.json'), 'utf8')).toBe('receipt2\n');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
