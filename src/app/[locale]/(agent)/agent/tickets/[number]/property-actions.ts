'use server';

import { addTicketTag, removeTicketTag, setPriority, setTicketModule, setTicketType } from '@/modules/hdt/api';
import { acceptTriage } from '@/modules/hdt/api/triage';
import { run, text } from './action-run';

// Свойства обращения обычными формами (план M3, задача 7): приоритет, тип, модуль, теги, принятие разбора. Поля без
// "Применить" идут через field-actions.ts; эти формы остаются для страницы без скриптов.

export async function priorityAction(form: FormData): Promise<void> {
  await run(form, (staff, number) => setPriority(staff, { number, priority: text(form, 'priority'), reason: text(form, 'reason'), seenVersion: text(form, 'seen') || undefined }), 'priority');
}

/** Тег по названию: нет такого в справочнике, создаётся (FR-AUTO-13). */
export async function addTagAction(form: FormData): Promise<void> {
  await run(form, (staff, number) => addTicketTag(staff, { number, name: text(form, 'name') }), 'tagged');
}

export async function removeTagAction(form: FormData): Promise<void> {
  await run(form, (staff, number) => removeTicketTag(staff, { number, tagId: text(form, 'tagId') }), 'untagged');
}

export async function typeAction(form: FormData): Promise<void> {
  await run(form, (staff, number) => setTicketType(staff, { number, type: text(form, 'type'), seenVersion: text(form, 'seen') || undefined }), 'type');
}

export async function moduleAction(form: FormData): Promise<void> {
  await run(form, (staff, number) => setTicketModule(staff, { number, moduleId: text(form, 'moduleId') || null, seenVersion: text(form, 'seen') || undefined }), 'module');
}

/** "Принять" у предложения разбора или "Принять всё" (план M5b, задача 7; FR-TRI-02). Поле меняет только это нажатие. */
export async function acceptTriageAction(form: FormData): Promise<void> {
  const field = text(form, 'field');
  await run(form, async (staff, number) => void (await acceptTriage(staff, { number, fields: field === 'all' ? 'all' : [field] })), 'triaged');
}
