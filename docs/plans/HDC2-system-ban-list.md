# HDC2, запрет системы без организации: список мест

25.12.2026, код `d30fe583`. **Состояние: места размечены, [решение 0680](../decisions/0680-hdc2-system-marks.md).** План: [HDC2-system-ban.md](HDC2-system-ban.md), утверждён владельцем 25.12.2026.

## Итог

| Что | Мест |
|---|---:|
| Система работает без организации, и туда доходит запрос человека | 200 |
| Из них затрагивают 15 чувствительных таблиц (обращения, переписка, файлы, звонки, участники и другие) | 67 |
| Из этих 67 нынешняя проверка кода не видит | 60 |
| Чувствительные места, которые сработали в замере | 49 из 67 |
| Работают с организацией | 22 |
| Остались с широким доступом и названной причиной | 45 |

Список не означает найденных утечек: чужие строки в этих местах должно отсекать условие в самом запросе. Он показывает, где эта защита единственная. При разметке четыре предложения из 26 не подтвердились, такие места остались широкими: `callFromTicket`, `knownProblemLinker`, `recordFeedbackOf`, `numberOf`.

## Как получен и чего не показывает

- Разобран весь код портала: от страниц, действий и обработчиков запросов до каждого вызова системы. Место считается один раз, даже если до него ведут несколько экранов.
- Разбор показывает, что запрос **может** дойти, а не что доходит на деле. Столбец данных тоже с запасом: часть таблиц может не читаться.
- Список сверен с работающим порталом: копия сборки `d30fe583` записала каждый случай системы без организации, пока шли 818 браузерных сценариев на экране ноутбука. Замер нашёл семь мест, пропущенных первым разбором; причины исправлены, разбор повторён.
- 13 сценариев замера упали, 49 пропущены, причины не разобраны. "Не дошли" значит, что сценария для места не было или он не сработал: такие места проверены только по коду.
- Связь, которой нет ни в коде, ни в сценариях, могла остаться незамеченной. Для неё в плане шаг 4: две недели записи на рабочем адресе без отказа.
- Места фоновой отправки писем и сообщений в каналы не вошли: они работают только в фоновом процессе.

## С организацией: 15

Организация уже известна или известна вызвавшему. База перестанет отдавать здесь чужие строки.

| Место | Зачем | Чувствительные данные | Знала ли проверка | В замере |
|---|---|---|---|---|
| `hda/api/eligibility.ts#assistantAnswersFirst` | Можно ли Тезу отвечать первым: организация клиента известна | участники, организации | Нет | Не дошли |
| `hdk/api/answer.ts#orgAllowsAi` | Разрешён ли AI организации клиента: она известна | участники, организации | Нет | Да |
| `hdt/api/ai.ts#startAssistant` | Включение Теза в новом обращении: организация уже приходит параметром | участники, организации, события, обращения | Нет | Не дошли |
| `hdt/api/ai.ts#startTriage` | Разбор нового обращения: организация уже приходит параметром | участники, организации | Нет | Да |
| `hdt/api/ai.ts#assistantOnClientReply` | Тез после ответа клиента: передать организацию от вызвавшего | обращения | Нет | Да |
| `hdt/api/ai-messages.ts#thanksOnClientReply` | Благодарность клиента: передать организацию от вызвавшего | переписка, участники, организации | Нет | Да |
| `hdt/api/jobs.ts#refreshSlaAfterClient` | Пересчёт срока после ответа клиента: передать организацию от вызвавшего | события, обращения, организации | Нет | Да |
| `hdu/core/app-push.ts#appPushLinkedManyTx` | Кому доступны уведомления приложения: организация уже приходит параметром | организации | Нет | Да |
| `hdu/core/embed.ts#embedMembership` | Участник для виджета: организация уже приходит параметром | участники, организации | Нет | Да |
| `hdu/core/guests.ts#addGuestMembershipTx` | Гость становится участником: организация уже приходит параметром | участники | Нет | Да |
| `hdu/core/invitations.ts#createGuestInvitation` | Приглашение отправителя: организация уже приходит параметром | приглашения | Нет | Да |
| `hdu/core/recipients.ts#organizationNameTx` | Название организации: она уже приходит параметром | организации | Нет | Да |
| `hdu/core/recipients.ts#replyRolesTx` | Роли участников: организация уже приходит параметром | участники, организации | Нет | Да |
| `hdu/core/recipients.ts#replyRoleTx` | Роль участника: организация уже приходит параметром | участники, организации | Нет | Да |
| `hdk/api/signatures.ts#ticketSignatureRecorder` | Признак ошибки в новом обращении: организация уже приходит параметром. Найдено замером | участники, организации, обращения | Нет | Да |

