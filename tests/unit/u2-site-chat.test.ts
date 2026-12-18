import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';

// Веха U2, шаг U2-8 (docs/archive/plans/U2.md): чат на сайте по холсту "3 · Чат сайта" (метки Ч1-Ч4) и закреплённое поле
// ввода чата на телефоне (находка Н1 решения 0402). Поведение проверяют u2-site-chat-phone, chat-c4 и chat-c3.

const read = (file: string) => readFileSync(file, 'utf8');

test('шапка чата сайта: тёмная полоса, Тез из пакета бренда в белом круге, закреплена сверху (Ч1)', () => {
  const chat = read('src/ui/site-chat/SiteChat.tsx');
  expect(chat).toMatch(/<header className="sticky top-0 z-sticky flex items-center gap-3 bg-header [^"]*text-header-foreground">/);
  expect(chat).toContain('<TezMark size={32} onDark={false} />');
  // Все состояния окна (выключен, начало, загрузка, разговор) с одной шапкой.
  expect(chat.match(/<ChatHeader title=\{labels\.title\} reply=\{reply\} \/>/g)).toHaveLength(4);
});

test('поле ввода чата сайта закреплено внизу, переписка пузырями, окно прокручивается к новой реплике (Ч4)', () => {
  const chat = read('src/ui/site-chat/SiteChat.tsx');
  expect(chat).toMatch(/<div className="sticky bottom-0 z-sticky [^"]*bg-card[^"]*" data-site-chat-composer="">/);
  expect(chat).toContain("const OWN = 'motion-safe:animate-message-in self-end rounded-card rounded-ee-bubble-tail bg-selected");
  expect(chat).toContain("rounded-es-bubble-tail bg-card");
  expect(chat).toMatch(/\{labels\.bot\}<\/span>\s*\{\/\*[^*]*\*\/\}\s*<div className=\{BOT\}>/);
  expect(chat).toMatch(/window\.scrollTo\(\{ top: document\.documentElement\.scrollHeight \}\)/);
  expect(read('src/app/[locale]/(public)/embed/site-chat/page.tsx')).not.toMatch(/<main[^>]*\bp-4\b/);
});

test('живой чат в виджете: поле ответа закреплено внизу панели только в режиме чата', () => {
  const ticket = read('src/ui/widget/TicketView.tsx');
  expect(ticket).toMatch(/<div className=\{chat \? 'sticky bottom-0 z-sticky [^']*bg-card[^']*' : 'contents'\}>\s*\{chat && <ChatGameSlot \/>\}\s*<form\s+[^>]*data-chat-composer/);
  expect(ticket).toMatch(/if \(chat && lines > 0\) window\.scrollTo/);
});

test('приглашение в чате сайта и кабинете стоит после переписки перед полем ответа', () => {
  const site = read('src/ui/site-chat/SiteChat.tsx');
  expect(site).toMatch(/data-site-chat-composer="">\s*\{state === 'staff' && <ChatGameSlot \/>\}[\s\S]*?<form onSubmit=\{send\}/);
  const portal = read('src/app/[locale]/(portal)/tickets/[number]/page.tsx');
  expect(portal).toMatch(/<PortalChatBar[\s\S]+<ChatGameSlot \/>\}\s*<\/ChatGameLayout>\s*\{ticket\.can\.reply && \(\s*<ReplyForm/);
});

test('CR-1: строка срока ответа под заголовком шапки чата сайта и в пустом чате виджета', () => {
  const chat = read('src/ui/site-chat/SiteChat.tsx');
  expect(chat).toMatch(/function ChatHeader\(\{ title, reply \}/);
  expect(chat).toMatch(/\{reply \? <p className="text-xs" data-chat-reply="">\{reply\}<\/p> : null\}/);
  expect(chat.match(/<ChatHeader title=\{labels\.title\} reply=\{reply\} \/>/g)).toHaveLength(4);
  const tab = read('src/ui/widget/ChatTab.tsx');
  expect(tab).toMatch(/data-chat-reply=""/);
  for (const locale of ['ru', 'en', 'uz']) {
    const messages = JSON.parse(read(`messages/${locale}.json`));
    expect(messages.channels.site.chat.reply).toContain('{minutes}');
    expect(messages.client.chat.reply).toContain('{minutes}');
  }
});
