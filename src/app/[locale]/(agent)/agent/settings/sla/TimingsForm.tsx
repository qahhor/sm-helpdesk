import { getTranslations } from 'next-intl/server';
import { TIMINGS_DEFAULT, type Timings } from '@/modules/hdt/api';

import { Card, CardContent } from '@/ui/components/card';
import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';
import { saveTimingsAction } from './actions';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { SectionTitle } from '@/ui/components/typography';

// Сроки напоминаний и автозакрытия (решение 24): четыре поля в рабочих днях от 1 до 30, значения по умолчанию подписаны.
// С UX3 на экране "Сроки и рабочее время" рядом с остальными сроками (аудит удобства 06.12.2026, Н3; решение 0316).

const FIELDS = ['waitingReminderDays', 'autocloseResolvedDays', 'autocloseWaitingDays', 'updateIntervalDays'] as const;

export async function TimingsForm({ timings }: { timings: Timings }) {
  const t = await getTranslations('agent.settings.sla.timings');
  return (
    <section aria-labelledby="sla-timings" className="flex flex-col gap-3">
      <SectionTitle id="sla-timings">
        {t('title')}
      </SectionTitle>
      <p className="text-secondary-foreground">{t('intro')}</p>
      <Card>
        <CardContent className="pt-6">
          <form action={saveTimingsAction} className="flex flex-col gap-3">
            {FIELDS.map((field) => (
              <div key={field} className="flex flex-col gap-1">
                <Label htmlFor={`timing-${field}`}>{t(field)}</Label>
                <Input
                  id={`timing-${field}`}
                  name={field}
                  type="number"
                  min={1}
                  max={30}
                  required
                  defaultValue={timings[field]}
                  className="max-w-32"
                  aria-describedby={`timing-${field}-hint`}
                />
                <p id={`timing-${field}-hint`} className="text-sm text-secondary-foreground">
                  {t('default', { days: TIMINGS_DEFAULT[field] })}
                </p>
              </div>
            ))}
            <SubmitButton className="self-start">
              {t('save')}
            </SubmitButton>
          </form>
        </CardContent>
      </Card>
    </section>
  );
}
