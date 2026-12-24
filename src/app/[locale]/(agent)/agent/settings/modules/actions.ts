'use server';

import { redirect } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import { isHdrError } from '@/modules/hdr/api';
import { applyModulesImport, createModule, type ModuleProblem, moveModule, previewModulesImport, setModuleState, updateModule } from '@/modules/hdr/api/modules';
import { requireStaffActor, type StaffContext } from '@/modules/hdu/api';
import { MODULES_PATH, queryFor, readFilters } from './directory';

// Действия экрана "Модули продукта" (FR-ADM-04; план HDR2, 0.1). Права, свежесть входа и данные проверяет модуль hdr.

const text = (form: FormData, name: string) => String(form.get(name) ?? '').trim();
const KNOWN = new Set(['forbidden', 'stale_session', 'invalid_input', 'not_found', 'code_taken', 'changed']);
const codeOf = (code: string) => (KNOWN.has(code) ? code : 'invalid_input');

export type ModuleValues = { code: string; ru: string; uz: string; en: string; parentId: string };
export type ModuleField = 'code' | 'name' | 'parentId';
export type ModuleFormState = { values?: ModuleValues; error?: string; fields?: ModuleField[]; codeTaken?: boolean; reauth?: boolean };

/** Новый модуль или правка. Отказ возвращает введённое и отмечает поля, удача открывает список с итогом. */
export async function saveModuleAction(_previous: ModuleFormState, form: FormData): Promise<ModuleFormState> {
  const staff = await requireStaffActor({ roles: ['admin'] });
  const values: ModuleValues = { code: text(form, 'code'), ru: text(form, 'ru'), uz: text(form, 'uz'), en: text(form, 'en'), parentId: text(form, 'parentId') };
  const moduleId = text(form, 'moduleId');
  const fields = { name: { ru: values.ru, uz: values.uz, en: values.en }, parentId: values.parentId || null };
  try {
    if (moduleId) await updateModule(staff, { moduleId, ...fields });
    else await createModule(staff, { code: values.code, ...fields });
  } catch (error) {
    if (!isHdrError(error)) throw error;
    const t = await getTranslations('agent.settings.modules.errors');
    const code = codeOf(error.code);
    return { values, error: t(code as never), fields: code === 'code_taken' ? ['code'] : (error.fields as ModuleField[]), codeTaken: code === 'code_taken', reauth: code === 'stale_session' };
  }
  redirect('/' + (await getLocale()) + MODULES_PATH + queryFor(readFilters(Object.fromEntries(form)), { done: moduleId ? 'saved' : 'created' }));
}

async function run(form: FormData, action: (staff: StaffContext) => Promise<void>, done: string, extra: Record<string, string> = {}): Promise<never> {
  const staff = await requireStaffActor({ roles: ['admin'] });
  const page = '/' + (await getLocale()) + MODULES_PATH;
  const filters = readFilters(Object.fromEntries(form));
  try {
    await action(staff);
  } catch (error) {
    if (!isHdrError(error)) throw error;
    redirect(page + queryFor(filters, { error: codeOf(error.code) }));
  }
  redirect(page + queryFor(filters, { done, ...extra }));
}

export async function setModuleStateAction(form: FormData): Promise<void> {
  const state = text(form, 'state');
  await run(form, (staff) => setModuleState(staff, { moduleId: text(form, 'moduleId'), state }), state === 'active' ? 'restored' : 'hidden');
}

export async function moveModuleAction(form: FormData): Promise<void> {
  const [moduleId, direction] = [text(form, 'moduleId'), text(form, 'direction')];
  await run(form, (staff) => moveModule(staff, { moduleId, direction }), 'moved', { moved: moduleId, to: direction });
}

/** Сколько модулей каждого вида назвать в предпросмотре: скрываемые все, остальные кратко. */
const SHOWN = 20;

export type ImportView = {
  error?: string;
  reauth?: boolean;
  problems?: string[];
  /** Группы изменений готовыми строками; digest есть, когда есть что загружать. */
  groups?: { key: 'added' | 'updated' | 'hidden'; title: string; items: string[] }[];
  notes?: string[];
  digest?: string;
};

async function problemLines(problems: readonly ModuleProblem[]): Promise<string[]> {
  const t = await getTranslations('agent.settings.modules.file');
  return problems.map((problem) => {
    const code = problem.code === 'field' && !problem.field ? 'record' : problem.code;
    const words = t(`problem.${code}`, { field: problem.field ?? '', module: problem.module ?? '', first: problem.first ?? 0 });
    return problem.record ? t('at', { record: problem.record, line: problem.line ?? 1, text: words }) : words;
  });
}

async function refused(error: unknown): Promise<ImportView> {
  if (!isHdrError(error)) throw error;
  const t = await getTranslations('agent.settings.modules');
  // Единственное поле ввода здесь файл: негодный ввод значит, что он слишком большой.
  if (error.code === 'invalid_input') return { error: t('file.tooBig') };
  return { error: t(`errors.${codeOf(error.code)}` as never), reauth: error.code === 'stale_session' };
}

/** Что изменит файл: строки на языке страницы. Справочник не меняется. */
export async function previewModulesAction(input: { text: string; mode: string }): Promise<ImportView> {
  const staff = await requireStaffActor({ roles: ['admin'] });
  try {
    const plan = await previewModulesImport(staff, { text: input.text, mode: input.mode });
    if (!plan.ok) return { problems: await problemLines(plan.problems) };
    const t = await getTranslations('agent.settings.modules.file');
    const named = (item: { code: string; name: string }) => `${item.name} (${item.code})`;
    const cut = (items: string[]) => (items.length > SHOWN ? [...items.slice(0, SHOWN), t('more', { count: items.length - SHOWN })] : items);
    const groups: ImportView['groups'] = [
      { key: 'added' as const, title: t('added', { count: plan.added.length }), items: cut(plan.added.map(named)) },
      { key: 'updated' as const, title: t('updated', { count: plan.updated.length }), items: cut(plan.updated.map((item) => `${named(item)}: ${item.fields.map((field) => t(`fields.${field}`)).join(', ')}`)) },
      { key: 'hidden' as const, title: t('hidden', { count: plan.hidden.length }), items: plan.hidden.map(named) },
    ].filter((group) => group.items.length > 0);
    if (groups.length === 0 && !plan.reordered) return { notes: [t('nothing')] };
    return { groups, notes: [...(plan.reordered ? [t('reordered')] : []), ...(plan.same > 0 ? [t('same', { count: plan.same })] : [])], digest: plan.digest };
  } catch (error) {
    return refused(error);
  }
}

/** Загрузка по показанному предпросмотру. Удача: список с итогом. */
export async function applyModulesAction(input: { text: string; mode: string; digest: string }): Promise<ImportView> {
  const staff = await requireStaffActor({ roles: ['admin'] });
  try {
    const result = await applyModulesImport(staff, { text: input.text, mode: input.mode, digest: input.digest });
    if (!result.ok) return { problems: await problemLines(result.problems) };
  } catch (error) {
    return refused(error);
  }
  redirect('/' + (await getLocale()) + MODULES_PATH + '?done=imported');
}