## Со служебной организацией: 7

Посетители сайта и гости каналов живут в одной служебной организации. Её номер постоянный.

| Место | Зачем | Чувствительные данные | Знала ли проверка | В замере |
|---|---|---|---|---|
| `hdh/api/visitor.ts#visitorHandoff` | Посетитель просит сотрудника: создание обращения | файлы, события, переписка, наблюдатели, обращения, участники, организации | Нет | Да |
| `hdh/api/visitor.ts#visitorMessage` | Сообщение посетителя | уведомления, файлы, события, переписка, наблюдатели, обращения, участники, организации | Нет | Да |
| `hdh/api/visitor.ts#visitorVoice` | Голосовое сообщение посетителя | уведомления, файлы, события, переписка, наблюдатели, обращения, участники, организации | Нет | Не дошли |
| `hdt/api/chat.ts#visitorChatMessage` | Запись сообщения посетителя в обращение. Возврат чата сотруднику остаётся широким | переписка, обращения, уведомления, файлы, события, наблюдатели, участники, организации | Нет | Да |
| `hdu/core/channel-senders.ts#createChannelGuest` | Гость из канала связи | участники | Нет | Да |
| `hdu/core/channel-senders.ts#ensureGuestMembership` | Гость входит в служебную организацию | участники | Нет | Не дошли |
| `hdu/core/guests.ts#ensureServiceOrgTx` | Создание самой служебной организации | организации | Нет | Да |

## Широкий доступ: распределение чатов: 7

Нагрузка сотрудника считается по обращениям всех организаций, с одной организацией чаты раздавались бы неверно.

| Место | Зачем | Чувствительные данные | Знала ли проверка | В замере |
|---|---|---|---|---|
| `hdt/api.ts#replyToTicket` | Клиент ответил: чат возвращается сотруднику | события, обращения, организации | Нет | Да |
| `hdt/api/chat.ts#afterChatReply` | То же для чата | события, обращения, организации | Нет | Да |
| `hdt/api/chat.ts#startVisitorChat` | Чат посетителя сотруднику | события, обращения, организации | Нет | Да |
| `hdt/api/chat.ts#writeChatMessage` | Новый чат клиента сотруднику | события, обращения, организации | Нет | Да |
| `hdt/api/availability.ts#setAvailability` | Сотрудник на месте или ушёл: раздать либо снять чаты | события, обращения, организации | Нет | Да |
| `hdt/api/staff-release.ts#releaseStaffTickets` | Сотрудник заблокирован: его чаты раздаются остальным. Функция появилась сегодня | события, обращения, организации | Нет | Не дошли |
| `hdt/api/ai-feedback.ts#aiFeedback` | Передача от Теза сотруднику (решение 0671). Остальное в функции уже с организацией | уведомления, события, переписка, наблюдатели, обращения, участники, организации | Да, `org` | Да |

## Широкий доступ: нужны несколько организаций: 13

| Место | Зачем | Чувствительные данные | Знала ли проверка | В замере |
|---|---|---|---|---|
| `hdh/api/calls.ts#callFromTicket` | Звонок из обращения: проверка, не идёт ли уже звонок сотрудника, смотрит звонки всех организаций | звонки, обращения | Нет | Да |
| `hdp/api/links.ts#knownProblemLinker` | Привязка нового обращения к известной проблеме: счётчики проблемы пересчитываются по обращениям всех организаций. Найдено замером | события, обращения | Нет | Да |
| `hda/agent/tools/common.ts#allTerms` | AI-сотрудник: названия и имена, которые надо скрыть, из всех организаций ответа | приглашения, участники, организации | Нет | Да |
| `hda/agent/tools/common.ts#redactorFor` | AI-сотрудник: что скрыть в ответе о нескольких обращениях | переписка, наблюдатели, обращения | Нет | Да |
| `hda/agent/tools/metrics.ts#assistantMetrics` | AI-сотрудник: сводные показатели без имён | события, переписка, обращения | Нет | Не дошли |
| `hdh/api/accounts.ts#channelAccounts` | Список каналов: число звонков по всем организациям | звонки | Нет | Да |
| `hdh/api/accounts.ts#deleteChannel` | Удаление канала: проверка, что им никто не пользовался | звонки, диалоги каналов | Нет | Не дошли |
| `hdh/core/secrets.ts#secretsOrRollback` | Откат нового канала: та же проверка | звонки, диалоги каналов | Нет | Не дошли |
| `hdh/api/groups.ts#bindGroup` | Группа Telegram меняет организацию | диалоги каналов | Нет | Да |
| `hdh/api/groups.ts#unbindGroup` | Группа остаётся без организации | диалоги каналов | Нет | Не дошли |
| `hdh/api/groups.ts#botIsAdmin` | Отметка о правах бота: группа может быть ещё без организации | диалоги каналов | Нет | Не дошли |
| `hdt/core/text-search.ts#noteClientDrops` | Проверка изоляции поиска: нарочно ищет чужие обращения, человеку ничего не отдаёт | обращения | Да, `cross` | Не дошли |
| `hdw/api/tracker-webhook.ts#handleTrackerWebhook` | Задача разработки закрыта: она связана с обращениями разных организаций | уведомления, события, переписка, наблюдатели, обращения, участники, организации | Нет | Не дошли |

