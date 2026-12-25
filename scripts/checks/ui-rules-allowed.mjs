// Белый список правил оформления (план HDK1, Д13 и Д1): старые нарушения правил таблиц стилей, загрузчиков и
// заголовков h1-h3 с размером text-lg,
// найденные замером по всему репозиторию при включении правил. Счёт идёт по файлу и правилу, а не по строке:
// номера строк сдвигаются при любой правке. Новое нарушение сверх числа показывает все строки правила в файле.
// Нарушений стало меньше: запись устарела, pnpm check просит уменьшить число (список только сокращается).

/** @typedef {Record<string, Record<string, number>>} UiAllowed */

/** До HDK1 Д13: нарушения вне модуля hdk, которые были в репозитории до включения правил. */
/** @type {UiAllowed} */
export const UI_ALLOWED_BEFORE_D13 = {
  // Живой логотип: геометрия знака и слова, циклы анимации 240 с и задержки, слои частей логотипа (до HDK1 Д13).
  'src/ui/brand/live-logo.css': { 'css-physical': 8, 'css-z-index': 3, 'css-duration': 7, 'css-px': 2 },
  // Редактор документов: рамки фокуса 2px, полоса цитаты 4px, подчёркивание ссылки, точка перелома 600px (до HDK1 Д13).
  'src/ui/doc/editor/editor.css': { 'css-px': 10 },
  // Загрузчик виджета: отступ превью ответа padding:12px 4px 12px 16px вместо padding-block и padding-inline (до HDK1 Д13).
  'src/widget/loader.js': { 'css-physical': 1 },
  // Заголовки h1-h3 с размером text-lg мимо SectionTitle и PageTitle (план HDK1, Д1): старые места вне модуля hdk.
  'src/app/[locale]/(agent)/agent/account/page.tsx': { 'heading-size': 4 },
  'src/app/[locale]/(agent)/agent/announcements/page.tsx': { 'heading-size': 1 },
  'src/app/[locale]/(agent)/agent/ideas/[number]/StaffComments.tsx': { 'heading-size': 1 },
  'src/app/[locale]/(agent)/agent/ideas/[number]/page.tsx': { 'heading-size': 5 },
  'src/app/[locale]/(agent)/agent/ideas/cycles/page.tsx': { 'heading-size': 2 },
  'src/app/[locale]/(agent)/agent/settings/rules/BuiltinRules.tsx': { 'heading-size': 1 },
  'src/app/[locale]/(agent)/agent/settings/rules/[ruleId]/page.tsx': { 'heading-size': 1 },
  'src/app/[locale]/(auth)/staff/login/StaffLoginForm.tsx': { 'heading-size': 1 },
  'src/app/[locale]/(dev)/dev/editor/page.tsx': { 'heading-size': 2 },
  'src/app/[locale]/(portal)/ideas/[number]/IdeaComments.tsx': { 'heading-size': 1 },
  'src/app/[locale]/(portal)/ideas/cycles/page.tsx': { 'heading-size': 1 },
  'src/app/[locale]/(portal)/org/page.tsx': { 'heading-size': 5 },
  'src/app/[locale]/(portal)/problems/page.tsx': { 'heading-size': 1 },
  'src/app/[locale]/(portal)/settings/ChannelsSection.tsx': { 'heading-size': 1 },
  'src/app/[locale]/(portal)/settings/EmailSection.tsx': { 'heading-size': 1 },
  'src/app/[locale]/(portal)/settings/WhatsAppSection.tsx': { 'heading-size': 1 },
  'src/app/[locale]/(portal)/settings/page.tsx': { 'heading-size': 1 },
  'src/app/[locale]/(public)/legal/privacy/page.tsx': { 'heading-size': 1 },
  'src/app/global-error.tsx': { 'heading-size': 1 },
  'src/ui/site-chat/SiteChat.tsx': { 'heading-size': 1 },
  'src/ui/ticket/RateFields.tsx': { 'heading-size': 1 },
};

/** hdk: исправить в HDK1 Е. Нарушения внутри модуля hdk (src/modules/hdk, src/ui/kb, src/ui/reader, src/ui/widget,
 * src/app/**\/kb, src/app/**\/help). */
/** @type {UiAllowed} */
export const UI_ALLOWED_HDK_E = {
  // Замер при включении правил (план HDK1, Д13): в файлах модуля hdk нарушений новых правил нет.
};

/** HDA2, Д2: голые ячейки <td в экранах сотрудника вне модуля hda (показатели, организации, настройки почты и другие).
 * Экраны модуля hda переведены на Td; остальные переходят при следующей правке своего экрана. */
