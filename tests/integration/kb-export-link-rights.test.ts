import { expect, test } from 'vitest';
import { env } from '@/env';
import { exportSource } from '@/modules/hdk/core/export-source';
import { serializeTransferMarkdown } from '@/modules/hdk/transfer/markdown';
import { publicArticlePath } from '@/modules/hdk/urls';
import { article, docWith, readerStaff, slugOf } from './helpers/kb-reader';
import { seedTwoOrgs } from './isolation/fixture';

test('обычные ссылки в выгрузке указывают только на видимые читателю статьи', async () => {
  const fixture = await seedTwoOrgs();
  const staff = await readerStaff();
  const visible = await article(staff, { title: 'Как открыть заказ', audience: 'public' });
  const closed = await article(staff, { title: 'Закрытая памятка', audience: 'internal' });
  const published = await article(staff, {
    title: 'Проверка заказа',
    audience: 'clients',
    doc: {
      version: 1,
      blocks: [...docWith().blocks, {
        type: 'paragraph',
        attrs: { id: 'linked-text' },
        content: [
          { type: 'text', text: 'Памятка ', marks: [{ type: 'link', attrs: { href: '/ru/agent/solutions/' + closed.number } }] },
          { type: 'text', text: 'заказ ', marks: [{ type: 'link', attrs: { href: '/ru/help/a/' + visible.number + '-old' } }] },
          { type: 'text', text: 'архив ', marks: [{ type: 'link', attrs: { href: '/ru/kb/a/' + closed.number + '-confidential/print' } }] },
        ],
      }],
    },
  });
  const target = { target: 'article', targetNumber: published.number, locale: 'ru' } as const;
  const source = await exportSource(fixture.aUser.actor, target);
  expect(source).not.toBeNull();
  const client = new TextDecoder().decode(serializeTransferMarkdown(source!.model));
  expect(client).toContain('Памятка');
  expect(client).toContain('архив');
  expect(client).not.toContain('confidential');
  expect(client).not.toContain('/agent/solutions/');
  expect(client).toContain(env.HUB_URL + publicArticlePath('ru', visible.number, (await slugOf(visible.articleId))!));
  const own = await exportSource(staff.admin.actor, target);
  expect(own).not.toBeNull();
  const internal = new TextDecoder().decode(serializeTransferMarkdown(own!.model));
  expect(internal).toContain(env.HUB_URL + '/ru/agent/solutions/' + closed.number);
});