## Широкий доступ: строки одного человека: 6

Человек может состоять в нескольких организациях.

| Место | Зачем | Чувствительные данные | Знала ли проверка | В замере |
|---|---|---|---|---|
| `hdh/api/recordings.ts#forgetOwnVoiceTranscripts` | Клиент отвязал Telegram: удаление своих расшифровок во всех своих организациях | файлы, переписка, обращения | Нет | Да |
| `hdh/api/recordings.ts#forgetPersonCallTraces` | Обезличивание: записи и расшифровки человека | файлы, переписка, обращения, звонки | Нет | Не дошли |
| `hdh/api/whatsapp-link.ts#unlinkOwnWhatsAppEverywhere` | Клиент отвязал WhatsApp | диалоги каналов | Да, `self` | Не дошли |
| `hdu/api/accounts.ts#anonymizeAccount` | Обезличивание учётной записи во всех её организациях | приглашения | Да, `cross` | Не дошли |
| `hdu/core/guests.ts#guestSendersTx` | Имя и адрес гостя | участники | Нет | Да |
| `hdu/core/recipients.ts#mailRecipientTx` | Кому и на каком языке писать | участники | Нет | Да |

## Широкий доступ: организация ещё не известна: 15

Вход, приглашения и ссылки из писем: организацию здесь только определяют.

| Место | Зачем | Чувствительные данные | Знала ли проверка | В замере |
|---|---|---|---|---|
| `hdh/api/visitor.ts#numberOf` | Номер обращения посетителя: обращение могли привязать к организации клиента | обращения | Нет | Не дошли |
| `hdt/api/ai-link.ts#recipientOf` | Ссылка из письма с ответом Теза | переписка, обращения | Нет | Не дошли |
| `hdt/api/csat-link.ts#rateAsAuthor` | Ссылка на оценку из письма | обращения | Нет | Да |
| `hdu/core/email.ts#confirmEmailToken` | Подтверждение адреса | участники | Нет | Да |
| `hdu/core/email.ts#isLoginLinkRecipient` | Вход по ссылке | участники, организации | Нет | Да |
| `hdu/core/guests.ts#domainHintTx` | Подсказка организации по домену письма | организации | Нет | Да |
| `hdu/core/guests.ts#senderOrgTx` | Определение организации отправителя | участники, организации | Нет | Не дошли |
| `hdu/core/invitations.ts#acceptInvitationTx` | Принятие приглашения | приглашения, участники, организации | Нет | Да |
| `hdu/core/invitations.ts#findPendingInvitation` | Показ приглашения | приглашения, организации | Нет | Да |
| `hdu/core/orgs.ts#hasDisabledServerMembership` | Вход: доступна ли организация | участники, организации | Нет | Да |
| `hdu/core/orgs.ts#loadClientAccess` | Вход: список организаций человека | участники, организации | Нет | Да |
| `hdu/core/provision.ts#provisionFromSmartup` | Вход через Smartup | участники, организации | Нет | Да |
| `hdu/core/staff.ts#acceptStaffInvitationTx` | Приглашение сотрудника | приглашения, участники | Нет | Да |
| `hdu/core/staff.ts#findStaffInvitation` | Показ приглашения сотрудника | приглашения | Нет | Да |
| `hdu/core/telegram.ts#consumeLoginCode` | Вход из бота | участники, организации | Нет | Да |