/** @type {UiAllowed} */
export const UI_ALLOWED_HDA2_D2 = {
  'src/app/[locale]/(agent)/agent/kb/glossary/page.tsx': { 'raw-td': 1 },
  'src/app/[locale]/(agent)/agent/metrics/channels/page.tsx': { 'raw-td': 15 },
  'src/app/[locale]/(agent)/agent/metrics/clients/page.tsx': { 'raw-td': 6 },
  'src/app/[locale]/(agent)/agent/metrics/knowledge/page.tsx': { 'raw-td': 18 },
  'src/app/[locale]/(agent)/agent/metrics/lines/page.tsx': { 'raw-td': 23 },
  'src/app/[locale]/(agent)/agent/metrics/nps/page.tsx': { 'raw-td': 9 },
  'src/app/[locale]/(agent)/agent/metrics/pilot/page.tsx': { 'raw-td': 3 },
  'src/app/[locale]/(agent)/agent/metrics/quality/page.tsx': { 'raw-td': 13 },
  'src/app/[locale]/(agent)/agent/metrics/trend/page.tsx': { 'raw-td': 8 },
  'src/app/[locale]/(agent)/agent/settings/mail/queue/QueueTable.tsx': { 'raw-td': 11 },
  'src/app/[locale]/(agent)/agent/solutions/[number]/workspace/panels/History.tsx': { 'raw-td': 6 },
  'src/app/[locale]/(agent)/agent/kb/report/page.tsx': { 'raw-td': 1 },
};

/** HDC2, У2 и У3: лист требований к экрану (docs/design/hub-system.md). Сырое поле поиска, голый <th в экранах сотрудника,
 * окно браузера вместо ConfirmDialog и движение без motion-safe, какими они были при включении правил. Экран сокращает
 * свою запись при проходе UX9; новых записей не добавляем. */
