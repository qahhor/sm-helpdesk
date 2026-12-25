import 'server-only';
import { getTranslations } from 'next-intl/server';
import type { SlaConfig } from '@/modules/hdr/api';
import { TIMINGS_DEFAULT, type Timings, WAIT_GAME_DEFAULT, WAIT_GAME_SECONDS_MAX, WAIT_GAME_SECONDS_MIN } from '@/modules/hdt/api';
import { LINE_TIMINGS_DEFAULT, LINE_TIMINGS_RANGE, type LineTimings } from '@/modules/hdt/api/timings';
import { priorityText } from '@/ui/ticket-status';
import { PRIORITIES } from './editor';
import type { NumberField, NumberSection } from './NumbersForm';

// Поля вкладок "Линии и каналы" и "Напоминания и автозакрытие": подпись, подсказка с пределами и умолчанием, значение.

type Field = Omit<NumberField, 'error' | 'value'> & { value: number | null };
const withErrors = (t: Awaited<ReturnType<typeof getTranslations<'agent.settings.sla'>>>, fields: Field[]): NumberField[] =>
  fields.map((field) => ({ ...field, value: field.value === null ? '' : String(field.value), error: t('numbers.range', { min: field.min, max: field.max }) }));

export async function lineSections(values: LineTimings, config: SlaConfig): Promise<NumberSection[]> {
  const t = await getTranslations('agent.settings.sla');
  const single = (key: keyof typeof LINE_TIMINGS_DEFAULT): Field => {
    const [min, max] = LINE_TIMINGS_RANGE[key];
    return { name: key, label: t(`numbers.${key === 'unidentified' ? 'hours' : 'minutes'}`), hint: t('numbers.hint', { min, max, value: LINE_TIMINGS_DEFAULT[key] }), min, max, value: values[key] };
  };
  return [
    {
      id: 'sla-pickup', title: t('pickup.title'), text: t('pickup.intro'),
      fields: withErrors(t, PRIORITIES.map((priority) => ({
        name: `pickup.${priority}`, label: t('pickup.field', { priority: priorityText(priority) }), hint: t('pickup.hint', { minutes: config.policies[priority].firstResponseMinutes }),
        min: 1, max: 100_000, optional: true, value: values.pickup[priority],
      }))),
    },
    ...(['sales', 'live', 'callback', 'unidentified'] as const).map((key) => ({ id: `sla-${key}`, title: t(`${key}.title`), text: t(`${key}.intro`), fields: withErrors(t, [single(key)]) })),
    {
      id: 'sla-wait-game', title: t('waitGame.title'), text: t('waitGame.intro'),
      check: { name: 'waitGame.enabled', label: t('waitGame.enabled'), checked: values.waitGame.enabled },
      fields: withErrors(t, [{
        name: 'waitGame.seconds', label: t('waitGame.seconds'), hint: t('waitGame.secondsHint', { min: WAIT_GAME_SECONDS_MIN, max: WAIT_GAME_SECONDS_MAX, value: WAIT_GAME_DEFAULT.seconds }),
        min: WAIT_GAME_SECONDS_MIN, max: WAIT_GAME_SECONDS_MAX, value: values.waitGame.seconds,
      }]),
    },
  ];
}

export async function reminderSections(timings: Timings, notifySoon: boolean): Promise<NumberSection[]> {
  const t = await getTranslations('agent.settings.sla');
  return [{
    id: 'sla-soon', title: t('soon.title'), text: t('soon.intro'), check: { name: 'notifySoon', label: t('soon.enabled'), checked: notifySoon }, fields: [],
  }, {
    id: 'sla-timings', title: t('timings.title'), text: t('timings.intro'),
    fields: withErrors(t, (['waitingReminderDays', 'autocloseResolvedDays', 'autocloseWaitingDays', 'updateIntervalDays'] as const).map((key) => ({
      name: key, label: t(`timings.${key}`), hint: t('timings.default', { days: TIMINGS_DEFAULT[key] }), min: 1, max: 30, value: timings[key],
    }))),
  }];
}
