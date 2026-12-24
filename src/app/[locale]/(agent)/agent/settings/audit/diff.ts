import type { AuditRow } from '@/modules/hdc/api';

// Изменения записи журнала строками текста: "поле: было → стало" или "поле: значение".
// Поля и значения-коды переводит label (messages: agent.settings.audit.diffKeys и diffValues),
// неизвестное остаётся как есть (проверка main, Q14). Разметки из данных нет: только текст.

type Label = (raw: string) => string;

function plain(value: unknown, label: Label, none: string): string {
  if (value === null || value === undefined) return none;
  if (Array.isArray(value)) return value.map((item) => plain(item, label, none)).join(', ');
  if (typeof value === 'object') return JSON.stringify(value);
  return label(String(value));
}

type Change = { key: string; name: string; before?: string; value: string };

export function diffFields(diff: AuditRow['diff'], label: Label, none: string): Change[] {
  return Object.entries(diff ?? {}).map(([key, value]) => {
    const date = typeof value === 'string' && /^\d{4}-\d{2}-\d{2}(T|$)/.test(value);
    const name = label(date && key === 'from' ? 'periodFrom' : date && key === 'to' ? 'periodTo' : key);
    if (value && typeof value === 'object' && !Array.isArray(value) && 'from' in value && 'to' in value) {
      return { key, name, before: plain(value.from, label, none), value: plain(value.to, label, none) };
    }
    return { key, name, value: plain(value, label, none) };
  });
}

export function diffLines(diff: AuditRow['diff'], label: Label, none: string): string[] {
  return diffFields(diff, label, none).map(({ name, before, value }) =>
    name + ': ' + (before === undefined ? '' : before + ' → ') + value);
}
