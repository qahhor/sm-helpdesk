'use server';

import { z } from 'zod';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import { isHdnError, saveOncall, saveSupportAddresses, sendInboundTest, sendOncallTest, removeSuppression, unblockSender } from '@/modules/hdn/api/mail-settings';
import { requireStaffActor, type StaffContext } from '@/modules/hdu/api';
import { addressList, MAIL, splitEmails } from './editor';

const text = (form: FormData, name: string) => String(form.get(name) ?? '').trim();
const tabs = { support: 'support', test: 'support', oncall: 'oncall', oncallTest: 'oncall', unblocked: 'limits', unsuppressed: 'limits' } as const;
type Outcome = keyof typeof tabs;
export type MailFailure = { message: string; login?: string } | null;

// На отказ формы возвращаем только подпись. Обычные поля остаются в браузере, токен сбрасывается.
async function run(done: Outcome, action: (staff: StaffContext) => Promise<string | void>): Promise<MailFailure> {
  const staff = await requireStaffActor({ roles: ['admin'] });
  const tab = tabs[done];
  const route = `/${await getLocale()}${MAIL}`;
  const page = `${route}?tab=${tab}`;
  let issue: string | void;
  try {
    issue = await action(staff);
  } catch (error) {
    if (done === 'test' && !isHdnError(error)) redirect(`${page}&error=test`);
    if (!isHdnError(error)) throw error;
    issue = error.code;
  }
  if (!issue) {
    // Повторное сохранение ведёт на тот же URL. Перечитываем список и статусы даже при совпадении адреса.
    revalidatePath(route);
    redirect(`${page}&done=${done}`);
  }
  if (done !== 'oncall' && done !== 'support') redirect(`${page}&error=${issue}`);
  const t = await getTranslations('agent.settings.mail.errors');
  const key = issue === 'invalid_input' ? done : issue;
  return { message: t(t.has(key) ? key : 'other'), ...(issue === 'stale_session' ? { login: page } : {}) };
}

export async function saveSupportAction(_previous: MailFailure, form: FormData) {
  return run('support', async staff => {
    const list = addressList(form.getAll('address').map(String), form.getAll('remove').map(String), text(form, 'newAddress'), text(form, 'shown'));
    if (typeof list === 'string') return list;
    await saveSupportAddresses(staff, list);
  });
}

export async function inboundTestAction(form: FormData) {
  await run('test', staff => sendInboundTest(staff, text(form, 'address')));
}

export async function saveOncallAction(_previous: MailFailure, form: FormData) {
  return run('oncall', async staff => {
    const own = text(form, 'bot') === 'own';
    const token = own ? text(form, 'botToken') : '';
    const emails = splitEmails(text(form, 'emails'));
    const watchEmails = splitEmails(text(form, 'watchEmails'));
    if (emails.length > 20 || watchEmails.length > 20) return 'limit';
    const invalid = (list: string[]) => list.some(email => !z.email().max(320).safeParse(email).success);
    if (invalid(emails)) return 'emails';
    if (invalid(watchEmails)) return 'watchEmails';
    await saveOncall(staff, {
      emails, watchEmails, chatId: text(form, 'chatId') || null, bot: own ? 'own' : 'main',
      ...(token ? { botToken: token } : {}),
    });
  });
}

export async function oncallTestAction() {
  await run('oncallTest', async staff => ((await sendOncallTest(staff)).ok ? undefined : 'oncallTest'));
}

export async function unblockAction(form: FormData) {
  await run('unblocked', staff => unblockSender(staff, text(form, 'address')));
}

export async function unsuppressAction(form: FormData) {
  await run('unsuppressed', staff => removeSuppression(staff, text(form, 'address')));
}
