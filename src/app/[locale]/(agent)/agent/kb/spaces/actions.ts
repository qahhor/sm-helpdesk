'use server';

import type { Refusal } from '@/app/[locale]/(agent)/agent/kb/_flow/KeptForm';
import { resultRedirect } from '@/app/[locale]/(agent)/agent/kb/_flow/result-redirect';
import { getLocale } from 'next-intl/server';
import { applyPolicyPreset, SPACE_CODE_PATTERN } from '@/modules/hdk/api/constants';
import { isHdkError } from '@/modules/hdk/api/errors';
import { isLocale } from '@/i18n/locales';
import { checkSiteDomain, createKnowledgeBase, deleteSection, moveArticle, moveSection, saveHelpSite, saveSection, saveSiteDomain, saveSpace, saveSpaceSettings, setMemberLevel, setRoleLevel, setSpaceArchived } from '@/modules/hdk/api/spaces';
import { requireStaffActor } from '@/modules/hdu/api';

// Действия экрана пространств базы знаний (веха K0, задача 5; ТЗ 18.5, 18.11; решения 0191 и 0193). Права, свежий
// вход, данные и журнал аудита проверяет модуль hdk (api/spaces.ts); действие только собирает поля формы и
// открывает страницу заново с итогом кодом. Аудитории public в формах нет (решение 0188, пункт 5).

const text = (form: FormData, name: string) => String(form.get(name) ?? '').trim();
/** Код пространства для адреса страницы: только по образцу, иначе список пространств. */
const safeCode = (code: string) => (SPACE_CODE_PATTERN.test(code) ? code : '');

/** Названия на трёх языках: русский обязателен, пустые uz и en не передаются (схема их отклонила бы). */
function namesOf(form: FormData): { ru: string; uz?: string; en?: string } {
  const uz = text(form, 'name_uz');
  const en = text(form, 'name_en');
  return { ru: text(form, 'name_ru'), ...(uz ? { uz } : {}), ...(en ? { en } : {}) };
}

/**
 * Описания раздела на трёх языках (план IMP2, решение 10): поле есть в форме, значит описание передаётся, пустое снимает
 * его. Формы без полей описания (добавление раздела) описание не трогают.
 */
function descriptionsOf(form: FormData): { ru?: string; uz?: string; en?: string } | undefined {
  const entries = (['ru', 'uz', 'en'] as const).flatMap((lang) => (form.has(`description_${lang}`) ? [[lang, text(form, `description_${lang}`)] as const] : []));
  return entries.length > 0 ? Object.fromEntries(entries) : undefined;
}

/** Пустое значение поля выбора: верхний уровень или "нет". */
const nullable = (value: string) => (value === '' ? null : value);

/** Часть страницы, рядом с формой которой показывается итог (проверка K0, F1): уровни, личные уровни, разделы. */
type Area = 'levels' | 'members' | 'sections';

/**
 * Действие с итогом: страница пространства открывается заново с done или error и частью at. Итог стоит в своей части
 * страницы и получает фокус, поэтому якорь в адресе не нужен (с ним заголовок уходил под закреплённую панель).
 */
async function run(code: string, done: string, action: () => Promise<unknown>, conflict = 'conflict_space', at?: Area): Promise<never> {
  const page = await getLocale();
  const back = safeCode(code) ? `/${page}/agent/kb/spaces/${safeCode(code)}` : `/${page}/agent/kb/spaces`;
  let result: string;
  try {
    await action();
    result = `done=${done}`;
  } catch (error) {
    if (!isHdkError(error)) throw error;
    // Неверные значения формы раздела: отдельный текст про название и глубину (проверка K0, F7).
    const reason = error.code === 'conflict' ? conflict : error.code === 'invalid_input' && at === 'sections' ? 'invalid_section' : error.code;
    result = `error=${reason}`;
  }
  resultRedirect(`${back}?${result}${at ? `&at=${at}` : ''}`);
}

