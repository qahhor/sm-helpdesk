import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { systemOnRequest, systemOnRequestViolations } from '../../../scripts/checks/system-on-request.mjs';

// Системный актор на пути запроса (план HDC2, 2.1): функция с актором человека открывает системную транзакцию только
// через именованное исключение.
const names = (text: string) => systemOnRequest('src/modules/hdt/api/x.ts', text).map((f) => f.name);

test.each([
  ['литерал', "export async function a(ctx: StaffContext) { await withActor({ type: 'system', job: 'x' }, (tx) => f(tx)); }"],
  ['константа файла', "const SYSTEM = { type: 'system', job: 'x' } as const;\nexport async function a(ctx: ClientContext) { await withActor(SYSTEM, f); }"],
  ['константа с адресом запроса', "const SYSTEM = { type: 'system', job: 'x' };\nexport async function a(actor: StaffActor) { await withIdentity({ ...SYSTEM, ip: actor.ip }, f); }"],
  ['константа с областью', "const SYSTEM = { type: 'system', job: 'x' };\nexport async function a(actor: ClientActor) { const scoped: SystemActor = { ...SYSTEM, orgId: actor.orgId }; await withActor(scoped, f); }"],
  ['местная переменная', "export async function a(actor: ClientActor) { const system: SystemActor = { type: 'system', job: 'x' }; await withIdentity(system, f); }"],
  ['помощник', "const system = (job: string) => ({ type: 'system', job }) as const;\nexport const a = async (actor: AgentActor) => withActor(system('x'), f);"],
  ['актор взят внутри', "const SYSTEM = { type: 'system', job: 'x' };\nexport async function a() { const staff = await requireStaffActor(); return withActor(SYSTEM, f); }"],
  ['имя параметра при своём типе', "const SYSTEM = { type: 'system', job: 'x' };\nexport async function a(viewer: KbViewer) { return withActor(SYSTEM, f); }"],
  ['через функцию того же файла', "const SYSTEM = { type: 'system', job: 'x' };\nasync function b(id: string) { return withActor(SYSTEM, f); }\nexport async function a(ctx: StaffContext) { return b('1'); }"],
])('находит: %s', (_, text) => {
  expect(names(text)).toEqual(['a']);
});

test('фоновая задача, транзакция самого человека и системный актор в параметре проходят', () => {
  for (const text of [
    "const SYSTEM = { type: 'system', job: 'x' };\nexport async function job(now: Date) { return withActor(SYSTEM, f); }",
    "const SYSTEM = { type: 'system', job: 'x' };\nexport async function a(ctx: StaffContext) { return withActor(ctx.actor, f); }",
    "export async function a(actor: SystemActor) { if (actor.type !== 'system') return; return withActor(actor, f); }",
  ])
    expect(names(text), text).toEqual([]);
});

test('вызвавшая функция не отвечает за другую, у которой свой актор и своё исключение', () => {
  const text = "const SYSTEM = { type: 'system', job: 'x' };\nasync function b(ctx: StaffContext) { return withActor(SYSTEM, f); }\nexport async function a(ctx: StaffContext) { return b(ctx); }";
  expect(names(text)).toEqual(['b']);
});

test('новое место без исключения, лишнее исключение и пустая причина видны', () => {
  const found = [{ path: 'src/a.ts', name: 'x', line: 3 }];
  const ok = { scope: 'org', reason: 'Счётчики статьи пишет только система.' };
  expect(systemOnRequestViolations(found, { 'src/a.ts#x': ok })).toEqual([]);
  expect(systemOnRequestViolations(found, {})[0]).toMatch(/^src\/a\.ts:3 .*функция x/);
  expect(systemOnRequestViolations([], { 'src/a.ts#x': ok })[0]).toMatch(/src\/a\.ts#x.*больше не нужно/);
  expect(systemOnRequestViolations(found, { 'src/a.ts#x': { scope: 'org', reason: 'надо' } })[0]).toMatch(/причин/);
  expect(systemOnRequestViolations(found, { 'src/a.ts#x': { scope: 'всё', reason: ok.reason } })[0]).toMatch(/област/);
});

test('у каждого исключения проекта есть область и причина', () => {
  const allowed = JSON.parse(readFileSync('scripts/checks/system-on-request-allowed.json', 'utf8')) as Record<string, { scope: string; reason: string }>;
  expect(Object.keys(allowed).length).toBeGreaterThan(0);
  for (const [key, { scope, reason }] of Object.entries(allowed)) {
    expect(['org', 'self', 'portal', 'cross'], key).toContain(scope);
    expect(reason.length, key).toBeGreaterThanOrEqual(20);
  }
});
