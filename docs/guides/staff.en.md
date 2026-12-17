# Smartup Hub: guide for support staff

The Smartup Hub workspace opens at the portal address, section `/agent`. Button and section names below are written as the portal shows them. Rights depend on the role: first line, second line, Customer Care, product, administrator. What your role cannot do is not on the screen.

## 1. First sign-in and the second factor

1. The administrator sends an invitation by email. Open the link (it works for 24 hours), on the «Set your password» page fill in «Password» and «Password again» and press «Save password». The password is at least 12 characters, the portal does not accept common passwords.
2. Sign in on the «Staff sign-in» page: «Email», «Password», «Sign in».
3. If the administrator has turned the second factor on («Settings», «Staff»), on the first sign-in the portal shows «Set up the second factor»: scan the QR code with an authenticator app (Google Authenticator, Aegis or another), enter «Code from the app» and press «Confirm».
4. With the second factor on, every sign-in takes the password and a code from the app; with it off, the password only. A session lasts 7 days and ends earlier after 24 hours without activity. After five wrong codes the check closes for 15 minutes.

To change the password: user menu, «My profile», block «Password», button «Change password». After the change all sessions end, sign in again. Lost the phone with codes: the administrator resets your access and you get a new link.

## 2. Queues

«Queues» groups requests by answer deadline:

| Queue | What is in it |
|---|---|
| «New» | Requests without an assignee |
| «Mine» | Your requests |
| «Second line» | Handed over to the second line |
| «Waiting for client» | Waiting for the client, the deadline is paused |
| «In development» | Handed over to development |
| «Overdue» | The answer or resolution deadline is breached |
| «All» | All requests with filters |

The deadline badge shows how much working time is left. If the deadline was already missed and the priority was lowered later, a red «deadline was missed» label stands next to the new deadline: the breach stays in the report and in the «Overdue» queue. A label like 56 working h means working hours by the support schedule, 56 h is shown for a 24/7 priority. If the first reply was given after the deadline, the ticket page marks it as late.

«Search» looks up a number, text, organization, tax number and author. Open a request and press «Take it» to take it.

Queue filters: priority, status, assignee, channel, «Organization» (search by name or tax number) and tag. Save the current filter under your own name with «Save»: the list keeps the tag and the organization too. «Edit» on your own list lets you rename or delete it, deleting asks for confirmation. In bulk actions the header checkbox or «Select all» marks every request on the page; «Close as duplicate» for the selected requests also asks for confirmation. The up and down arrows move the row selection when focus is in the list; elsewhere the page scrolls as usual.

## 3. Reply to the client and internal note

1. In «Where to write» choose «Reply to client» or «Internal note». The client never sees a note.
2. The «Template» button or `/` with a template code at the start of a line inserts a prepared text.
3. Tick «Waiting for the client» if work cannot go on without the client's answer: the request moves to waiting and the deadline pauses.
4. Press «Send» (for a note «Save note»). If the client answered or the status changed while you were writing, the portal shows the changes and the button «Send anyway».

The draft is saved by itself: the line «Draft saved».

Actions are in the request header: the main button («Take it» or «Resolved»), the «Status» menu («Change status»), «Transfer» and «More». When closing a request choose «Outcome». In the «More» menu: «Snooze» hides the request until the chosen time, a duplicate is closed with «Merge into main». Assignee, type and module in the «Details» section on the right are saved as soon as you pick them, priority changes with «Change priority». Tags: «Add a tag» in the «Links» section.

The right column goes in this order: «Details» (client, deadlines, «Context» from Smartup: module, screen, version, error; then the work fields), «Hints» (similar requests, «Related solutions», the AI assistant, a known problem), «Links» (tags, solution, knowledge mark) and «Development» (development task and code knowledge). «Insert link into reply» on a solution inserts its title and the link on a separate line. The button you pressed stays disabled while the action runs. The result appears above the conversation without leaving the page. «Ticket for a client»: find the organization by name, tax number, member name or phone, choose on whose behalf you write (for a call the member is chosen for you), fill in the subject and description; channel, type, priority and the rest are under «More details».

## 4. Hotkeys

