import { afterEach, beforeEach, expect, test } from 'vitest';
import { MemoryJobQueue, setJobQueueForTests } from '@/modules/hdc/testing';
import { articlePlan } from '@/modules/hdk/api/article-plan';
import { sendToVerification, setOwner } from '@/modules/hdk/api/freshness';
import { scheduleArchive } from '@/modules/hdk/api/publish';
import { staffCtx } from './helpers/auth';
import { article, type ReaderStaff, readerStaff } from './helpers/kb-reader';

// План HDK3, Ж1: что показывает вкладка "Свойства" о владельце, актуальности и архиве по дате.

let staff: ReaderStaff;
beforeEach(async () => {
  setJobQueueForTests(new MemoryJobQueue());
  staff = await readerStaff();
});
afterEach(() => setJobQueueForTests(null));

test('владелец, пометка, дата архива и номер замены; у автора без уровня публикующего кнопок нет', async () => {
  const care = staffCtx(staff.care);
  const [old, fresh] = [await article(staff, { title: 'Старая' }), await article(staff, { title: 'Новая' })];
  expect(await articlePlan(care, old.number)).toMatchObject({ needsReview: false, archiveAt: null, replacedBy: null, canPlan: true });
  await setOwner(care, { number: old.number, ownerId: staff.author.userId });
  await sendToVerification(care, { number: old.number });
  const archiveAt = new Date(Date.now() + 30 * 86_400_000).toISOString();
  await scheduleArchive(care, { number: old.number, archiveAt, replacedBy: fresh.number });
  expect(await articlePlan(care, old.number)).toEqual({ ownerId: staff.author.userId, needsReview: true, archiveAt: new Date(archiveAt), replacedBy: fresh.number, canPlan: true });
  expect(await articlePlan(staffCtx(staff.author), old.number)).toMatchObject({ canPlan: false });
  expect(await articlePlan(care, 999_999)).toBeNull();
});
