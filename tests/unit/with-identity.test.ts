import { expect, test, vi } from 'vitest';
import type { AppDb } from '@/db/client';
import { createWithIdentity } from '@/db/with-identity';

// Волна W15, строка A1.7 (долг K0 B10; решение 0190): посетитель не работает с таблицами идентичности. Отказ стоит в
// createWithActor для пула auth; createWithIdentity раньше был тем же createWithActor с пулом app, и отказ в нём не
// срабатывал. Транзакция не открывается: отказ раньше любого запроса.
test('createWithIdentity refuses the public actor before any query', async () => {
  const transaction = vi.fn();
  const run = createWithIdentity({ transaction } as unknown as AppDb);
  await expect(run({ type: 'public' }, async () => 1)).rejects.toThrow(/актор public не принимается/);
  expect(transaction).not.toHaveBeenCalled();
});
