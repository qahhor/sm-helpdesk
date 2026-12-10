> Черновик для юриста. Draft for the lawyer: not shown in the portal until approved. Translation of `docs/legal/privacy-draft.ru.md` (plan M9, task 11). The approved text goes to `content/legal/privacy.en.md`.

# Smartup Hub personal data processing policy

Smartup Hub (hub.smartup24.com) is the support portal for Smartup clients. This page describes what data the portal stores, whom it shares it with, how long it keeps it and what rights the user has.

## What data the portal stores

- Name and, if Smartup provides them, email address and phone number.
- User identifier in Smartup, the organization and its tax number (INN).
- Telegram identifier, if the user linked the portal bot or wrote to it.
- Phone number and WhatsApp identifier, if the user wrote to the support number in WhatsApp or linked WhatsApp in the profile.
- Name and phone number of a website visitor who started a chat with support.
- Information about calls to support: time, direction, numbers, duration and the summary written by a staff member.
- If call recording is on: a link to the recording in the PBX storage, a machine transcript and a short summary of the conversation. The recording itself is not stored in the portal.
- Interface language.
- Request texts and their attachments, including messages and files the user sent through messengers and chat.
- Technical sign-in logs: time, address the request came from, device type.

## Why the portal processes data

So that the user can sign in to the portal, create support requests and receive replies and notifications, and Smartup support can answer quickly and to the point.

## Who receives the data

The portal shares data only with providers it cannot work without (subprocessors):

- Hetzner: hosting of the portal and the database.
- Cloudflare: network, bot protection and file storage.
- Resend: sending emails.
- Telegram: notifications and backup sign-in links through the portal bot. The bot receives the request number, a subject of up to 60 characters and a link, without the request text.
- Anthropic: request texts for the first line of support and answer review, texts for solution drafts and translations.
- Hermes Agent via Anthropic and OpenAI: anonymized request texts (without names, addresses, phone numbers and organization names) for internal support summaries and analysis that clients do not see.
- Meta: WhatsApp messages, if the user writes to support through WhatsApp (details in the communication channels section).
- OnlinePBX: support telephony: call numbers, time and duration, and call recordings if recording is turned on.
- KotibAI: transcription of conversations and voice messages, only if transcription is turned on and a support employee requested it.

Servers of these providers may be located outside Uzbekistan. The list is updated in this policy before each new stage of the portal starts.

> Stage 3 addition (communication channels), 08.12.2026, approved by the owner together with the lawyer on 10.12.2026 (decision 0323): Meta, OnlinePBX and KotibAI moved to the subprocessor list, the text is published in `content/legal/` as the 2026-12-10 edition.

## Communication channels: messengers, chat and phone

The user decides whether to contact support through a messenger, a chat or a call. When they use a channel, the provider of that channel receives part of the data:

- Telegram: the text of messages and files the user sent to the support bot or within a request in a project group, and support replies on those requests. The portal does not keep group conversation outside requests.
- Meta (WhatsApp): the text of messages and files the user sent to the support number in WhatsApp, support replies, a short message that a reply is available, and the user's phone number.
- OnlinePBX (telephony): calls to support go through the OnlinePBX phone system, which receives the numbers, time and duration of calls. A call recording, if recording is on, stays in the PBX storage: the portal keeps only a link to it and gives it to a support staff member, and every listening is written to the audit log.
- KotibAI (transcription service): the audio of a conversation or a voice message and the language code. It is sent only if transcription is turned on in the portal settings and only when a support staff member asked for a transcript of that conversation or message. The name, organization, request number and phone number are not sent separately, but may be spoken in the conversation itself. The service returns a text and a short summary; they are marked as machine-made and are visible only to support staff.

Website chat: the visitor gives a name and a phone number. Their questions are processed by the AI service (Anthropic) to answer from the public help; a staff member calls back by phone if the visitor left the chat.

Call recording and transcription are off by default and are turned on by a separate decision. A phone number and a messenger name do not confirm identity: they do not give the user access to the organization's requests.

## AI assistant

The AI assistant may reply to a request first. The request text is processed by an external AI service (Anthropic). AI processing for an organization is turned on only after its written consent; without consent, requests go straight to support staff. The organization may decline AI processing at any time: contact your Smartup manager.

Messages the user sent to chat and messengers are processed under the same rules as the request text. The AI service does not receive voice messages and call recordings as audio, transcripts and conversation summaries, phone numbers, Telegram identifiers or group conversation outside requests.

## How long data is kept

- Requests and correspondence: while the contract with the client is in force and 3 years after it ends.
- Attachments: 1 year after the request is closed.
- Transcripts, short conversation summaries and links to recordings: 365 days, then deleted. They are deleted at once when the channel is unlinked or the account is deleted.
- Call recordings: kept in the OnlinePBX phone system, not in the portal.
- Raw events of messengers and the phone system: 30 days.
- Technical logs: 30 days.
- Audit log of actions with rights and settings: 3 years.

## User rights

- Find out what data about them is stored.
- Correct the name, email address and language in the portal profile.
- Unlink Telegram and WhatsApp and remove the phone number in the profile at any time. After unlinking, the channel identifier is deleted.
- Receive WhatsApp notifications only with consent given in the profile, and withdraw it there.
- Ask to delete the account. Then the name and email address are replaced with anonymized values, and request texts stay with the organization: it needs them for its work.

## How to contact us

Ask questions about data processing to your Smartup manager or to support through the portal.

> Questions for the lawyer are in the Russian draft. Lines starting with ">" are not carried over to the portal.