/** @type {UiAllowed} */
export const UI_ALLOWED_HDC2 = {
  'src/app/[locale]/(agent)/agent/ai-review/page.tsx': { 'raw-search': 1 },
  'src/app/[locale]/(agent)/agent/calls/page.tsx': { 'raw-search': 1 },
  'src/app/[locale]/(agent)/agent/candidates/CandidateFilters.tsx': { 'raw-search': 1 },
  'src/app/[locale]/(agent)/agent/chats/ChatInbox.tsx': { 'raw-search': 1 },
  'src/app/[locale]/(agent)/agent/client-care/CareControls.tsx': { 'raw-search': 1 },
  'src/app/[locale]/(agent)/agent/client-care/CaseList.tsx': { 'raw-th': 1 },
  'src/app/[locale]/(agent)/agent/client-care/page.tsx': { 'raw-search': 1 },
  'src/app/[locale]/(agent)/agent/code-knowledge/CodeFilters.tsx': { 'raw-search': 1 },
  'src/app/[locale]/(agent)/agent/code-knowledge/DirectorySearch.tsx': { 'raw-search': 1 },
  'src/app/[locale]/(agent)/agent/contacts/Filters.tsx': { 'raw-search': 1 },
  'src/app/[locale]/(agent)/agent/contacts/Form.tsx': { 'raw-search': 1 },
  'src/app/[locale]/(agent)/agent/contacts/Management.tsx': { 'raw-search': 1 },
  'src/app/[locale]/(agent)/agent/contacts/Participant.tsx': { 'raw-search': 2 },
  'src/app/[locale]/(agent)/agent/contacts/QualityQueue.tsx': { 'raw-search': 1 },
  'src/app/[locale]/(agent)/agent/contacts/ScriptDirectory.tsx': { 'raw-search': 1 },
  'src/app/[locale]/(agent)/agent/contacts/ScriptEditor.tsx': { 'native-dialog': 1 },
  'src/app/[locale]/(agent)/agent/dev-tasks/TaskFilters.tsx': { 'raw-search': 1 },
  'src/app/[locale]/(agent)/agent/dev-tasks/TaskPanel.tsx': { 'raw-search': 1 },
  'src/app/[locale]/(agent)/agent/digests/page.tsx': { 'raw-search': 1 },
  'src/app/[locale]/(agent)/agent/ideas/[number]/page.tsx': { 'raw-th': 1 },
  'src/app/[locale]/(agent)/agent/ideas/cycles/page.tsx': { 'raw-th': 1 },
  'src/app/[locale]/(agent)/agent/ideas/page.tsx': { 'raw-search': 1, 'raw-th': 1 },
  'src/app/[locale]/(agent)/agent/kb/KbFilters.tsx': { 'raw-search': 1 },
  'src/app/[locale]/(agent)/agent/kb/attention/page.tsx': { 'raw-th': 1 },
  'src/app/[locale]/(agent)/agent/kb/blocks/page.tsx': { 'raw-th': 1 },
  'src/app/[locale]/(agent)/agent/kb/gaps/page.tsx': { 'raw-th': 2 },
  'src/app/[locale]/(agent)/agent/kb/glossary/page.tsx': { 'raw-search': 1, 'raw-th': 1 },
  'src/app/[locale]/(agent)/agent/kb/links/page.tsx': { 'raw-th': 1 },
  'src/app/[locale]/(agent)/agent/kb/page.tsx': { 'raw-th': 1 },
  'src/app/[locale]/(agent)/agent/kb/read/_view/KbReadPage.tsx': { 'raw-search': 1 },
  'src/app/[locale]/(agent)/agent/kb/report/page.tsx': { 'raw-th': 1 },
  'src/app/[locale]/(agent)/agent/kb/spaces/[code]/LevelsTable.tsx': { 'raw-th': 1 },
  'src/app/[locale]/(agent)/agent/kb/spaces/page.tsx': { 'raw-th': 1 },
  'src/app/[locale]/(agent)/agent/kb/tasks/TaskFilters.tsx': { 'raw-search': 1 },
  'src/app/[locale]/(agent)/agent/kb/templates/page.tsx': { 'raw-th': 1 },
  'src/app/[locale]/(agent)/agent/metrics/AiStaffBlock.tsx': { 'raw-th': 1 },
  'src/app/[locale]/(agent)/agent/metrics/ai/page.tsx': { 'raw-th': 1 },
  'src/app/[locale]/(agent)/agent/metrics/channels/page.tsx': { 'raw-th': 3 },
  'src/app/[locale]/(agent)/agent/metrics/clients/page.tsx': { 'raw-th': 8 },
  'src/app/[locale]/(agent)/agent/metrics/knowledge/page.tsx': { 'raw-th': 10 },
  'src/app/[locale]/(agent)/agent/metrics/lines/page.tsx': { 'raw-th': 5 },
  'src/app/[locale]/(agent)/agent/metrics/nps/page.tsx': { 'raw-th': 14 },
  'src/app/[locale]/(agent)/agent/metrics/pilot/page.tsx': { 'raw-th': 1 },
  'src/app/[locale]/(agent)/agent/metrics/quality/page.tsx': { 'raw-th': 19 },
  'src/app/[locale]/(agent)/agent/metrics/staff/StaffTable.tsx': { 'raw-search': 1 },
  'src/app/[locale]/(agent)/agent/metrics/trend/page.tsx': { 'raw-th': 10 },
  'src/app/[locale]/(agent)/agent/organizations/OrgFilters.tsx': { 'raw-search': 1 },
  'src/app/[locale]/(agent)/agent/organizations/[orgId]/OrgChannels.tsx': { 'raw-search': 1 },
  'src/app/[locale]/(agent)/agent/organizations/[orgId]/OrgPeople.tsx': { 'raw-search': 1 },
  'src/app/[locale]/(agent)/agent/organizations/[orgId]/RecentTickets.tsx': { 'raw-search': 1 },
  'src/app/[locale]/(agent)/agent/playbooks/GuideLibrary.tsx': { 'raw-search': 1 },
  'src/app/[locale]/(agent)/agent/problems/ProblemFilters.tsx': { 'raw-search': 1 },
  'src/app/[locale]/(agent)/agent/problems/[number]/TicketDesk.tsx': { 'raw-search': 1 },
  'src/app/[locale]/(agent)/agent/queues/page.tsx': { 'raw-search': 1, 'raw-th': 1 },
  'src/app/[locale]/(agent)/agent/releases/ReleaseTable.tsx': { 'raw-search': 1 },
  'src/app/[locale]/(agent)/agent/releases/ReleaseWorkPanel.tsx': { 'raw-search': 1 },
  'src/app/[locale]/(agent)/agent/settings/agents/TokenForm.tsx': { 'raw-search': 1 },
  'src/app/[locale]/(agent)/agent/settings/agents/TokenList.tsx': { 'raw-th': 1 },
  'src/app/[locale]/(agent)/agent/settings/ai/AiTabForm.tsx': { 'native-dialog': 1, 'raw-search': 1 },
  'src/app/[locale]/(agent)/agent/settings/audit/AuditToolbar.tsx': { 'raw-search': 1 },
  'src/app/[locale]/(agent)/agent/settings/channels/ChannelDirectory.tsx': { 'raw-search': 1, 'raw-th': 2 },
  'src/app/[locale]/(agent)/agent/settings/channels/ExtensionDirectory.tsx': { 'raw-search': 1 },
  'src/app/[locale]/(agent)/agent/settings/channels/GroupsSection.tsx': { 'raw-search': 1, 'raw-th': 1 },
  'src/app/[locale]/(agent)/agent/settings/hrm/page.tsx': { 'raw-search': 1 },
  'src/app/[locale]/(agent)/agent/settings/knowledge/page.tsx': { 'raw-search': 1 },
  'src/app/[locale]/(agent)/agent/settings/macros/page.tsx': { 'raw-search': 1, 'raw-th': 1 },
  'src/app/[locale]/(agent)/agent/settings/mail/AddressLimits.tsx': { 'raw-search': 1 },
  'src/app/[locale]/(agent)/agent/settings/mail/queue/QueueTable.tsx': { 'raw-th': 11 },
  'src/app/[locale]/(agent)/agent/settings/mail/queue/page.tsx': { 'raw-search': 1 },
  'src/app/[locale]/(agent)/agent/settings/modules/page.tsx': { 'raw-th': 1 },
  'src/app/[locale]/(agent)/agent/settings/page.tsx': { 'raw-search': 1 },
  'src/app/[locale]/(agent)/agent/settings/rules/RuleEditor.tsx': { 'raw-search': 1 },
  'src/app/[locale]/(agent)/agent/settings/rules/page.tsx': { 'raw-th': 1, 'raw-search': 1 },
  'src/app/[locale]/(agent)/agent/settings/staff/DirectoryToolbar.tsx': { 'raw-search': 1 },
  'src/app/[locale]/(agent)/agent/settings/staff/StaffRecords.tsx': { 'raw-th': 10 },
  'src/app/[locale]/(agent)/agent/settings/staff/page.tsx': { 'raw-th': 3 },
  'src/app/[locale]/(agent)/agent/settings/tags/TagFilters.tsx': { 'raw-search': 1 },
  'src/app/[locale]/(agent)/agent/settings/templates/page.tsx': { 'raw-search': 1, 'raw-th': 1 },
  'src/app/[locale]/(agent)/agent/solutions/[number]/workspace/panels/History.tsx': { 'raw-th': 1 },
  'src/app/[locale]/(agent)/agent/solutions/[number]/workspace/panels/MediaPicker.tsx': { 'raw-search': 1 },
  'src/app/[locale]/(agent)/agent/solutions/[number]/workspace/panels/ReusablePicker.tsx': { 'raw-search': 1 },
  'src/app/[locale]/(agent)/agent/tickets/[number]/ArticlePicker.tsx': { 'raw-search': 1 },
  'src/app/[locale]/(agent)/agent/tickets/[number]/Composer.tsx': { 'native-dialog': 1 },
  'src/app/[locale]/(agent)/agent/tickets/[number]/MacroMenuContent.tsx': { 'raw-search': 1 },
  'src/app/[locale]/(agent)/agent/tickets/new/StaffTicketForm.tsx': { 'native-dialog': 1, 'raw-search': 1 },
  'src/app/[locale]/(agent)/agent/tickets/new/page.tsx': { 'raw-search': 1 },
  'src/app/[locale]/(portal)/ideas/page.tsx': { 'raw-search': 1 },
  'src/app/[locale]/(portal)/org/page.tsx': { 'raw-search': 1 },
  'src/app/[locale]/(portal)/tickets/(list)/page.tsx': { 'raw-search': 1 },
  'src/app/[locale]/(portal)/tickets/new/ModulePicker.tsx': { 'raw-search': 1 },
  'src/ui/agent/AgentHotkeys.tsx': { 'raw-search': 1 },
  'src/ui/agent/CommandPalette.tsx': { 'raw-search': 1 },
  'src/ui/doc/editor/SolutionEditor.tsx': { 'native-dialog': 6 },
  'src/ui/kb/SearchBox.tsx': { 'raw-search': 2 },
  'src/ui/widget/HelpView.tsx': { 'raw-search': 1 },
  'src/ui/widget/TicketsView.tsx': { 'raw-search': 1 },
};

