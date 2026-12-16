import 'server-only';
import { getTranslations } from 'next-intl/server';
import { type RuleRecord, shippedBuiltinCode } from '@/modules/hdw/api';

// Название и сводка правила словами на языке страницы (HDW1, У1 и У9): для списка правил, страницы правила и
// предупреждения о выключенных встроенных уведомлениях.

type Named = Pick<RuleRecord, 'pcode' | 'name'>;
type Summarized = Pick<RuleRecord, 'conditions' | 'actions'>;

/** Первая буква строчной, если слово не начинается с сокращения (AI, P1, SLA). */
const lower = (text: string): string => (text.length > 1 && text[1] === text[1]?.toLowerCase() ? text[0]!.toLocaleLowerCase() + text.slice(1) : text);

export async function ruleTexts(): Promise<{ name: (rule: Named) => string; summary: (rule: Summarized) => string }> {
  const r = await getTranslations('agent.settings.rules');
  const label = (group: 'fields' | 'actions', key: string) => lower(r.has(`${group}.${key}`) ? r(`${group}.${key}`) : key);
  return {
    // Предустановленное правило с поставочным названием: перевод по коду; своё название администратора как есть.
    name: (rule) => {
      const code = shippedBuiltinCode(rule);
      return code ? r(`builtinNames.${code}`) : rule.name;
    },
    // "Если приоритет, категория клиента, то сменить очередь, уведомить": виды условий и действий без значений.
    summary: (rule) => {
      const conditions = [...new Set(rule.conditions.items.map((item) => label('fields', item.field)))].join(', ');
      const actions = [...new Set(rule.actions.map((item) => label('actions', item.action)))].join(', ');
      return conditions ? r('summary.if', { conditions, actions }) : r('summary.always', { actions });
    },
  };
}