/** Новая база мастером из четырёх вопросов (план HDK3, Д1): только администратор портала, со свежим входом. */
export async function createSpaceAction(_last: Refusal, form: FormData): Promise<Refusal> {
  const staff = await requireStaffActor();
  const page = await getLocale();
  const address = text(form, 'address').toLowerCase();
  const kind = text(form, 'kind');
  let target: string;
  try {
    const { code } = await createKnowledgeBase(staff, { names: namesOf(form), audience: text(form, 'audience'), kind, ...(address ? { address } : {}) });
    // Дальше первый полезный экран: у документации API загрузка файла, у статей сама база.
    target = kind === 'api' ? `/${page}/agent/kb/spaces/${code}/api` : `/${page}/agent/kb/spaces/${code}?done=spaceCreated`;
  } catch (error) {
    if (!isHdkError(error)) throw error;
    // Занятый адрес и неверный ввод: ответы мастера остаются на экране.
    if (error.code === 'conflict' || error.code === 'invalid_input') return { error: error.code === 'conflict' ? 'exists' : error.code };
    target = `/${page}/agent/kb/spaces/new?error=${error.code}`;
  }
  resultRedirect(target);
}

/** Названия и аудитория пространства: управляющий, со свежим входом. */
export async function saveSpaceAction(form: FormData): Promise<void> {
  const staff = await requireStaffActor();
  const code = text(form, 'code');
  await run(code, 'spaceSaved', () => saveSpace(staff, { code, names: namesOf(form), maxAudience: text(form, 'maxAudience'), ...(descriptionsOf(form) ? { descriptions: descriptionsOf(form) } : {}) }));
}

/** Архив базы и возврат (план HDK3, Ж2): администратор портала, со свежим входом. */
export async function setSpaceArchivedAction(form: FormData): Promise<void> {
  const staff = await requireStaffActor();
  const code = text(form, 'code');
  const archived = text(form, 'archived') === 'yes';
  await run(code, archived ? 'spaceArchived' : 'spaceRestored', () => setSpaceArchived(staff, { code, archived }));
}

/** Уровень роли в пространстве: управляющий, со свежим входом, запись в журнал аудита. */
export async function setRoleLevelAction(form: FormData): Promise<void> {
  const staff = await requireStaffActor();
  const code = text(form, 'code');
  await run(code, 'levelSaved', () => setRoleLevel(staff, { code, role: text(form, 'role'), level: Number(text(form, 'level')) }), 'conflict_space', 'levels');
}

/** Личный уровень сотрудника; кнопка "Снять" передаёт remove и снимает запись. */
export async function setMemberLevelAction(form: FormData): Promise<void> {
  const staff = await requireStaffActor();
  const code = text(form, 'code');
  const level = form.get('remove') !== null ? null : Number(text(form, 'level'));
  await run(code, 'memberSaved', () => setMemberLevel(staff, { code, userId: text(form, 'userId'), level }), 'conflict_space', 'members');
}

/**
 * Новый раздел или новое название и описание раздела. Название, занятое разделом того же родителя: отказ (долг 0193,
 * пункт 9). Описание до 300 знаков проверяет схема модуля, право управляющего пространством и база.
 */
export async function saveSectionAction(_last: Refusal, form: FormData): Promise<Refusal> {
  const staff = await requireStaffActor();
  const code = text(form, 'code');
  const sectionId = text(form, 'sectionId');
  const descriptions = descriptionsOf(form);
  let refused: unknown;
  try {
    await saveSection(staff, { code, ...(sectionId ? { sectionId } : {}), parentId: nullable(text(form, 'parentId')), names: namesOf(form), ...(descriptions ? { descriptions } : {}) });
  } catch (error) {
    // Повтор названия и неверный ввод форма показывает у себя, набранное цело; остальное ведёт run.
    if (isHdkError(error) && (error.code === 'conflict' || error.code === 'invalid_input')) return { error: error.code === 'conflict' ? 'duplicate_section' : 'invalid_section' };
    refused = error;
  }
  return run(code, 'sectionSaved', async () => { if (refused) throw refused; }, 'duplicate_section', 'sections');
}