| Keys | Action |
|---|---|
| `?` | «This help» |
| `F2` or `Ctrl+K` | «Command palette» |
| `R` | «Reply to client» |
| `N` | «Internal note» |
| `T` | «Take it» |
| `S` | «Snooze» |
| `Ctrl+Enter` | «Send» |
| `Ctrl+Shift+Enter` | «Send and next» |
| Up and down arrows | «Previous ticket», «Next ticket» |
| `F7` | «Refresh list» |

In the command palette you can type a request number and open it at once.

## 5. Second line and development

**Handing over to the second line.** Press «Transfer to the second line». The dialog shows the first line playbook for the module and type of the request: go through its items. Choose «Reason», fill in «What was already checked» and «What the second line needs to do» and press «Transfer to second». The deadline towards the client does not change. All playbooks: «First-line playbooks».

**Handing over to development.** Press «Hand over to development», enter «Task number» and «Task link» from the task manager and press «Hand over». The request gets the status «In development», the task status is shown in «Development task». When the fix is released, close the request with «Fixed in version» and the version number.

**Development tasks.** The «Development tasks» menu item lists all tasks: open ones first, each with the number of requests, ideas and problems. Search by task number or title. The status of a manual task is changed by the second line and development: in the list row or in the «Development task» block on the request page with «Change status».

## 6. Solutions and publishing

