import { createHash, randomUUID } from 'node:crypto';
import { channel } from 'node:diagnostics_channel';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { createWidgetTrace } from '@/app/api/suggest/trace';

const local = {
  PERF_SUGGEST_DETAILS: '1', HUB_URL: 'http://localhost:3100', HUB_TEST_CHANNEL: '1', AI_STUB: '1',
  DATABASE_URL_APP: 'postgres://hub_app@127.0.0.1:5432/hub_e2e', MAIL_TRANSPORT: 'file',
};

test('трассировку нельзя включить у обычного приложения или на внешнем стенде', () => {
  for (const changed of [
    { PERF_SUGGEST_DETAILS: '0' }, { HUB_TEST_CHANNEL: '0' }, { AI_STUB: '0' },
    { MAIL_TRANSPORT: 'resend' }, { HUB_URL: 'https://staging.example.test' },
    { DATABASE_URL_APP: 'postgres://hub_app@db:5432/hub_e2e' },
    { DATABASE_URL_APP: 'postgres://hub_app@127.0.0.1:5432/hub' },
  ]) {
    expect(createWidgetTrace({ ...local, MAIL_FILE_DIR: join(tmpdir(), 'mail'), ...changed })).toBeNull();
  }
});

test('встречные вызовы связываются по хешу формы, без примесей, содержимого запроса и метрик в HTTP', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'srch1-trace-'));
  try {
    const trace = createWidgetTrace({ ...local, MAIL_FILE_DIR: join(dir, 'mail') })!;
    const sessions = [randomUUID(), randomUUID()];
    const marker = 'закрытое значение';
    const responses = await Promise.all(sessions.map((sessionId, i) => trace(async identify => {
      channel('hdu.embed.stage').publish({ stage: 'authorize', ms: i + 1 });
      await Promise.resolve();
      channel('hdk.suggest.stage').publish({ stage: marker, ms: 10 });
      channel('hdk.suggest.stage').publish({ stage: 'rateLimits', ms: i + 2, text: marker });
      channel('hdk.suggest.stage').publish({ stage: 'hybridSearchTx', ms: i + 3 });
      channel('hdk.suggest.stage').publish({ stage: 'noteSuggestOutcome', ms: i + 4 });
      identify({ sessionId, text: marker });
      return Response.json({ limited: false, items: [] });
    })));
    for (const response of responses) {
      expect([...response.headers.keys()]).toEqual(['content-type']);
      expect(await response.json()).toEqual({ limited: false, items: [] });
    }
    const text = readFileSync(join(dir, 'srch1-http.jsonl'), 'utf8');
    for (const secret of [...sessions, marker]) expect(text).not.toContain(secret);
    const rows = text.trim().split('\n').map(line => JSON.parse(line));
    expect(rows).toHaveLength(2);
    sessions.forEach((session, i) => expect(rows).toContainEqual({
      id: createHash('sha256').update(session).digest('hex'),
      stages: { authorize: i + 1, rateLimits: i + 2, hybridSearchTx: i + 3, noteSuggestOutcome: i + 4 },
    }));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