/** HDC2, решение 0674: подзаголовки h2-h4 с начертанием вручную и карточки мимо Card, какими они были при расширении
 * правил. Экран сокращает свою запись при следующей правке; новых записей не добавляем. */
/** @type {UiAllowed} */
export const UI_ALLOWED_HDC2_VIEW = {
  'src/app/[locale]/(agent)/agent/ai-review/ReviewWorkspace.tsx': { 'card-idiom': 2 },
  'src/app/[locale]/(agent)/agent/ai-review/page.tsx': { 'card-idiom': 2, 'raw-heading': 1 },
  'src/app/[locale]/(agent)/agent/calls/CallCard.tsx': { 'raw-heading': 2 },
  'src/app/[locale]/(agent)/agent/calls/TranscriptBlock.tsx': { 'raw-heading': 1 },
  'src/app/[locale]/(agent)/agent/calls/page.tsx': { 'card-idiom': 1 },
  'src/app/[locale]/(agent)/agent/chats/ChatInbox.tsx': { 'card-idiom': 1 },
  'src/app/[locale]/(agent)/agent/client-care/prevention/Trends.tsx': { 'raw-heading': 5 },
  'src/app/[locale]/(agent)/agent/client-care/prevention/page.tsx': { 'raw-heading': 4 },
  'src/app/[locale]/(agent)/agent/client-care/preview/page.tsx': { 'raw-heading': 3 },
  'src/app/[locale]/(agent)/agent/client-care/report/Analytics.tsx': { 'raw-heading': 1 },
  'src/app/[locale]/(agent)/agent/client-care/report/Losses.tsx': { 'raw-heading': 2 },
  'src/app/[locale]/(agent)/agent/client-care/report/MonthImport.tsx': { 'card-idiom': 1, 'raw-heading': 1 },
  'src/app/[locale]/(agent)/agent/client-care/report/WarningResults.tsx': { 'raw-heading': 5 },
  'src/app/[locale]/(agent)/agent/code-knowledge/[key]/page.tsx': { 'card-idiom': 1 },
  'src/app/[locale]/(agent)/agent/contacts/CampaignDetail.tsx': { 'raw-heading': 4 },
  'src/app/[locale]/(agent)/agent/contacts/ContactLab.tsx': { 'raw-heading': 2 },
  'src/app/[locale]/(agent)/agent/contacts/ContactPanel.tsx': { 'raw-heading': 1 },
  'src/app/[locale]/(agent)/agent/contacts/Conversation.tsx': { 'raw-heading': 4 },
  'src/app/[locale]/(agent)/agent/contacts/Management.tsx': { 'raw-heading': 3 },
  'src/app/[locale]/(agent)/agent/contacts/Quality.tsx': { 'raw-heading': 2 },
  'src/app/[locale]/(agent)/agent/contacts/QualityQueue.tsx': { 'card-idiom': 1, 'raw-heading': 1 },
  'src/app/[locale]/(agent)/agent/contacts/ReportCompare.tsx': { 'raw-heading': 3 },
  'src/app/[locale]/(agent)/agent/contacts/ReportRecords.tsx': { 'raw-heading': 3 },
  'src/app/[locale]/(agent)/agent/contacts/ScriptDirectory.tsx': { 'raw-heading': 1 },
  'src/app/[locale]/(agent)/agent/contacts/ScriptEditor.tsx': { 'raw-heading': 3 },
  'src/app/[locale]/(agent)/agent/contacts/Tasks.tsx': { 'raw-heading': 1 },
  'src/app/[locale]/(agent)/agent/digests/ReviewSummary.tsx': { 'card-idiom': 1 },
  'src/app/[locale]/(agent)/agent/digests/[id]/page.tsx': { 'card-idiom': 2, 'raw-heading': 3 },
  'src/app/[locale]/(agent)/agent/digests/page.tsx': { 'card-idiom': 2, 'raw-heading': 1 },
  'src/app/[locale]/(agent)/agent/ideas/[number]/page.tsx': { 'card-idiom': 1 },
  'src/app/[locale]/(agent)/agent/metrics/AiStaffBlock.tsx': { 'raw-heading': 2 },
  'src/app/[locale]/(agent)/agent/metrics/_view/ApiComparison.tsx': { 'card-idiom': 1, 'raw-heading': 5 },
  'src/app/[locale]/(agent)/agent/metrics/_view/ContentReport.tsx': { 'card-idiom': 1, 'raw-heading': 2 },
  'src/app/[locale]/(agent)/agent/metrics/_view/Evaluation.tsx': { 'card-idiom': 1 },
  'src/app/[locale]/(agent)/agent/metrics/_view/FlowChart.tsx': { 'card-idiom': 1, 'raw-heading': 1 },
  'src/app/[locale]/(agent)/agent/metrics/_view/KnowledgeCases.tsx': { 'card-idiom': 1, 'raw-heading': 3 },
  'src/app/[locale]/(agent)/agent/metrics/_view/KnowledgeDashboard.tsx': { 'card-idiom': 1, 'raw-heading': 2 },
  'src/app/[locale]/(agent)/agent/metrics/_view/MatchedComparison.tsx': { 'raw-heading': 1 },
  'src/app/[locale]/(agent)/agent/metrics/_view/MetricsShell.tsx': { 'card-idiom': 2 },
  'src/app/[locale]/(agent)/agent/metrics/_view/PublishedExamples.tsx': { 'raw-heading': 1 },
  'src/app/[locale]/(agent)/agent/metrics/_view/ReleaseDashboard.tsx': { 'card-idiom': 1, 'raw-heading': 6 },
  'src/app/[locale]/(agent)/agent/metrics/_view/ReleaseImpact.tsx': { 'card-idiom': 1, 'raw-heading': 5 },
  'src/app/[locale]/(agent)/agent/metrics/_view/RepeatPanel.tsx': { 'card-idiom': 1, 'raw-heading': 1 },
  'src/app/[locale]/(agent)/agent/metrics/_view/ReviewWorkspace.tsx': { 'card-idiom': 1, 'raw-heading': 5 },
  'src/app/[locale]/(agent)/agent/metrics/_view/ServiceReview.tsx': { 'card-idiom': 2, 'raw-heading': 4 },
  'src/app/[locale]/(agent)/agent/metrics/_view/SupportingMaterials.tsx': { 'card-idiom': 1, 'raw-heading': 3 },
  'src/app/[locale]/(agent)/agent/metrics/_view/TezDashboard.tsx': { 'card-idiom': 1, 'raw-heading': 1 },
  'src/app/[locale]/(agent)/agent/metrics/_view/TezPanels.tsx': { 'card-idiom': 1, 'raw-heading': 3 },
  'src/app/[locale]/(agent)/agent/metrics/_view/parts.tsx': { 'card-idiom': 1 },
  'src/app/[locale]/(agent)/agent/metrics/ai/page.tsx': { 'raw-heading': 1 },
  'src/app/[locale]/(agent)/agent/metrics/channels/page.tsx': { 'raw-heading': 6 },
  'src/app/[locale]/(agent)/agent/metrics/clients/page.tsx': { 'raw-heading': 3 },
  'src/app/[locale]/(agent)/agent/metrics/knowledge/page.tsx': { 'card-idiom': 1, 'raw-heading': 9 },
  'src/app/[locale]/(agent)/agent/metrics/lines/page.tsx': { 'raw-heading': 8 },
  'src/app/[locale]/(agent)/agent/metrics/nps/page.tsx': { 'raw-heading': 5 },
  'src/app/[locale]/(agent)/agent/metrics/quality/page.tsx': { 'card-idiom': 1, 'raw-heading': 4 },
  'src/app/[locale]/(agent)/agent/metrics/quality/review/page.tsx': { 'raw-heading': 3 },
  'src/app/[locale]/(agent)/agent/metrics/staff/page.tsx': { 'card-idiom': 1, 'raw-heading': 2 },
  'src/app/[locale]/(agent)/agent/metrics/trend/page.tsx': { 'raw-heading': 2 },
  'src/app/[locale]/(agent)/agent/organizations/[orgId]/EmailDomains.tsx': { 'raw-heading': 1 },
  'src/app/[locale]/(agent)/agent/organizations/[orgId]/OrgBilling.tsx': { 'raw-heading': 1 },
  'src/app/[locale]/(agent)/agent/organizations/[orgId]/OrgChannels.tsx': { 'raw-heading': 3 },
  'src/app/[locale]/(agent)/agent/organizations/[orgId]/OrgPeople.tsx': { 'card-idiom': 1 },
  'src/app/[locale]/(agent)/agent/organizations/[orgId]/OrgSettings.tsx': { 'card-idiom': 1 },
  'src/app/[locale]/(agent)/agent/organizations/[orgId]/OrgSmartupTasks.tsx': { 'card-idiom': 1 },
  'src/app/[locale]/(agent)/agent/page.tsx': { 'card-idiom': 1, 'raw-heading': 1 },
  'src/app/[locale]/(agent)/agent/playbooks/GuideLibrary.tsx': { 'card-idiom': 1 },
  'src/app/[locale]/(agent)/agent/problems/SpikesBlock.tsx': { 'raw-heading': 1 },
  'src/app/[locale]/(agent)/agent/problems/[number]/AgentDraftBlock.tsx': { 'raw-heading': 1 },
  'src/app/[locale]/(agent)/agent/problems/[number]/broadcast/[id]/page.tsx': { 'card-idiom': 1 },
  'src/app/[locale]/(agent)/agent/queues/DialogList.tsx': { 'card-idiom': 1 },
  'src/app/[locale]/(agent)/agent/queues/QueueNav.tsx': { 'raw-heading': 1 },
  'src/app/[locale]/(agent)/agent/queues/QueuePreview.tsx': { 'raw-heading': 3 },
  'src/app/[locale]/(agent)/agent/queues/page.tsx': { 'card-idiom': 3, 'raw-heading': 1 },
  'src/app/[locale]/(agent)/agent/queues/shift/page.tsx': { 'card-idiom': 3 },
  'src/app/[locale]/(agent)/agent/queues/unidentified/BindPanel.tsx': { 'raw-heading': 1 },
  'src/app/[locale]/(agent)/agent/settings/agents/IssuedToken.tsx': { 'raw-heading': 1 },
  'src/app/[locale]/(agent)/agent/settings/agents/TokenForm.tsx': { 'raw-heading': 2 },
  'src/app/[locale]/(agent)/agent/settings/agents/[id]/page.tsx': { 'raw-heading': 3 },
  'src/app/[locale]/(agent)/agent/settings/agents/page.tsx': { 'raw-heading': 3 },
  'src/app/[locale]/(agent)/agent/settings/ai/page.tsx': { 'raw-heading': 4 },
  'src/app/[locale]/(agent)/agent/settings/audit/AuditRecords.tsx': { 'raw-heading': 1 },
  'src/app/[locale]/(agent)/agent/settings/audit/page.tsx': { 'raw-heading': 1 },
  'src/app/[locale]/(agent)/agent/settings/channels/CreateTestChannel.tsx': { 'raw-heading': 1 },
  'src/app/[locale]/(agent)/agent/settings/channels/GroupsSection.tsx': { 'raw-heading': 1 },
  'src/app/[locale]/(agent)/agent/settings/channels/RecordingForm.tsx': { 'raw-heading': 2 },
  'src/app/[locale]/(agent)/agent/settings/channels/SiteWidgetsSection.tsx': { 'raw-heading': 2 },
  'src/app/[locale]/(agent)/agent/settings/channels/TelegramCheck.tsx': { 'raw-heading': 1 },
  'src/app/[locale]/(agent)/agent/settings/channels/TelephonySection.tsx': { 'raw-heading': 1 },
  'src/app/[locale]/(agent)/agent/settings/channels/WhatsAppSection.tsx': { 'raw-heading': 3 },
  'src/app/[locale]/(agent)/agent/settings/channels/page.tsx': { 'raw-heading': 5 },
  'src/app/[locale]/(agent)/agent/settings/functions/FunctionCard.tsx': { 'raw-heading': 1 },
  'src/app/[locale]/(agent)/agent/settings/hrm/Review.tsx': { 'raw-heading': 2 },
  'src/app/[locale]/(agent)/agent/settings/hrm/page.tsx': { 'raw-heading': 2 },
  'src/app/[locale]/(agent)/agent/settings/knowledge/Preference.tsx': { 'raw-heading': 1 },
  'src/app/[locale]/(agent)/agent/settings/knowledge/page.tsx': { 'raw-heading': 2 },
  'src/app/[locale]/(agent)/agent/settings/mail/AddressLimits.tsx': { 'raw-heading': 1 },
  'src/app/[locale]/(agent)/agent/settings/mail/OncallForm.tsx': { 'raw-heading': 1 },
  'src/app/[locale]/(agent)/agent/settings/mail/SupportAddresses.tsx': { 'raw-heading': 1 },
  'src/app/[locale]/(agent)/agent/settings/mail/page.tsx': { 'raw-heading': 1 },
  'src/app/[locale]/(agent)/agent/settings/mail/queue/RetryForm.tsx': { 'card-idiom': 1 },
  'src/app/[locale]/(agent)/agent/settings/search/RuleEditor.tsx': { 'raw-heading': 1 },
  'src/app/[locale]/(agent)/agent/settings/search/SearchSettings.tsx': { 'raw-heading': 1 },
  'src/app/[locale]/(agent)/agent/settings/servers/ServerForm.tsx': { 'raw-heading': 1 },
  'src/app/[locale]/(agent)/agent/settings/servers/[code]/page.tsx': { 'raw-heading': 8 },
  'src/app/[locale]/(agent)/agent/settings/sla/CalendarTab.tsx': { 'card-idiom': 1 },
  'src/app/[locale]/(agent)/agent/settings/sla/CategoryForm.tsx': { 'card-idiom': 1 },
  'src/app/[locale]/(agent)/agent/settings/sla/SlaPoliciesForm.tsx': { 'card-idiom': 1 },
  'src/app/[locale]/(agent)/agent/settings/staff/page.tsx': { 'raw-heading': 12 },
  'src/app/[locale]/(agent)/agent/settings/webhooks/Deliveries.tsx': { 'raw-heading': 2 },
  'src/app/[locale]/(agent)/agent/settings/webhooks/SecretOnce.tsx': { 'raw-heading': 1 },
  'src/app/[locale]/(agent)/agent/settings/webhooks/WebhookForm.tsx': { 'raw-heading': 1 },
  'src/app/[locale]/(agent)/agent/settings/webhooks/[endpointId]/page.tsx': { 'raw-heading': 2 },
  'src/app/[locale]/(agent)/agent/settings/webhooks/page.tsx': { 'card-idiom': 1 },
  'src/app/[locale]/(agent)/agent/tickets/[number]/ArticlePicker.tsx': { 'raw-heading': 1 },
  'src/app/[locale]/(agent)/agent/tickets/[number]/CallMediaBlock.tsx': { 'raw-heading': 1 },
  'src/app/[locale]/(agent)/agent/tickets/[number]/page.tsx': { 'card-idiom': 1 },
  'src/app/[locale]/(agent)/agent/tickets/new/StaffTicketForm.tsx': { 'raw-heading': 1 },
  'src/app/[locale]/(agent)/agent/tickets/new/page.tsx': { 'raw-heading': 2 },
  'src/app/[locale]/(auth)/staff/login/page.tsx': { 'raw-heading': 1 },
  'src/app/[locale]/(dev)/dev/editor/TrialEditor.tsx': { 'card-idiom': 1 },
  'src/app/[locale]/(dev)/dev/editor/page.tsx': { 'card-idiom': 1 },
  'src/app/[locale]/(dev)/dev/ui/page.tsx': { 'card-idiom': 1 },
  'src/app/[locale]/(portal)/(home)/home-blocks.tsx': { 'card-idiom': 2 },
  'src/app/[locale]/(portal)/(home)/page.tsx': { 'card-idiom': 1 },
  'src/app/[locale]/(portal)/DescribeBox.tsx': { 'raw-heading': 1 },
  'src/app/[locale]/(portal)/help/(home)/page.tsx': { 'card-idiom': 1 },
  'src/app/[locale]/(portal)/help/a/[ref]/page.tsx': { 'card-idiom': 3 },
  'src/app/[locale]/(portal)/help/search/page.tsx': { 'card-idiom': 1 },
  'src/app/[locale]/(portal)/ideas/[number]/IdeaComments.tsx': { 'card-idiom': 1 },
  'src/app/[locale]/(portal)/ideas/[number]/page.tsx': { 'card-idiom': 2, 'raw-heading': 2 },
  'src/app/[locale]/(portal)/ideas/cycles/page.tsx': { 'card-idiom': 1 },
  'src/app/[locale]/(portal)/ideas/new/NewIdeaForm.tsx': { 'card-idiom': 2 },
  'src/app/[locale]/(portal)/ideas/new/SimilarIdeas.tsx': { 'card-idiom': 1, 'raw-heading': 1 },
  'src/app/[locale]/(portal)/ideas/new/page.tsx': { 'card-idiom': 1, 'raw-heading': 2 },
  'src/app/[locale]/(portal)/ideas/page.tsx': { 'raw-heading': 2 },
  'src/app/[locale]/(portal)/settings/ChannelsSection.tsx': { 'raw-heading': 2 },
  'src/app/[locale]/(portal)/tickets/[number]/CloseRequestDialog.tsx': { 'card-idiom': 1 },
  'src/app/[locale]/(portal)/tickets/[number]/ReplyForm.tsx': { 'card-idiom': 1 },
  'src/app/[locale]/(portal)/tickets/[number]/TicketActions.tsx': { 'card-idiom': 1, 'raw-heading': 1 },
  'src/app/[locale]/(portal)/tickets/[number]/page.tsx': { 'raw-heading': 1 },
  'src/app/[locale]/(portal)/tickets/new/NewTicketForm.tsx': { 'card-idiom': 2, 'raw-heading': 1 },
  'src/app/[locale]/(portal)/tickets/new/Suggestions.tsx': { 'raw-heading': 1 },
  'src/app/[locale]/(public)/kb/_site/SiteHome.tsx': { 'card-idiom': 2 },
  'src/app/[locale]/(public)/kb/a/[ref]/page.tsx': { 'card-idiom': 1 },
  'src/ui/agent/WorkspaceSkeletons.tsx': { 'card-idiom': 1 },
  'src/ui/chat/wait-game/Arcade.tsx': { 'raw-heading': 1 },
  'src/ui/doc/PrintArticle.tsx': { 'raw-heading': 1 },
  'src/ui/doc/editor/SolutionEditor.tsx': { 'card-idiom': 2 },
  'src/ui/kb/AnswerCard.tsx': { 'card-idiom': 1 },
  'src/ui/reader/ArticleList.tsx': { 'card-idiom': 2 },
  'src/ui/reader/SectionGrid.tsx': { 'card-idiom': 1 },
  'src/ui/ticket/TezMessageView.tsx': { 'raw-heading': 3 },
  'src/ui/widget/ChatTab.tsx': { 'card-idiom': 1 },
  'src/ui/widget/HelpView.tsx': { 'raw-heading': 2 },
  'src/ui/widget/SuggestionCard.tsx': { 'card-idiom': 1, 'raw-heading': 1 },
  'src/ui/widget/TicketView.tsx': { 'raw-heading': 1 },
};