1. The «Solutions» tab next to «Articles» in the «Knowledge base» section («Knowledge» group): «My tasks» (your drafts and solutions under review) and «All solutions».
2. A new solution: «New solution», then «Create». From a request: «Publish as a solution».
3. The editor saves by itself («All changes saved»). Write the steps so that a client can repeat them without support.
4. On the right is «Ready to publish»: title, module, at least one step, the text check. If the check found a phone, tax number or server address, remove it or mark that it is not client data.
5. Press «Publish». Clients see only the published version. Check the Uzbek and English translations before publishing in those languages.
6. Rolling back to an earlier version: on the solution page, in the version history, pick a version and press «Roll back to this version». The publisher rolls back (level 4 in the article's space). The text of that version is published as a new version, the history is kept, and readers see the earlier text at once.
7. A rollback goes out as an urgent edit: name a second colleague in «Follow-up review», who checks it after publishing. Then «Roll back and publish».
8. If the language has a draft, the rollback does not run: publish or restore the draft first. Rolling back the original does not change the translations: check them as after any edit.

9. Code and examples (DOC1-1): insert the «Error text or code» block, put the cursor inside and press «Code language and caption». Pick the language from the list (json, bash, sql, bsl for 1C and others); the caption is a file name or a method path, for example `order.json` or `POST /api/orders`. The caption is not translated. Readers see the caption, the language and a «Copy» button above the code.
10. API reference from OpenAPI (DOC1-3): «Import materials», source «OpenAPI specification (JSON or YAML)». The portal creates drafts: an API overview and one article per group of methods (method and path, parameters, request and response examples, response codes). Nothing is published by itself: review the drafts, remove internal methods and publish as usual. Key and password values in examples are replaced with `***`; links to external specification files are not loaded.
11. Section articles read in order: «Previous» and «Next» links at the bottom of an article (DOC1-2). The order is the manual article order of the section.

## 7. Ideas: moderation and the monthly pick

«Ideas» (the product and administrator roles moderate).

1. The «Moderation» tab: new client ideas, oldest first. Open an idea and check the text. If it contains client data, edit the text and press «Save changes».
2. «Publish» opens the idea for voting. If the portal found a phone or a tax number in the text, first tick «Checked: no client data in the text».
3. A repeat: «Merge» with the number of the main idea, the votes move there. A refusal: «Decline» with a reason the author will see.
4. The «Comments in review» tab: comments the portal held because of data in the text.
5. The «Votes by organization» block shows organizations without voter names.

**Monthly pick.** On the 1st at 09:00 Tashkent time the portal gathers the top five. On the «Monthly selection» page choose «Idea of the month», write the explanation in three languages and press «Pick the idea of the month». A machine draft of the explanation must be read and marked «Text checked».

## 8. Rules and macros

**Automation rules** (administrator): the «Settings» gear on the right of the top bar, section «Automation rules». A rule reads as a sentence: when an event happens, if the conditions hold, then do the actions.

1. «New rule», set «Rule name» and «Event».
2. Add «Condition» and «Action».
3. «Start dry run» shows which recent requests the rule would match. The dry run changes nothing.
4. «Save», then «Turn on» in the list.

The three preset rules (P1 message to the on-call staff, breached deadline, low rating) cannot be deleted, they can be adjusted.

**Macros**: section «Macros», button «New macro». On a request page a macro runs from the «Macros» menu. If the request changed while the page was open, the macro does nothing and the page says what changed.

**The rule list** is split by event: «Up» and «Down» change the order within the event. Under the rule name you see its summary in words; the «Last 7 days» column shows runs and failures. The «Has broken links» label means the rule refers to a deleted tag, template, webhook address or a disabled staff member.

**An unsaved edit** of a rule or macro is kept in the browser: if the sign-in expired, after signing in again the editor offers to restore it.

**A macro that closes the request or changes the line** asks for confirmation: «Run» or «Cancel». Under the macro name the menu shows what it will do.

**Webhooks.** An address labelled «Not responding» did not accept its last delivery; administrators get one notification per outage. The address is not turned off: deliveries wait. When the receiver is fixed, press «Retry failed in the last day» on the address page.

**Do not assign to me until.** Before your leave, open «My profile», set the last day of your absence in the «Do not assign to me until» block and press «Save». Up to and including that day, rules do not assign requests to you and round robin skips you. Colleagues can still assign you by hand. The administrator sees the mark in the «Staff» settings section and can set or remove it on the staff card.

## 9. Metrics

«Metrics»: first response and resolution time, the share solved on time, ratings. «Period»: «7 days», «30 days», «90 days» or «Custom period». Subsections are picked in the left column. The «CSV export» block in the «Lines and deadlines» subsection exports slices as CSV files, every export is written to the audit log. The same subsection has the «Deadlines by line» and «Deadlines by assignee» tables: the share in time and the number of breaches; an assignee's breach count opens the «Overdue» queue filtered by that person.

If the client pressed «No longer needed», the request shows «Asks to close» in the queue and the request page has the «Close at client request» button: the request is closed with the outcome «Withdrawn by the client», and the client is not asked for a rating. A new client message cancels the request.

The «Pilot» subsection (Customer Care and the administrator) summarizes the pilot metrics for the pilot organizations against the pilot plan targets; the administrator marks an organization as pilot on its card, «Settings» tab, block «Pilot». A request that came outside the portal (Telegram, a call, an email to a staff member, Jira) is entered with «Ticket for a client» with «Where it came from» filled in: the form does not go without it, and the client does not see the mark.

## 10. Administrator settings

The «Settings» gear on the right of the top bar (on a narrow screen, the «Settings» item in the «Sections» menu). Changing settings needs a sign-in within the last 15 minutes: if you signed in earlier, the portal asks you to sign in again. Sections are grouped in the left column: «Team», «Tickets», «Channels», «AI and knowledge».

| Section | What is set there |
|---|---|
| «Staff» | «Invite a staff member», role, line lead, blocking and access reset; «Send again» and «Revoke» on a pending invitation; the «What each role can do» section |
| «Smartup servers» | Servers clients sign in through, and widget settings |
| «Targets and working hours» | Deadlines by priority with one «Save deadlines» button and a deadline check before saving, the time zone and weekly schedule, holidays and special days, the second line pickup time, reminder and auto-close deadlines |
| «Reply templates» | Templates in three languages: «Add template» |
| «Tags» | Tag names and colors |
| «Notifications and email» | Support addresses, on-call staff, the on-call bot, spam |
| «Webhooks» | Addresses for request events |
| «Solutions» | Domains solutions may link to, the AI call limit, the Smartup version, articles drafted with AI |
| «Audit log» | Who changed what and when. Tickets, solutions, ideas and problems are shown by number, «Back» and the next page button move through the log. The «Change history» link in every settings section opens the log filtered to that section |

Holidays and special days are entered as a list per year, one line per day. Holiday: date and name, for example `2027-03-21 Navruz`. Working weekend or short day: date, working hours and name, for example `2027-03-07 09:00-17:00 Swap`. In the «Deadline check» block pick the date and time of a request to see its deadlines with the values in the fields, before saving. The first response cannot be later than the resolution time: the portal shows an error at the field. Any settings section also opens from the command palette (Ctrl+K): type its name.

On the Telegram tab of «Channels», the «Check» button asks Telegram whether the bot responds, whether the webhook points to the portal address, how many messages wait for delivery, when the last error happened and whether group privacy mode is on. The check changes nothing.

The pilot reference data (modules, holidays, templates, playbooks, staff) is loaded on the server with `hub seed:pilot`: see `docs/runbooks/launch.md`.

## 11. AI assistant

Tez replies first to requests from the portal, the widget and emails of identified clients, if AI processing of the organization and the assistant are on.

Customer Care and the administrator turn on AI processing on the organization card, «Settings» tab, block «AI handling», and only after the client's written consent: fill in «Consent date» and «Basis» (letter or contract number) and press «Turn on AI processing». A new organization that signs in through Smartup for the first time works without AI until consent is recorded. If the client declines, press «Turn off AI processing»: the consent record is kept, both actions are in the audit log. Requests handed over by the assistant are in the «After AI» queue with the handoff reason and also in New. The queue «AI replied, client silent» shows where the client has not pressed a button under the answer yet.

On the right of the request card is the AI assistant block: the handoff reason, the number of replies, the summary marked «AI, not verified» next to the original text, the solutions found with scores and triage suggestions. A request field changes only with «Accept» or «Accept all». Mark a wrong assistant answer with «Mark the answer as wrong» under its message: it goes to «AI answer review». A client message in another language can be translated with «Translate»: only staff see the translation, and it is not a basis for actions with rights, data or payments.

The assistant stops as soon as a person takes the request: a public reply from a staff member or an automation rule, assignment to a staff member, a status change, resolving or merging. The request goes to people with the reason «a staff member replied». An AI answer is marked as wrong only once; a second attempt shows the existing mark. «AI answer review» shows unreviewed answers by default, and a row result is saved at once. The conversation summary and a message translation appear on their own, no page refresh is needed. Rejecting a candidate or a «Code knowledge» entry, applying a module note and turning AI off ask for confirmation.

**AI answer review.** A review result is saved in its row; if another staff member has already set a result, you are asked to refresh the page, and their result is not overwritten. **Free answers (shadow).** On the «Free answers» tab of AI settings the administrator chooses the mode, the share of requests (25% by default) and the overall daily call limit (600 by default). The client never sees the shadow; only the person who marked a shadow answer «Correct» or «Wrong» can change that mark.

## 12. Known problems, announcements and candidates

**Known problem.** A request has a "Known problem" block: "Create known problem" (second line, Customer Care, administrator) carries over the internal title, module and signature and links the request; the public text is written separately on the card, and the client's subject is never copied into it. Any staff member who works on requests can link a request: in the request block, in bulk from the queue (up to 100) or by a rule. New requests with the same error are linked automatically by signature. Showing to clients is enabled only with public text free of phones, emails, TINs and organization names.

**Broadcast and closing.** "Write an update to everyone" on the card: text in your language, machine translations to recipients' languages that you accept or edit, and the number of requests and organizations. Each recipient gets exactly one message, email and Telegram notice. "Close the problem" requires a final text and moves open linked requests to "Resolved"; if the problem has a development task with a version, the resolution is "Fixed in version". The development task is linked in the "Development task" block on the card; when its status changes, the problem owner gets a notification to update the problem status.

**Tez and the problem.** If a request is linked to a shown active problem, Tez replies with its public description without calling the model and hands the request to "After AI" with the reason "known problem". During an "outage" announcement Tez reports the outage and hands the request over with the reason "outage in progress".

**Announcements** (Customer Care, administrator): "Announcements" in the "Clients" group: kind, period of up to 90 days (Tashkent time), audience (everyone, Smartup server, module), text and accepted translations, ending early.

**Solution candidates.** "Candidates" in the "Knowledge" group: solution drafts that AI prepared from closed requests without a solution; similar ones are merged, candidates with more requests and organizations come first. Clients do not see them and suggestions do not find them. On the card: "Turn into a solution draft" (an internal solution with all source requests), "Merge with a solution" by number, "Reject" with a reason. A solution from a candidate is published the usual way, but every "phone", "email", "command" and "code" finding must be checked; editing the text clears the checks. Candidate settings (switch, daily limit, merge thresholds) are on the administrator's "AI assistant" page, "Candidates" tab.

## 13. AI staff

The AI staff (Hermes Agent and other internal agents) works with the portal only through the MCP server with a token that the administrator issues in «AI staff». The agent reads requests of organizations with AI processing on, without names, email, phone numbers and organization names, and writes only what staff see. Clients never see its records.

**Mark.** Every agent record carries the mark «AI staff, not verified» and is shown as plain text, without formatting and active links. It is material for you, not a ready answer: check it before you act.

**Notes and the second line memo.** An agent note sits in the request timeline among internal notes; it does not change the status, deadlines or assignee and sends no notifications. A memo for the second line appears in the «Transfer to the second line» window as «AI staff memo draft»: it does not fill the transfer fields, write them yourself.

**Solution drafts.** A solution draft from the agent is internal and has untrusted text: it is published the usual way, and each finding must be marked as checked. If the agent proposes a change to a published solution, the draft links to it; the solution itself does not change.

**Known problem drafts.** A problem draft (status «AI staff draft») is not shown to clients, its signature is not in effect and requests are only proposed. The second line, Customer Care and the administrator press «Accept draft», then «Link proposed»; an unneeded draft is closed with «Reject draft».

**Signature spikes.** The «Known problems» page has the «Signature spikes» block: one error in requests of several organizations within a short time. «Create known problem» works without the agent too. The administrator sets the threshold and window on the «AI assistant» page, «Spikes» tab, «Signature spike» block.

**Digests.** The «Digests» section in the «Analytics» group: morning digests and other agent materials. Open a digest and press «Reviewed» once you have checked it. If the administrator set the team chat, the portal posts a short message with numbers and request numbers there; the agent's text never goes to the chat.

## 14. Code knowledge

Once a week the AI staff member reviews the Smartup code and sends conclusions: which errors exist, when they happen and what to check. The portal holds no code: the place in the code is only a reference (object, file, line). Clients, the AI assistant and suggestions never see these conclusions. «Code knowledge» in the «Knowledge» group is visible to the second line, Customer Care and the administrator.

**Approval queue.** New and changed entries arrive as drafts and are highlighted. Open an entry, check the message template, the conditions and what to check, then press «Approve» or «Reject». «Edit» changes the texts and the template; the template is plain text with placeholders in curly braces, without regular expressions. If an entry changes in the next scan, it becomes a draft again.

**Exact signature.** An approved template recognizes the error in new requests: the entry key becomes the request signature. Solutions and known problems with this signature are found automatically.

**In a request.** The block «What the code tells» in the right column shows when the error happens, what to check and the place in the code. Entries not approved yet are marked «not verified». The first line sees only «What to check:» of approved entries. «Create a solution from the entry» makes a solution draft for clients without internal names; check it and publish it the usual way.

**Analyze by code.** «Analyze by code» passes the request to the AI staff member without client contacts. In a few minutes an internal note appears in the conversation with the marks «AI staff, not verified» and «Code analysis»: a hypothesis of the cause, the place in the code, what to check with the client. If the agent does not answer within 10 minutes, the block says the analysis is not done: work with the request as usual. Answer the client in your own words. The first line does not see this note. The administrator can start the analysis with a rule action «Ask for a code analysis».

**History and module map.** «Scan history» shows the date, the code version and the numbers of new, changed and gone errors, and the reasons for a rejected report. «Module map» suggests updates to the module list; the administrator presses «Apply to the module list».

## 15. Channels

A client can write in Telegram, WhatsApp, the chat of the portal, the widget or the website, and can call. Wherever they write from, there is one request and the whole conversation is in the portal. A channel only delivers messages: deadlines, rights and reply rules are shared. A short memo to sign: `docs/guides/staff-channels-memo.en.md`.

**The «Channel» field.** Above the reply to the client the «Channel» field shows where the reply goes: by default it is the channel of the client's last message. An unavailable channel is shown with a reason (the channel is off, the client is unreachable in this channel, the WhatsApp 24-hour window is closed, the request is private and is not posted to the group, the WhatsApp spend limit is reached). «Portal only» is always available: the client sees the reply in the portal and gets an email. A sent reply shows its delivery state: queued, sent, delivered, read, delivery failed. A failed delivery does not lose the reply: the client sees it in the portal.

**Personal chat and Telegram groups.** A client wrote to your personal Telegram: forward their message to the support bot. The bot asks on whose behalf to create the request and sends the number; if the client is not in the list, the request goes to «Unidentified». Files of a forwarded message are not carried over. In a project group a request is created only by an explicit action: the `/ticket` command in reply to the client's message or a mention of the bot. The bot replies in the thread with the request number and posts support replies there. Only the bot speaks on behalf of support in a group: do not give answers on the substance under your own name. Customer Care and the administrator link a group to an organization in «Settings», section «Channels», tab «Telegram groups», with the «Link» button.

**WhatsApp.** A free-form reply goes within 24 hours after the client's last message; the time left is shown above the reply field. When the window is closed, the reply is saved in the request, the client gets a short message that a reply is available and an email, and the reply itself reaches them when they write. Files of a reply are not sent to WhatsApp and stay in the portal. A long reply reaches the client as several messages in order. If the client has more than three open requests, the bot sends a list with the «Choose» button.

**The «Chats» section.** The «My status» block: «Online», «Away», «Offline». Only staff who are online get live chats, no more than four at a time. The section has three lists: chats waiting for a reply, your chats and chats where Tez is replying now. A chat opens as the usual request page with the «Live chat» mark; the first reply deadline in a live chat is 3 minutes. The client sees that support is typing, without the staff member's name. After 10 minutes of silence the chat becomes an ordinary request, and a later reply reaches the client as a notification. When you leave, set «Offline»: the portal hands your live chats out again. If the workspace stays closed for more than 10 minutes, the portal does it for you.

**The «Calls» section and the call card.** When your extension rings, a call card appears in the workspace: who may be calling, the organization and open requests. A phone number does not confirm identity: ask who is calling. After the conversation write the «Call summary», enter the «Ticket number» and press «Save», or choose «New ticket» or «Not a client». The call and the summary appear in the request; the client does not see them. The «Calls» section shows calls for 30 days, the filters «Missed», «Not handled», «Mine» and the «Handle» button for a call without a request. The client's number is shown partially in the card and in the section. A missed call creates a request with a callback deadline (30 working minutes) or is added to the client's open request; a conversation that took place closes the deadline. The «Call the client» button is in the request if the administrator turned it on and you have an extension. Pressing «Call the client» again while the PBX is dialing your extension does not repeat the call: wait a minute.

**Recording and transcription.** Call recording works only if the administrator turned it on. The recording is kept in the PBX and opens by a PBX link; every listening and every opening of a transcript is written to the audit log. The transcript and the summary from the service are machine-made and may contain errors. Only staff see them: they are not shown or forwarded to the client.

**The «Unidentified» queue.** It receives emails from unknown addresses, requests of guests from messengers and of website chat visitors. Before linking, a guest gets only the request number. Check who it is and link the request to an organization: «Link and invite» for an email, «Link» for a website visitor. Not a client: «Not a client». Spam: «Spam». The linking deadline is 4 working hours. You can chat with a website visitor while their tab is open; linking ends their chat, after that contact is by phone. «Not a client» and «Spam» ask for confirmation. A long queue is split into pages; after linking you stay on the same page.

**If a channel is unavailable.** Keep replying in the portal, choose another channel or «Portal only» and tell the head of the support department. Do not move the conversation to a personal messenger. The procedure: `docs/runbooks/channel-down.md`.
