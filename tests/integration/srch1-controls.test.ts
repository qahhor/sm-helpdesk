import { sql } from 'drizzle-orm';
import { expect, test } from 'vitest';
import { searchText } from '@/db/search';
import { withActor } from '@/db/with-actor';
import { searchRows, type SearchProfile } from '@/lib/search';
import { seedTwoOrgs } from './isolation/fixture';

// Отдельно от исходных 180 примеров. Ожидаемые номера строк заданы вручную.
const controls: [SearchProfile, string, string[], number[]][] = [
  ['text', 'счёт не оплачен', ['Счёт оплачен', 'Счёт не оплачен'], [2]],
  ['text', 'invoice not posted', ['Invoice posted', 'Invoice not posted'], [2]],
  ['text', 'отмена отгрузки', ['Отмена брони', 'Создание отгрузки'], []],
  ['text', 'перевдо', ['Перевод', 'Отмена'], [1]],
  ['text', 'gthtdjl', ['Перевод', 'Отмена'], [1]],
  ['text', 'õtkazma', ['ўтказма', 'юклама'], [1]],
  ['text', 'o‘tkazma', ['ўтказма', 'юклама'], [1]],
  ['text', 'платёж 0037', ['Платёж 37', 'Платёж 0037', 'Платёж 0038'], [2]],
  ['literal', 'SC-0017', ['SC-017', 'SC-0017', 'SC-0018'], [2]],
  ['literal', 'AC-0005', ['AC-005', 'AC-5', 'AC-0006'], []],
  ['literal', 'gthtdjl', ['Перевод'], []],
  ['literal', 'bill@demo.invalid', ['bil@demo.invalid', 'bill@demo.invalid'], [2]],
  ['name', 'Rabin', ['Rabin', 'Rubina'], [1, 2]],
  ['name', 'Rabin', ['Rubina', 'Rabin'], [2, 1]],
  ['name', 'Rabin Trade', ['Rubina Trade', 'Rabin Trade', 'Rabin Service'], [2, 1]],
  ['literal', 'Rabin Trade', ['Rubina Trade', 'Rabin Trade'], [2]],
  ['text', 'Rabin', ['Rabin', 'Rubina'], [1]],
  ['literal', 'Rabin', ['Rabin', 'Rubina'], [1]],
];

test('дополнительный контроль подбора в списке и SQL, включая границу фонетики и точные реквизиты', async () => {
  const { l1 } = await seedTwoOrgs();
  await withActor(l1.actor, async tx => {
    for (const [profile, query, labels, expected] of controls) {
      const rows = labels.map((label, i) => ({ label, id: i + 1 }));
      const local = searchRows(rows, query, row => row.label, profile);
      expect(local.map(row => row.id), profile + ' / ' + query).toEqual(expected);
      const result = await tx.execute<{ id: number }>(sql`
        select id::int from unnest(${sql.param(labels)}::text[]) with ordinality as src(label, id)
        where ${searchText(sql`src.label`, query, profile)}
        order by (lower(label) = lower(${query})) desc, id`);
      expect(result.rows.map(row => row.id), 'SQL ' + profile + ' / ' + query).toEqual(expected);
    }
  });
});
