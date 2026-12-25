import 'server-only';
import * as z from 'zod';
import { env } from '@/env';
import { isLocale } from '@/i18n/locales';
import { problemResponse } from '@/modules/hdc/api';
import { currentStaff } from '@/modules/hdu/api';
import { isHdkError } from '../error';
import { readImportBytes } from '../transfer/source-fetch';
import { importSourceOf, IMPORT_UPLOAD_LIMIT, processKbImport, startKbImport } from './imports';

const headers = { 'Cache-Control': 'private, no-store' };

export async function handleKbImportRequest(request: Request): Promise<Response> {
  const origin = request.headers.get('origin');
  const site = request.headers.get('sec-fetch-site');
  const contentType = request.headers.get('content-type') ?? '';
  if (origin !== env.HUB_URL || (site !== null && site !== 'same-origin') || !/^multipart\/form-data\s*;/i.test(contentType)) {
    return problemResponse(403, 'forbidden', headers);
  }
  const staff = await currentStaff();
  if (!staff) return problemResponse(401, 'unauthenticated', headers);
  let body: Buffer;
  try {
    body = await readImportBytes(request.body, IMPORT_UPLOAD_LIMIT + 65_536);
  } catch {
    return problemResponse(413, 'too_large', headers);
  }
  let form: FormData;
  try {
    form = await new Response(new Uint8Array(body), { headers: { 'content-type': contentType } }).formData();
  } catch {
    return problemResponse(400, 'invalid_input', headers);
  }
  const returnLocale = form.get('returnLocale');
  if (typeof returnLocale !== 'string' || !isLocale(returnLocale)) return problemResponse(400, 'invalid_input', headers);
  const back = new URL(`/${returnLocale}/agent/kb/imports`, env.HUB_URL);
  let runId: string | null = null;
  try {
    const retry = form.get('runId');
    if (typeof retry === 'string') {
      runId = z.uuid().parse(retry);
    } else {
      const source = form.get('source');
      const sectionId = form.get('sectionId');
      const common = { source, spaceCode: form.get('spaceCode'), locale: form.get('locale'), ...(sectionId ? { sectionId } : {}) };
      if (source === 'site') {
        const value = form.get('urls');
        runId = await startKbImport(staff, { ...common, urls: typeof value === 'string' ? value.split(/\r?\n/).map((url) => url.trim()).filter(Boolean) : [] });
      } else {
        const file = form.get('upload');
        if (!(file instanceof File) || file.size > IMPORT_UPLOAD_LIMIT) throw new Error('invalid_upload');
        // Вид материала определяет файл; прежние явные значения формы тоже принимаются.
        runId = await startKbImport(staff, { ...common, source: source === 'file' ? importSourceOf(file.name) : source, filename: file.name, bytes: new Uint8Array(await file.arrayBuffer()) });
      }
    }
    await processKbImport(staff, runId);
  } catch (error) {
    if (isHdkError(error) && (error.code === 'forbidden' || error.code === 'not_found')) return problemResponse(error.code === 'forbidden' ? 403 : 404, error.code, headers);
    back.searchParams.set('error', runId ? 'interrupted' : 'invalid');
  }
  if (runId) back.searchParams.set('run', runId);
  return new Response(null, { status: 303, headers: { ...headers, location: back.href } });
}