## Широкий доступ: данные без организации: 4

Статьи и уведомления сотрудникам.

| Место | Зачем | Чувствительные данные | Знала ли проверка | В замере |
|---|---|---|---|---|
| `hdk/api/feedback.ts#recordFeedbackOf` | Оценка статьи: уведомление сотруднику пишется без организации, с областью база его отклонит | уведомления | Да, `org` | Да |
| `hdk/api/article-flags.ts#flagArticle` | Отметка "статья требует проверки" | уведомления | Да, `portal` | Да |
| `hdk/api/comments.ts#addComment` | Уведомление сотрудникам о новом комментарии | уведомления | Да, `portal` | Да |
| `hdk/api/release-publication.ts#publishRelease` | Уведомления о проверке статей после релиза | уведомления | Нет | Да |

## Остальные 133 мест: чувствительных таблиц не касаются

Настройки, база знаний, справочники, счётчики, сессии, секреты каналов. База в них область не проверяет, поэтому работа механическая: назвать вид доступа, чтобы запрет их пропустил.

| Модуль | Мест | Функции |
|---|---:|---|
| `hdu` | 44 | anonymizedAccountName, recordStaffFailure, ensureAgentBotTx, resolveChannelSenderTx, hintsPendingFor, markHintsSeen, markOnboarded, setPolicyVersion, findOrCreateSmartupUser, noteEmbedSession, rememberContextToken, createStaffLinkCodeTx, staffTelegramTx, unlinkStaffTelegramTx, findVerifiedUserTx, isStaffEmail, findVerifiedEmails, setActiveOrganization, hasPendingMergeTx, phoneOwnerTx, phonesOfTx, setStaffPhoneTx, lineLeadsTx, staffIdsWithRoleTx, telegramChatTx, telegramLinkedManyTx, listSsoServers, readActiveServers, readContextServer, readEmbedOrigins, registryStamp, listUserSessions, markSessionActive, revokeOtherOwnSessions, revokeOwnSession, revokeSessionById, sessionActor, noteClientSignIn, staffDirectoryTx, dropPendingTwoFactor, findPendingStaffUserId, findStaff, findStaffByEmail, setUserLocale |
| `hdk` | 34 | askAs, cachedAnswer, existingLogId, rateAnswer, readAs, articleMetrics, handleArticleViewBeacon, noteArticleView, articleFlags, clientSolutionFileResponse, clientSolutionPage, anonymizeCommentAuthor, exportSource, helpSiteChoices, helpSiteCodeById, noteDrops, noteSuggestOutcome, publicArticleFileResponse, publicAskFromChat, publicAskQuestion, publicPopular, publicRedirect, requestQuality, resolveArticle, requestReleaseItems, logSearch, logSearchClick, markSearchAnswer, rateSearchAnswer, exactMatch, noteShown, noteSolutionDrops, recordSuggestNotHelped, recordSuggestTicket |
| `hdh` | 24 | checkTelegram, connectTelegram, markVisitorSpam, siteVisitors, sessionOf, sessionProfile, startVisitorSession, visitorRate, visitorStreamActor, visitorTyping, visitorWidget, widgetAccount, whatsappOverview, whatsappSupportNumber, syncWhatsAppTemplatesNow, siteWidgetOrigins, replyChannelChoice, receivePbxWebhook, accountSecret, saveAccountSecretsTx, storedSecretNames, confirmChannelWebhook, receiveBatch, receiveChannelWebhook |
| `hdc` | 10 | workerBeatOn, consumeClientRateLimits, consumeRateLimit, peekRateLimit, resetRateLimit, searchIndexSnapshot, readSetting, readSettings, jobsHealth, systemStatus |
| `hdn` | 6 | listSupportAddresses, outboxHealth, handleEmailWebhook, oncallTelegram, oncallTokenSaved, saveOncallBotToken |
| `hdw` | 5 | cancelQueuedTx, retryDeliveryTx, retryFailedTx, rotateWebhookSecretTx, sendTestTx |
| `hda` | 3 | authenticateAgent, recordBySystem, codeTemplateSignature |
| `hdi` | 3 | anonymizeIdeaAuthor, draftCycleExplanation, completeIdeaUpload |
| `hdt` | 3 | setMaxLiveChats, anyoneOnline, chatReplyMinutes |
| `hdp` | 1 | publicProblemForText |
