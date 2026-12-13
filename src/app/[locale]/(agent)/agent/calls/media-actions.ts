'use server';

import { redirect } from 'next/navigation';
import { getLocale } from 'next-intl/server';
import { isHdhError } from '@/modules/hdh/api/calls';
import { rateTranscript, requestTranscription } from '@/modules/hdh/api/recordings';
import { requireStaffActor } from '@/modules/hdu/api';

// "Расшифровать" у звонка с записью и у голосового сообщения (веха C7; CH-50, CH-30; решение 0273). Права, настройки
// и источник проверяет модуль hdh; итог в адресе страницы.

const LINE = { roles: ['agent_l1', 'agent_l2', 'care', 'admin', 'sales'] as ('agent_l1' | 'agent_l2' | 'care' | 'admin' | 'sales')[] };
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function transcribeAction(form: FormData): Promise<void> {
  const staff = await requireStaffActor(LINE);
  const locale = await getLocale();
  const callId = String(form.get('callId') ?? '');
  const attachmentId = String(form.get('attachmentId') ?? '');
  const source = callId ? { callId } : { attachmentId };
  let outcome = 'done=requested';
  try {
    await requestTranscription(staff, source);
  } catch (error) {
    if (!isHdhError(error)) throw error;
    outcome = `error=${error.code}`;
  }
  // Возврат на страницу источника; идентификатор в адресе только проверенного вида.
  const page = callId && ID.test(callId) ? `calls/${callId}` : attachmentId && ID.test(attachmentId) ? `calls/voice/${attachmentId}` : 'calls';
  redirect(`/${locale}/agent/${page}?${outcome}`);
}

/** "Верно" или "Есть ошибки" под текстом расшифровки (VC1-2, решение 0442). Возврат на страницу с открытым текстом. */
export async function rateTranscriptAction(form: FormData): Promise<void> {
  const staff = await requireStaffActor(LINE);
  const locale = await getLocale();
  const callId = String(form.get('callId') ?? '');
  const attachmentId = String(form.get('attachmentId') ?? '');
  const source = callId ? { callId } : { attachmentId };
  let outcome = 'done=rated';
  try {
    await rateTranscript(staff, { source, quality: String(form.get('quality') ?? '') });
  } catch (error) {
    if (!isHdhError(error)) throw error;
    outcome = `error=${error.code}`;
  }
  const page = callId && ID.test(callId) ? `calls/${callId}` : attachmentId && ID.test(attachmentId) ? `calls/voice/${attachmentId}` : 'calls';
  redirect(`/${locale}/agent/${page}?show=1&${outcome}`);
}
