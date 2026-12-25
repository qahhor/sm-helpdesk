'use server';

import { getLocale } from 'next-intl/server';
import { resultRedirect } from '@/app/[locale]/(agent)/agent/kb/_flow/result-redirect';
import { addApiChangesToRelease, type ApiDocsRefused, decideApiSpec, publishApiSpec, submitApiSpec } from '@/modules/hdk/api/api-docs';
import { SPACE_CODE_PATTERN } from '@/modules/hdk/api/constants';
import { isHdkError } from '@/modules/hdk/api/errors';
import { requireStaffActor } from '@/modules/hdu/api';

// Действия страницы документации API (план HDK3, часть В). Права, данные и журнал проверяет api/api-docs.ts; здесь поля
// формы и возврат на страницу с итогом кодом.

const text = (form: FormData, name: string) => String(form.get(name) ?? '').trim();

/** Отказ одной статьи: причина кодом, номер статьи и домен, который нужно разрешить. */
function refusal(outcome: ApiDocsRefused): string {
  const link = outcome.findings.find((finding) => finding.kind === 'link');
  const reason = link ? 'domain' : outcome.needsConfirm ? 'findings' : outcome.reason;
  return new URLSearchParams({ error: reason, ...(outcome.number ? { article: String(outcome.number) } : {}), ...(link ? { domain: link.text.slice(0, 100) } : {}) }).toString();
}

async function run(form: FormData, action: (staff: Awaited<ReturnType<typeof requireStaffActor>>, code: string) => Promise<string>): Promise<never> {
  const staff = await requireStaffActor();
  const page = await getLocale();
  const code = text(form, 'code');
  if (!SPACE_CODE_PATTERN.test(code)) resultRedirect(`/${page}/agent/kb/spaces`);
  let result: string;
  try {
    result = await action(staff, code);
  } catch (error) {
    if (!isHdkError(error)) throw error;
    result = `error=${error.reason ?? error.code}`;
  }
  resultRedirect(`/${page}/agent/kb/spaces/${code}/api?${result}`);
}

export async function submitApiAction(form: FormData): Promise<void> {
  await run(form, async (staff, code) => {
    const outcome = await submitApiSpec(staff, { code, reviewerId: text(form, 'reviewerId') });
    return outcome.status === 'in_review' ? 'done=submitted' : refusal(outcome);
  });
}

export async function decideApiAction(form: FormData): Promise<void> {
  await run(form, async (staff, code) => {
    const decision = text(form, 'decision') === 'return' ? 'return' : 'approve';
    const note = text(form, 'note');
    const next = text(form, 'nextReviewerId');
    await decideApiSpec(staff, { code, decision, ...(decision === 'return' && note ? { note } : {}), ...(decision === 'approve' && next ? { nextReviewerId: next } : {}), customerDataChecked: form.get('customerDataChecked') !== null });
    return `done=${decision === 'return' ? 'returned' : 'approved'}`;
  });
}

export async function publishApiAction(form: FormData): Promise<void> {
  await run(form, async (staff, code) => {
    const outcome = await publishApiSpec(staff, { code, confirmFindings: form.get('confirmFindings') !== null });
    return outcome.status === 'published' ? 'done=published' : refusal(outcome);
  });
}

export async function releaseApiAction(form: FormData): Promise<void> {
  await run(form, async (staff, code) => {
    const { added } = await addApiChangesToRelease(staff, { code, releaseId: text(form, 'releaseId') });
    return added > 0 ? `done=released&count=${added}` : 'done=releasedNone';
  });
}
