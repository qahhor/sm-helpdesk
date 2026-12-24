import 'server-only';

// Модуль hdu, слой api: точки входа модуля для страниц, серверных действий и обработчиков
// (docs/naming.md, раздел 5). Каждая функция проверяет актора, права и данные и вызывает слой core.
// Страницы и интерфейс импортируют модуль только отсюда: это проверяет линтер.

export {
  acknowledgePolicyOfRequest,
  confirmEmailOfRequest,
  currentClient,
  currentClientName,
  currentStaff,
  mySessions,
  policyNoticePath,
  requireClientActor,
  requireSignedInClient,
  requireStaffActor,
  revokeMySessionOfRequest,
  rememberMyLocale,
  revokeOtherSessionsOfRequest,
  signedInKind,
  signedInName,
  signOut,
  switchOrganizationOfRequest,
  touchStaffActivity,
} from './api/actor';
export {
  addOrgDomain,
  type ClientContext,
  getOrganization,
  isBlockedByDisabledServer,
  listMyOrganizations,
  listOrgDomains,
  removeOrgDomain,
  type MyOrganization,
  type OrgRow,
  otherOrganizationActors,
  searchOrganizations,
  listOrganizations,
  ORG_PAGE_SIZE,
  setOrgAiProcessing,
  setOrgChat,
  setOrgSurvey,
  setOrgSmartup,
  clientSmartup,
  ORG_SMARTUP_MODULES_MAX,
  clientChatEnabled,
  setOrgContractEnd,
  updateOrganization,
} from './api/orgs';
export { anonymizeAccount, anonymizedAccountName } from './api/accounts';
export type { OrgScope } from './api/scope';
export type { SessionView } from './api/sessions';
export { handleAuthRequest } from './api/auth-route';
export { acknowledgePolicy, completeWelcome, confirmEmail, dismissHints, hintsPending, requestEmailConfirmation } from './api/email';
export {
  acceptInvitation,
  describeInvitation,
  type InvitationView,
  inviteGuest,
  inviteMember,
  listInvitations,
  revokeInvitation,
} from './api/invitations';
export { completeLoginLink, requestLoginLink } from './api/login-link';
export {
  completeTelegramLogin,
  getBotLink,
  getTelegramLink,
  handleTelegramUpdate,
  rememberLocale,
  startTelegramLink,
  startTelegramLinkOfRequest,
  telegramEnabled,
  unlinkTelegram,
} from './api/telegram';
export { changeMemberRole, memberForStaff, memberOfOrg, type MembersPage, type MemberView, pageMembers, pageMembersForStaff, setMemberState } from './api/members';
export { nextRequest } from './api/next-request';
export type { RequestInfo, SessionData } from './api/request';
export type { StaffContext } from './api/session';
// Сотрудники в разделе "Настройки" (FR-ADM-03).
export { HUMAN_STAFF_ROLES, type HumanStaffRole } from './pref';
export {
  changeStaffRole,
  inviteStaffByMail,
  listStaff,
  listStaffInvitations,
  resetStaffByMail,
  resendStaffInvitation,
  revokeStaffInvitation,
  setStaffState,
  type StaffInvitationRow,
  type StaffRow,
} from './api/staff-manage';
export { ROLE_MATRIX, type RoleAccess, type RoleMatrixRow } from './api/role-matrix';
// Реестр серверов Smartup в разделе "Настройки" (FR-ADM-01).
export {
  addServer,
  checkServer,
  createContextSecret,
  createPushSecret,
  disableServer,
  enableServer,
  getServer,
  listServers,
  serverCallbackUrl,
  updateServer,
  updatePushSettings,
  updateWidgetSettings,
  widgetSnippet,
  type ServerCheck,
  type ServerDetails,
  type ServerIssue,
  type ServerView,
  type ServerPush,
  type ServerWidget,
} from './api/servers';
export { describeLoginServer, forgetServer, type LoginServerState, rememberServer, startSmartupSignIn } from './api/sso';
export {
  acceptStaffInvitation,
  changeStaffPassword,
  describeStaffInvitation,
  signInStaff,
  type StaffSignInResult,
  verifyStaffCode,
} from './api/staff';
export { inviteStaff, resetStaff } from './api/staff-admin';
export { getStaffSecondFactor, setStaffSecondFactor, staffSecondFactorPolicy } from './api/second-factor';
export {
  type AssignableStaff,
  findOrgIds,
  findUserIds,
  listAssignableStaff,
  listStaffDirectory,
  type OrgSummary,
  type StaffMember,
  orgSummaries,
  verifiedEmails,
} from './api/staff-lookup';
export { HduError, type HduErrorCode, isHduError } from './error';
export { needsPolicyNotice, safeReturnPath } from './util';
// Имена людей для других модулей (обращения): только те, кого актор вправе видеть.
export { namesOf } from './api/members';
export { auditFilterNames, exportAuditNamed, listAuditNamed, type NamedAuditRow } from './api/audit-view';
export { BILLING_SYNC_BATCH, linkOrgBilling, type OrgBillingSnapshot, type OrgBillingView, orgBillingView, refreshOrgBilling, searchBillingInstances, syncOrgBilling, unlinkOrgBilling } from './api/billing';
export { type OrgClientTasks, orgClientTasks } from './api/client-tasks';
export { checkHrmConnection, HRM_KPI_EXPORT_SETTING, hrmKpiExportTargets, type HrmSettingsView, hrmSettingsView, hrmWeek, type HrmStaffRow, linkStaffHrm, sendHrmKpi, setHrmKpiExport, staffWorkdays, syncHrmWorkdays, unlinkStaffHrm } from './api/hrm';
export { type HrmKpiRow } from './hrm/types';
