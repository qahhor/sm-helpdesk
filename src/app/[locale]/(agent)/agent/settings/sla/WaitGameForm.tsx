import { getTranslations } from 'next-intl/server';
import { WAIT_GAME_DEFAULT, WAIT_GAME_SECONDS_MAX, WAIT_GAME_SECONDS_MIN, type WaitGame } from '@/modules/hdt/api';
import { Card, CardContent } from '@/ui/components/card';
import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { SectionTitle } from '@/ui/components/typography';
import { saveWaitGameAction } from './actions';

// Мини-игра, пока клиент ждёт ответа в живом чате (план GAME1, решение 0460): включение и порог в секундах. По
// умолчанию выключено. Изменение пишется в журнал (settings.changed), нужен свежий вход администратора.

export async function WaitGameForm({ value }: { value: WaitGame }) {
  const t = await getTranslations('agent.settings.sla.waitGame');
  return (
    <section aria-labelledby="sla-wait-game" className="flex flex-col gap-3">
      <SectionTitle className="scroll-mt-20" id="sla-wait-game">
        {t('title')}
      </SectionTitle>
      <p className="text-sm text-secondary-foreground">{t('intro')}</p>
      <Card>
        <CardContent className="@container pt-4">
          <form action={saveWaitGameAction} className="flex flex-col gap-3">
            <label className="flex min-h-11 items-center gap-3">
              <input type="checkbox" name="enabled" defaultChecked={value.enabled} className="size-5 accent-primary" />
              <span>{t('enabled')}</span>
            </label>
            <div className="flex flex-col gap-1">
              <Label htmlFor="wait-game-seconds">{t('seconds')}</Label>
              <Input
                id="wait-game-seconds"
                name="seconds"
                type="number"
                min={WAIT_GAME_SECONDS_MIN}
                max={WAIT_GAME_SECONDS_MAX}
                required
                defaultValue={value.seconds}
                className="max-w-32 tabular-nums"
                aria-describedby="wait-game-seconds-hint"
              />
              <p id="wait-game-seconds-hint" className="text-sm text-secondary-foreground">
                {t('secondsHint', { min: WAIT_GAME_SECONDS_MIN, max: WAIT_GAME_SECONDS_MAX, value: WAIT_GAME_DEFAULT.seconds })}
              </p>
            </div>
            <SubmitButton className="h-auto min-h-control max-w-full self-start whitespace-normal">{t('save')}</SubmitButton>
          </form>
        </CardContent>
      </Card>
    </section>
  );
}
