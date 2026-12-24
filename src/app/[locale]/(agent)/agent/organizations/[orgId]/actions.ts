'use server';

import { orgListReturn, withOrgList } from '../desk';
import { redirect } from 'next/navigation';
import { getLocale } from 'next-intl/server';
import { z } from 'zod';
import { confirmCallPerson } from '@/modules/hdh/api/timeline-identity';
import { isHdhError } from '@/modules/hdh/api/calls';
import { forgetPersonCallTraces } from '@/modules/hdh/api/recordings';
import { anonymizeIdeaAuthor } from '@/modules/hdi/api/anonymize';
import { anonymizeCommentAuthor } from '@/modules/hdk/api/comments';
import { setMemberPhone } from '@/modules/hdu/api/phones';
import { listActiveModules } from '@/modules/hdr/api';
import { isHdtError, setPilotOrg } from '@/modules/hdt/api';
import {
  addOrgDomain,
  anonymizeAccount,
  changeMemberRole,
  inviteMember,
  isHduError,
  linkOrgBilling,
  refreshOrgBilling,
  unlinkOrgBilling,
  requireStaffActor,
  removeOrgDomain,
  revokeInvitation,
  setMemberState,
  setOrgAiProcessing,
  setOrgChat,
  setOrgSurvey,
  setOrgContractEnd,
  setOrgSmartup,
  type StaffContext,
  updateOrganization,
} from '@/modules/hdu/api';

// Действия карточки организации в рабочем месте. Организацию сотрудник называет сам (из адреса страницы),
// права проверяет модуль: care и admin, смена роли со свежим входом.

// Итог возвращает на вкладку карточки, где стоит форма (решение 0306): "Люди" или "Настройки".
const PEOPLE = '&tab=people';
const SETTINGS = '&tab=settings';

async function run(formData: FormData, action: (staff: StaffContext, orgId: string) => Promise<void>, done: string, extra = ''): Promise<never> {
  const staff = await requireStaffActor();
  const locale = await getLocale();
  const orgId = z.uuid().safeParse(formData.get('orgId'));
  if (!orgId.success) redirect(`/${locale}/agent/organizations`);
  const page = `/${locale}/agent/organizations/${orgId.data}`;
  const memberQuery = formData.get('mq');
  if (extra === PEOPLE && typeof memberQuery === 'string' && memberQuery.trim()) {
    extra += '&' + new URLSearchParams({ mq: memberQuery.trim().slice(0, 100) });
  }
  const list = formData.get('list');
  const listHref = orgListReturn(typeof list === 'string' ? list : undefined);
  try {
    await action(staff, orgId.data);
  } catch (error) {
    if (!isHduError(error) && !isHdtError(error) && !isHdhError(error)) throw error;
    redirect(withOrgList(`${page}?error=${error.code}${extra}`, listHref));
  }
  redirect(withOrgList(`${page}?done=${done}${extra}`, listHref));
}

export async function confirmCallPersonAction(form: FormData): Promise<void> {
  const filters = new URLSearchParams({ tab: 'channels' });
  for (const key of ['person', 'before', 'owner', 'kind', 'channel', 'outcome', 'from', 'to', 'memberQuery']) {
    const value = z.string().max(100).safeParse(form.get('filter.' + key));
    if (value.success && value.data) filters.set(key, value.data);
  }
  await run(form, (staff, orgId) => confirmCallPerson(staff, {
    orgId, callId: form.get('callId'), revision: form.get('revision'), person: form.get('person'), basis: form.get('basis'),
  }), 'personChecked', '&' + filters.toString());
}

/** Смена роли участника (FR-ID-13): только care и admin, вход не старше 15 минут. */
export async function changeRoleAction(formData: FormData): Promise<void> {
  await run(formData, (staff, orgId) => changeMemberRole(staff, { orgId, userId: formData.get('userId'), role: formData.get('role') }), 'roleChanged', PEOPLE);
}

/** Номер телефона участника (веха C1, решение 5): по нему бот узнаёт человека, поделившегося номером. */
export async function setMemberPhoneAction(formData: FormData): Promise<void> {
  const phone = formData.get('phone');
  const cleared = typeof phone !== 'string' || phone.trim() === '';
  await run(formData, (staff, orgId) => setMemberPhone(staff, { orgId, userId: formData.get('userId'), phone: phone ?? '' }), cleared ? 'phoneCleared' : 'phoneSaved', PEOPLE);
}

/** Отключить или включить участника (пункт 12 таблицы решений M1). */
export async function setMemberStateStaffAction(formData: FormData): Promise<void> {
  const state = formData.get('state');
  await run(formData, (staff, orgId) => setMemberState({ ctx: staff, orgId }, { userId: formData.get('userId'), state }), state === 'active' ? 'enabled' : 'disabled', PEOPLE);
}

/** Приглашение в организацию клиента от имени сотрудника. */
export async function inviteStaffAction(formData: FormData): Promise<void> {
  const locale = await getLocale();
  await run(
    formData,
    async (staff, orgId) => {
      await inviteMember({ ctx: staff, orgId }, { email: formData.get('email'), role: formData.get('role'), locale });
    },
    'invited',
    PEOPLE,
  );
}

/** Отзыв ждущего приглашения. */
export async function revokeStaffAction(formData: FormData): Promise<void> {
  await run(formData, (staff, orgId) => revokeInvitation({ ctx: staff, orgId }, formData.get('invitationId')), 'revoked', PEOPLE);
}

