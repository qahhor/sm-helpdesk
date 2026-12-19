import * as z from 'zod';
import { goals, invalid } from './contacts';

const person = z.uuid().toLowerCase();
const dueTime = z.iso.datetime({ offset: true });
export type ImportedContact = { line: number; code: string; personId?: string; due?: string; error?: string };

/** Строгий формат UTF-8. Переносы строк внутри кода, даты или идентификатора недопустимы. */
export function readContactsCsv(csv: string, purpose: string, now: Date): ImportedContact[] {
  if (csv.length > 262144) invalid();
  const lines = csv
    .replace(/^\uFEFF/, '')
    .trimEnd()
    .split(/\r?\n/);
  if (lines.length < 2 || lines.length > 501) invalid();
  const sep = lines[0] === 'organization,contact,goal,due' ? ',' : lines[0] === 'organization;contact;goal;due' ? ';' : invalid();
  return lines.slice(1).map((line, index) => {
    const row = { line: index + 2, code: '' };
    const values = line.split(sep).map((field) => field.trim().replace(/^"([^"]*)"$/, '$1'));
    if (values.length !== 4 || values.some((v) => v.includes('"') || !v || v.length > 64 || /^[=+@-]/.test(v)))
      return { ...row, error: 'csv' };
    const [code, contact, goal, due] = values as [string, string, string, string];
    const id = person.safeParse(contact);
    if (!id.success) return { ...row, error: 'person' };
    if (!z.enum(goals).safeParse(goal).success || goal !== purpose) return { ...row, error: 'purpose' };
    if (!dueTime.safeParse(due).success || new Date(due) <= now) return { ...row, error: 'deadline' };
    return { ...row, code, personId: id.data, due: new Date(due).toISOString() };
  });
}
