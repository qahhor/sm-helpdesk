import { decideApiSpec, publishApiSpec, submitApiSpec, uploadApiSpec } from '@/modules/hdk/api/api-docs';
import { saveHelpSite, saveSpace } from '@/modules/hdk/api/spaces';
import { staffCtx } from './auth';
import { pools } from './db';
import { type ReaderStaff, readerStaff } from './kb-reader';

// Общие шаги тестов базы вида "Документация API" (план HDK3, часть В): только точки входа api, как экраны.

export type ApiMethod = { path: string; verb?: string; summary: string; tag?: string; required?: string[]; id?: string };
export const apiFile = (version: string, methods: ApiMethod[]) => ({
  name: 'api.json',
  bytes: new TextEncoder().encode(JSON.stringify({
    openapi: '3.0.3', info: { title: 'Smartup API', version, description: 'Доступ к заказам.' }, servers: [{ url: 'https://api.example.test' }],
    paths: Object.fromEntries(methods.map((m) => [m.path, { [m.verb ?? 'get']: {
      ...(m.tag ? { tags: [m.tag] } : {}), ...(m.id ? { operationId: m.id } : {}), summary: m.summary,
      ...(m.required ? { requestBody: { content: { 'application/json': { schema: { type: 'object', required: m.required, properties: { note: { type: 'string' }, token: { type: 'string', example: 'sk-live-777' } } } } } } } : {}),
      responses: { 200: { description: 'Готово', content: { 'application/json': { schema: { type: 'object', properties: { id: { type: 'integer' } } } } } } },
    } }])),
  })),
});
export const API_V1: ApiMethod[] = [
  { path: '/orders', summary: 'Список заказов', tag: 'Заказы' },
  { path: '/orders/{id}', summary: 'Заказ по номеру', tag: 'Заказы' },
  { path: '/clients', verb: 'post', summary: 'Создать клиента', tag: 'Клиенты', required: [] },
];

export type ApiFlow = Awaited<ReturnType<typeof apiFlow>>;

/** Открытая база api со своей справкой; рецензент tech, утверждает и публикует Customer Care. */
export async function apiFlow() {
  const staff: ReaderStaff = await readerStaff();
  const admin = staffCtx(staff.admin);
  await saveSpace(admin, { code: 'api', names: { ru: 'API' }, maxAudience: 'public', kind: 'api' });
  await saveHelpSite(admin, { code: 'api', site: { code: 'api', accent: 'blue' } });
  await pools.root.query(`insert into hdk_space_members (space_id, user_id, level) select space_id, $1, 3 from hdk_spaces where code = 'api'`, [staff.tech.userId]);
  // Адрес сервера API стоит в примерах, поэтому его домен должен быть в списке разрешённых.
  await pools.root.query(`insert into hdc_settings (code, value) values ('kb.allowed_domains', '["example.test"]') on conflict (code) do update set value = excluded.value`);
  const upload = (version: string, methods: ApiMethod[]) => uploadApiSpec(admin, { code: 'api', locale: 'ru', ...apiFile(version, methods) });
  /** Весь путь: загрузка, проверка рецензентом, утверждение и публикация Customer Care. */
  const release = async (version: string, methods: ApiMethod[]) => {
    const uploaded = await upload(version, methods);
    if (uploaded.status !== 'ready') throw new Error(`не загружено: ${JSON.stringify(uploaded)}`);
    const submitted = await submitApiSpec(admin, { code: 'api', reviewerId: staff.tech.userId });
    if (submitted.status !== 'in_review') throw new Error(`не отправлено: ${JSON.stringify(submitted)}`);
    await decideApiSpec(staffCtx(staff.tech), { code: 'api', decision: 'approve', nextReviewerId: staff.care.userId });
    await decideApiSpec(staffCtx(staff.care), { code: 'api', decision: 'approve', customerDataChecked: true });
    return publishApiSpec(staffCtx(staff.care), { code: 'api', confirmFindings: true });
  };
  return { staff, upload, release };
}