/** Раздел выше или ниже среди соседей, либо под другого родителя; под родителя с разделом того же названия: отказ. */
/** Строка и кнопка, на которую вернуть фокус (план HDK3, Ж3; HDK2 У21); значения не по образцу в адрес не попадают. */
function movedParams(row: string, direction: string): string {
  return /^[0-9a-f-]{1,36}$/i.test(row) ? `&moved=${row}&by=${direction === 'up' || direction === 'down' ? direction : 'place'}` : '';
}

export async function moveSectionAction(form: FormData): Promise<void> {
  const staff = await requireStaffActor();
  const code = text(form, 'code');
  const sectionId = text(form, 'sectionId');
  const direction = text(form, 'direction');
  const position = text(form, 'position');
  // Перенос под другой раздел оставляет фокус на итоге: строка оказывается в другом месте дерева.
  const back = direction || position ? movedParams(sectionId, direction) : '';
  await run(code, `sectionMoved${back}`, () => moveSection(staff, direction ? { sectionId, direction } : position ? { sectionId, position: Number(position) } : { sectionId, parentId: nullable(text(form, 'parentId')) }), 'duplicate_section', 'sections');
}

/**
 * Статья выше или ниже в своём разделе (KB-33, решение 0315): управляющий пространством, журнал kb.article_moved.
 * Соседи считаются в порядке экрана на языке страницы. Страница порядка статей открывается заново с итогом кодом.
 */
export async function moveArticleAction(form: FormData): Promise<void> {
  const staff = await requireStaffActor();
  const page = await getLocale();
  const code = safeCode(text(form, 'code'));
  const section = text(form, 'section');
  if (!code || !/^\d{1,15}$/.test(section)) resultRedirect(`/${page}/agent/kb/spaces`);
  let result: string;
  try {
    const direction = text(form, 'direction');
    await moveArticle(staff, { number: Number(text(form, 'number')), ...(direction ? { direction } : { position: Number(text(form, 'position')) }), locale: isLocale(page) ? page : 'ru' });
    result = `done=articleMoved${movedParams(text(form, 'number'), direction)}`;
  } catch (error) {
    if (!isHdkError(error)) throw error;
    result = `error=${error.code === 'conflict' ? 'conflict_space' : error.code}`;
  }
  resultRedirect(`/${page}/agent/kb/spaces/${code}/sections/${section}?${result}`);
}

/** Пустой раздел удаляется; со статьями или вложенными разделами: отказ. */
export async function deleteSectionAction(form: FormData): Promise<void> {
  const staff = await requireStaffActor();
  const code = text(form, 'code');
  await run(code, 'sectionDeleted', () => deleteSection(staff, { sectionId: text(form, 'sectionId') }), 'conflict_section', 'sections');
}

/**
 * Правило согласования (веха K2, задачи 3 и 7; KB-43; решения 0211 и 0214): шаги, самопубликация, роли последнего шага,
 * письма, "открыто AI-сотруднику" и срок актуальности. Управляющий, со свежим входом; одна транзакция, журнал
 * kb.policy_changed, kb.ai_visibility_changed, kb.review_period_changed по изменённым настройкам. Итог в своём параметре
 * policy: форма правила показывает его рядом с собой.
 */
