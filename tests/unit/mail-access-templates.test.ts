import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { MAIL_TEMPLATES, type MailTemplate } from '@/modules/hdn/mail/render';

// Проверка W15, M3 (решение 0228). Письмо ждёт в очереди, и получатель за это время может потерять доступ к объекту.
// Очередь перед отправкой спрашивает модуль объекта через реестр (src/modules/hdc/mail-access.ts), но шаблон без
// подключённой проверки уходит как раньше. Поэтому каждый шаблон письма здесь отнесён к виду, и новый шаблон без
// строки в этом перечне не проходит проверку типов (pnpm check). Шаблон с названием или текстом статьи, блока или
// другого объекта базы знаний для сотрудника обязан иметь проверку доступа, подключённую в src/wiring.ts.
//
// knowledge: несёт название или текст объекта базы знаний, доступ к которому задан уровнем в пространстве.
// published: несёт текст копии для читателей (hdk_published), выбранной для клиента в момент ответа; письмо уходит
//            сразу за ответом, повторной проверки нет (принято, решение 0228).
// other: объектов базы знаний не несёт (обращения, идеи, известные проблемы, служебные письма).
const KINDS = {
  release_published: 'knowledge',
  ticket_created: 'other',
  ticket_reply: 'other',
  ticket_status: 'other',
  ticket_resolved: 'other',
  waiting_reminder: 'other',
  unidentified_ack: 'other',
  staff_mention: 'other',
  staff_breach: 'other',
  staff_update_due: 'other',
  staff_dev_task_closed: 'other',
  holidays_reminder: 'other',
  oncall_p1: 'other',
  staff_rule: 'other',
  oncall_rule: 'other',
  staff_csat_low: 'other',
  inbound_test: 'other',
  ops_alert: 'other',
  idea_status: 'other',
  staff_idea_moderation: 'other',
  staff_idea_cycle: 'other',
  staff_idea_dev_task_closed: 'other',
  tez_answer: 'published',
  tez_ack: 'other',
  problem_update: 'other',
  tez_notice: 'other',
  staff_problem_dev_task: 'other',
  staff_kb_flow: 'knowledge',
} as const satisfies Record<MailTemplate, 'knowledge' | 'published' | 'other'>;

const wired = new Set([...readFileSync('src/wiring.ts', 'utf8').matchAll(/registerMailAccessCheck\('([a-z_]+)'/g)].map((m) => m[1]));

test('every mail template is classified', () => {
  expect(Object.keys(KINDS).sort()).toEqual([...MAIL_TEMPLATES].sort());
});

test('every mail template with the text of a knowledge base object has an access check wired', () => {
  const knowledge = MAIL_TEMPLATES.filter((template) => KINDS[template] === 'knowledge');
  expect(knowledge).toContain('staff_kb_flow');
  for (const template of knowledge) expect(wired.has(template), `${template}: нет registerMailAccessCheck в src/wiring.ts`).toBe(true);
  // Шаблон с именем базы знаний не записан как "прочее".
  for (const template of MAIL_TEMPLATES) if (/(^|_)kb(_|$)/.test(template)) expect(KINDS[template], template).toBe('knowledge');
  // Проверка подключена только для существующих шаблонов.
  for (const template of wired) expect(MAIL_TEMPLATES as readonly string[]).toContain(template);
});