/** Категория клиента (FR-ADM-02): care и admin. */
export async function updateOrgSettingsAction(formData: FormData): Promise<void> {
  const category = formData.get('category');
  await run(formData, (staff, orgId) => updateOrganization(staff, { orgId, category: category === '' ? null : category }), 'settingsSaved', SETTINGS);
}

/** AI-обработка организации (план M9, решение 10): включение с датой и основанием согласия, выключение без них. */
export async function setOrgAiAction(formData: FormData): Promise<void> {
  const enabled = formData.get('enabled') === 'true';
  await run(
    formData,
    (staff, orgId) =>
      setOrgAiProcessing(staff, enabled ? { orgId, enabled, consentOn: formData.get('consentOn'), consentRef: formData.get('consentRef') } : { orgId, enabled }),
    enabled ? 'aiEnabled' : 'aiDisabled',
    SETTINGS,
  );
}

/** Чат с поддержкой организации (решение 0304): care и admin со свежим входом. */
export async function setOrgChatAction(formData: FormData): Promise<void> {
  const enabled = formData.get('enabled') === 'true';
  await run(formData, (staff, orgId) => setOrgChat(staff, { orgId, enabled }), enabled ? 'chatEnabled' : 'chatDisabled', SETTINGS);
}

/** Опрос оценки организации (решение 0658): care и admin со свежим входом. */
export async function setOrgSurveyAction(formData: FormData): Promise<void> {
  const enabled = formData.get('enabled') === 'true';
  await run(formData, (staff, orgId) => setOrgSurvey(staff, { orgId, enabled }), enabled ? 'surveyOn' : 'surveyOff', SETTINGS);
}

/** Модули и версия Smartup организации (план EXT1-4, KX-1, решение 0344): care и admin со свежим входом. */
export async function setOrgSmartupAction(formData: FormData): Promise<void> {
  const moduleIds = formData.getAll('moduleIds').filter((v): v is string => typeof v === 'string');
  const version = formData.get('version');
  await run(
    formData,
    async (staff, orgId) => {
      const active = (await listActiveModules(staff.actor, 'ru')).map((m) => m.moduleId);
      await setOrgSmartup(staff, { orgId, moduleIds, version: typeof version === 'string' ? version.trim() : '' }, active);
    },
    'smartupSaved',
    SETTINGS,
  );
}

/** Дата окончания договора (ТЗ 14.6; волна 7, T2): администратор со свежим входом. Пустое поле снимает дату. */
export async function setContractEndAction(formData: FormData): Promise<void> {
  const day = formData.get('contractEndsOn');
  const cleared = formData.get('clear') === '1' || day === '';
  await run(formData, (staff, orgId) => setOrgContractEnd(staff, { orgId, contractEndsOn: cleared ? null : day }), cleared ? 'contractCleared' : 'contractSaved', SETTINGS);
}

/** Обезличить учётную запись участника по запросу (ТЗ 14.6; волна 7, T2): администратор со свежим входом. */
export async function anonymizeMemberAction(formData: FormData): Promise<void> {
  await run(
    formData,
    async (staff) => {
      const userId = formData.get('userId');
      const { name } = await anonymizeAccount(staff, { userId });
      // Снимок имени автора в идеях получает то же обезличенное имя (повтор действия доделывает этот шаг).
      await anonymizeIdeaAuthor(staff, { userId, name });
      // Имя автора в комментариях к статьям снимается, сами комментарии остаются (веха K3, задача В2).
      await anonymizeCommentAuthor(staff, { userId });
      // Ссылки на записи и расшифровки его звонков и голосовых сообщений удаляются сразу (веха C7, решение 0273).
      await forgetPersonCallTraces(staff, { userId });
    },
    'anonymized',
    PEOPLE,
  );
}

/** Пилотная организация для сводки пилота (план M9, решение 11): администратор со свежим входом. */
export async function setPilotAction(formData: FormData): Promise<void> {
  const pilot = formData.get('pilot') === 'true';
  await run(formData, (staff, orgId) => setPilotOrg(staff, { orgId, pilot }), pilot ? 'pilotOn' : 'pilotOff', SETTINGS);
}

/** Домен почты организации (FR-EM-06): только care и admin, домены общих почтовых служб не принимаются. */
export async function addDomainAction(formData: FormData): Promise<void> {
  await run(formData, (staff, orgId) => addOrgDomain(staff, { orgId, domain: formData.get('domain') }), 'domainAdded', `&domain=1${SETTINGS}`);
}

export async function removeDomainAction(formData: FormData): Promise<void> {
  await run(formData, (staff, orgId) => removeOrgDomain(staff, { orgId, domain: formData.get('domain') }), 'domainRemoved', `&domain=1${SETTINGS}`);
}

// Лицензия из биллинга Smartup (план INT1, шаг INT1-2, решение 0433): Customer Care и администратор. Итог со своими
// текстами в orgs.billing (метка billing=1), на вкладке "Настройки".
const BILLING = `&billing=1${SETTINGS}`;

/** Привязать организацию к установке из найденных: установка читается из биллинга заново. */
export async function linkBillingAction(formData: FormData): Promise<void> {
  await run(formData, (staff, orgId) => linkOrgBilling(staff, { orgId, instanceId: formData.get('instanceId') }), 'billingLinked', BILLING);
}

/** Обновить снимок установки сейчас. */
export async function refreshBillingAction(formData: FormData): Promise<void> {
  await run(formData, (staff, orgId) => refreshOrgBilling(staff, orgId), 'billingRefreshed', BILLING);
}

/** Снять привязку к установке. */
export async function unlinkBillingAction(formData: FormData): Promise<void> {
  await run(formData, (staff, orgId) => unlinkOrgBilling(staff, orgId), 'billingUnlinked', BILLING);
}