export async function savePolicyAction(form: FormData): Promise<void> {
  const staff = await requireStaffActor();
  const page = await getLocale();
  const code = safeCode(text(form, 'code'));
  if (!code) resultRedirect(`/${page}/agent/kb/spaces`);
  let result: string;
  try {
    const period = text(form, 'reviewPeriodDays');
    await saveSpaceSettings(staff, {
      code,
      // Готовый вариант (план HDK3, У9) разворачивается в правило; поля "Настроить" действуют у "своих настроек".
      policy: applyPolicyPreset(text(form, 'preset') || 'custom', {
        steps: Number(text(form, 'steps')),
        selfPublish: form.has('selfPublish'),
        finalRoles: form.getAll('finalRoles').map(String),
        notifyEmail: form.has('notifyEmail'),
      }),
      aiVisible: form.has('aiVisible'),
      // Пустое поле: без напоминания; не число отклонит схема модуля.
      reviewPeriodDays: period === '' ? null : Number(period),
    });
    result = 'saved';
  } catch (error) {
    if (!isHdkError(error)) throw error;
    result = error.code === 'conflict' ? 'conflict_space' : error.code;
  }
  resultRedirect(`/${page}/agent/kb/spaces/${code}?policy=${result}`);
}

/**
 * Отдельная справка пространства (EXT1-4d, KX-2; решение 0347): адрес и цвет полосы; кнопка "Убрать" передаёт remove.
 * Управляющий, со свежим входом, только открытое пространство; журнал kb.help_site_changed. Адрес занят: conflict.
 * Итог в своём параметре site: форма справки показывает его рядом с собой.
 */
export async function saveHelpSiteAction(form: FormData): Promise<void> {
  const staff = await requireStaffActor();
  const page = await getLocale();
  const code = safeCode(text(form, 'code'));
  if (!code) resultRedirect(`/${page}/agent/kb/spaces`);
  const remove = form.get('remove') !== null;
  let result: string;
  try {
    await saveHelpSite(staff, { code, site: remove ? null : { code: text(form, 'siteCode'), accent: text(form, 'accent'), ...lookOf(form) } });
    result = remove ? 'removed' : 'saved';
  } catch (error) {
    if (!isHdkError(error)) throw error;
    result = error.code === 'conflict' ? 'taken' : error.code;
  }
  resultRedirect(`/${page}/agent/kb/spaces/${code}?site=${result}`);
}

/** Блоки главной и ссылки подвала (план HDK3, Д2). Ссылка строкой "Название https://адрес": адрес это последнее слово. */
function lookOf(form: FormData): { homeBlocks?: string[]; footerLinks?: { label: string; url: string }[] } {
  if (!form.has('look')) return {};
  const footerLinks = text(form, 'footerLinks').split(/\r?\n/).map((line) => line.trim()).filter(Boolean).map((line) => {
    const cut = line.lastIndexOf(' ');
    return { label: line.slice(0, Math.max(cut, 0)).trim(), url: line.slice(cut + 1) };
  });
  return { homeBlocks: form.getAll('homeBlocks').map(String), footerLinks };
}

/** Свой домен сайта базы (план HDK3, Д3): задать или снять. */
export async function saveDomainAction(form: FormData): Promise<void> {
  const remove = form.get('remove') !== null;
  await domainResult(form, async (staff, code) => {
    await saveSiteDomain(staff, { code, domain: remove ? null : text(form, 'domain') });
    return remove ? 'removed' : 'saved';
  });
}

/** Портал сам открывает сайт по домену и запоминает, что увидел. */
export async function checkDomainAction(form: FormData): Promise<void> {
  await domainResult(form, async (staff, code) => {
    await checkSiteDomain(staff, { code });
    return 'checked';
  });
}

async function domainResult(form: FormData, action: (staff: Awaited<ReturnType<typeof requireStaffActor>>, code: string) => Promise<string>): Promise<never> {
  const staff = await requireStaffActor();
  const page = await getLocale();
  const code = safeCode(text(form, 'code'));
  if (!code) resultRedirect(`/${page}/agent/kb/spaces`);
  let result: string;
  try {
    result = await action(staff, code);
  } catch (error) {
    if (!isHdkError(error)) throw error;
    result = error.code === 'conflict' && !form.has('domain') ? 'conflict' : error.code === 'conflict' ? 'taken' : error.code;
  }
  resultRedirect(`/${page}/agent/kb/spaces/${code}?domain=${result}`);
}
