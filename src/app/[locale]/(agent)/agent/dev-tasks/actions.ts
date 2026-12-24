'use server';

import { redirect } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import { isHdtError } from '@/modules/hdt/api';
import { isHdpError } from '@/modules/hdp/api';
import { requireStaffActor } from '@/modules/hdu/api';
import { attachDevTask, devTrackerMode, isHdwError, linkDevTaskToProblem, sendToDevelopment, setDevTaskStatus,
  unlinkDevTaskFromProblem, unlinkFromDevelopment } from '@/modules/hdw/api';
import { deskHref, failures, readDesk, sourceRef, taskId } from './desk';

const text = (form: FormData, name: string) => String(form.get(name) ?? '').trim();
const back = (form: FormData) => readDesk(Object.fromEntries(new URLSearchParams(text(form, 'back').slice(0, 1600))));

function failure(error: unknown) {
  if (!isHdwError(error) && !isHdtError(error) && !isHdpError(error)) throw error;
  return failures.find((code) => code === error.code) ?? 'invalid_input';
}

export async function devTaskListStatusAction(form: FormData): Promise<void> {
  const staff = await requireStaffActor();
  const version = text(form, 'version');
  const id = taskId(text(form, 'devTaskId'));
  const task = text(form, 'panel') === id ? id : undefined;
  const desk = back(form);
  try {
    await setDevTaskStatus(staff, { devTaskId: text(form, 'devTaskId'), status: text(form, 'status'), ...(version ? { version } : {}) });
  } catch (error) {
    redirect('/' + await getLocale() + deskHref(desk, { task, error: failure(error) }));
  }
  redirect('/' + await getLocale() + deskHref(desk, { task, changed: task ? undefined : id, done: 'status' }));
}

export async function devSourceAction(_: string | null, form: FormData): Promise<string | null> {
  const staff = await requireStaffActor();
  const t = await getTranslations('agent.devTasks.desk.errors');
  const target = sourceRef(text(form, 'source'));
  if (!target) return t('invalid_input');
  const externalId = text(form, 'externalId');
  const details = devTrackerMode() === 'manual'
    ? { externalId, url: text(form, 'url'), title: text(form, 'title') }
    : externalId ? { externalId } : {};
  let result;
  try {
    result = target.kind === 'ticket'
      ? await sendToDevelopment(staff, { ticketNumber: target.number, ...details })
      : await linkDevTaskToProblem(staff, { problemNumber: target.number, ...details });
  } catch (error) {
    return t(failure(error));
  }
  redirect('/' + await getLocale() + deskHref(back(form), { task: result.devTaskId, done: result.created ? 'created' : 'linked' }));
}

export async function devLinkAction(form: FormData): Promise<void> {
  const staff = await requireStaffActor();
  const locale = await getLocale();
  const source = sourceRef(text(form, 'source'));
  const task = taskId(text(form, 'devTaskId'));
  const desk = back(form);
  const mode = text(form, 'mode');
  if (!source || !task || !['link', 'unlink'].includes(mode)) redirect('/' + locale + deskHref(desk, { error: 'invalid_input' }));
  try {
    if (mode === 'link') await attachDevTask(staff, { devTaskId: task, ...source });
    else if (source.kind === 'ticket') await unlinkFromDevelopment(staff, { devTaskId: task, ticketNumber: source.number });
    else await unlinkDevTaskFromProblem(staff, { devTaskId: task, problemNumber: source.number });
  } catch (error) {
    redirect('/' + locale + deskHref(desk, { task, error: failure(error) }));
  }
  redirect('/' + locale + deskHref(desk, { task, done: mode === 'link' ? 'linked' : 'unlinked' }));
}