/**
 * Слияние групп белого списка по файлу: один файл может быть в нескольких группах с разными правилами.
 * @param {UiAllowed[]} groups
 * @returns {UiAllowed}
 */
export function mergeUiAllowed(...groups) {
  /** @type {UiAllowed} */
  const merged = {};
  for (const group of groups) for (const [path, rules] of Object.entries(group)) merged[path] = { ...merged[path], ...rules };
  return merged;
}

/**
 * @template {{ path: string; line: number; rule: string }} V
 * @param {V[]} violations
 * @param {UiAllowed} [allowed]
 * @returns {{ kept: V[]; stale: string[] }}
 */
export function applyUiAllowed(violations, allowed = mergeUiAllowed(UI_ALLOWED_BEFORE_D13, UI_ALLOWED_HDK_E, UI_ALLOWED_HDA2_D2, UI_ALLOWED_HDC2, UI_ALLOWED_HDC2_VIEW)) {
  /** @type {Map<string, V[]>} */
  const groups = new Map();
  for (const v of violations) {
    if (!Object.hasOwn(allowed, v.path) || !Object.hasOwn(allowed[v.path], v.rule)) continue;
    const key = `${v.path}\n${v.rule}`;
    groups.set(key, [...(groups.get(key) ?? []), v]);
  }
  /** @type {Set<V>} */
  const dropped = new Set();
  /** @type {Map<V, V>} */
  const replaced = new Map();
  for (const list of groups.values()) {
    const limit = allowed[list[0].path][list[0].rule];
    if (list.length <= limit) for (const v of list) dropped.add(v);
    else
      for (const v of list)
        replaced.set(v, { ...v, rule: `${v.rule} (белый список scripts/checks/ui-rules-allowed.mjs: разрешено ${limit}, найдено ${list.length})` });
  }
  const kept = violations.filter((v) => !dropped.has(v)).map((v) => replaced.get(v) ?? v);
  /** @type {string[]} */
  const stale = [];
  for (const [path, rules] of Object.entries(allowed))
    for (const [rule, limit] of Object.entries(rules)) {
      const count = groups.get(`${path}\n${rule}`)?.length ?? 0;
      if (count < limit) stale.push(`${path} ${rule}: разрешено ${limit}, найдено ${count}, уменьшите число в scripts/checks/ui-rules-allowed.mjs`);
    }
  return { kept, stale };
}
