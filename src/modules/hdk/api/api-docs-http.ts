import 'server-only';
import { env } from '@/env';
import { isLocale } from '@/i18n/locales';
import { problemResponse } from '@/modules/hdc/api';
import { currentStaff } from '@/modules/hdu/api';
import { isHdkError } from '../error';
import { SPACE_CODE_PATTERN } from '../pref';
import { OPENAPI_SOURCE_MAX } from '../transfer/openapi';
import { readImportBytes } from '../transfer/source-fetch';
import { uploadApiSpec } from './api-docs';

// Приём файла спецификации обычной формой (план HDK3, В1). Серверное действие не подходит: предел его тела 1 МБ, файл
// до 5 МБ. Правила те же, что у импорта статей (import-http.ts): свой адрес страницы, вход сотрудника, предел тела до
// разбора; права на базу проверяет uploadApiSpec.

const headers = { 'Cache-Control': 'private, no-store' };

export async function handleApiSpecUpload(request: Request): Promise<Response> {
  const origin = request.headers.get('origin');
  const site = request.headers.get('sec-fetch-site');
  const contentType = request.headers.get('content-type') ?? '';
  if (origin !== env.HUB_URL || (site !== null && site !== 'same-origin') || !/^multipart\/form-data\s*;/i.test(contentType)) return problemResponse(403, 'forbidden', headers);
  const staff = await currentStaff();
  if (!staff) return problemResponse(401, 'unauthenticated', headers);
  let form: FormData;
  try {
    const body = await readImportBytes(request.body, OPENAPI_SOURCE_MAX + 65_536);
    form = await new Response(new Uint8Array(body), { headers: { 'content-type': contentType } }).formData();
  } catch {
    return problemResponse(413, 'too_large', headers);
  }
  const page = form.get('returnLocale');
  const code = form.get('code');
  if (typeof page !== 'string' || !isLocale(page) || typeof code !== 'string' || !SPACE_CODE_PATTERN.test(code)) return problemResponse(400, 'invalid_input', headers);
  const back = new URL(`/${page}/agent/kb/spaces/${code}/api`, env.HUB_URL);
  try {
    const file = form.get('upload');
    const outcome = file instanceof File && file.size > 0
      ? await uploadApiSpec(staff, { code, locale: form.get('locale'), name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) })
      : ({ status: 'invalid', reason: 'file' } as const);
    if (outcome.status === 'invalid') back.searchParams.set('error', outcome.reason);
    else back.searchParams.set('done', outcome.status === 'ready' ? 'uploaded' : 'unchanged');
  } catch (error) {
    if (!isHdkError(error)) throw error;
    if (error.code === 'forbidden' || error.code === 'not_found') return problemResponse(error.code === 'forbidden' ? 403 : 404, error.code, headers);
    back.searchParams.set('error', error.code === 'conflict' ? 'conflict' : 'locale');
  }
  return new Response(null, { status: 303, headers: { ...headers, location: back.href } });
}
