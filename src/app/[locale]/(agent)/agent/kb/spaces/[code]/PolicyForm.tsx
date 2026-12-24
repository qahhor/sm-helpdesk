import { randomUUID } from 'node:crypto';
import { getTranslations } from 'next-intl/server';
import { APPROVAL_STEPS_MAX, KB_SPACE_ROLES, POLICY_PRESETS, policyPresetOf, REVIEW_PERIOD_DAYS_MAX, REVIEW_PERIOD_DAYS_MIN } from '@/modules/hdk/api/constants';
import type { SpaceDetail } from '@/modules/hdk/api/spaces';
import { Alert } from '@/ui/components/alert';
import { Card, CardContent } from '@/ui/components/card';
import { ChoiceGroup } from '@/ui/components/choice-group';
import { FocusNotice } from '@/ui/components/FocusNotice';
import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';
import { Select } from '@/ui/components/select';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { savePolicyAction } from '../actions';
import { SectionTitle } from '@/ui/components/typography';
import { Checkbox } from '@/ui/components/checkbox';

// Правило согласования пространства (веха K2, задача 7; KB-43, ТЗ 18.5; решения 5 и 19 плана K2, решения 0210 и 0214):
// число шагов, самопубликация, роли последнего шага (final_roles) и письма о согласовании (notify_email). Меняет
// управляющий со свежим входом; итог стоит у формы и получает фокус. Задача 3 (решение 0211): "открыто AI-сотруднику"
// и срок актуальности статей пространства в той же форме, сохраняются одной транзакцией со своей строкой журнала.
// План HDK3, У9: правило выбирают одним из трёх вариантов, шаги и роли последнего шага спрятаны в "Настроить".

const RESULTS = new Set(['saved', 'forbidden', 'stale_session', 'invalid_input', 'not_found', 'conflict_space']);

export async function PolicyForm({ detail, result, reauth }: { detail: SpaceDetail; result?: string; reauth: string }) {
  const p = await getTranslations('agent.kb.spaces.policy');
  const roles = await getTranslations('agent.kb.spaces.roles');
  const policy = detail.approvalPolicy;
  const preset = policyPresetOf(policy);
  // Открытую версию утверждает не автор (KB-43): вариант без проверки у открытого пространства не предлагается.
  const presets = POLICY_PRESETS.filter((value) => value !== 'none' || detail.maxAudience !== 'public' || preset === 'none');
  const shown = result && RESULTS.has(result) ? result : null;
  return (
    <section aria-labelledby="space-policy" className="flex scroll-mt-header flex-col gap-3" data-testid="space-policy">
      <SectionTitle id="space-policy">
        {p('title')}
      </SectionTitle>
      <p className="max-w-prose text-sm text-secondary-foreground">{p('intro')}</p>
      {shown && (
        <FocusNotice key={randomUUID()} className="scroll-mt-header">
          {shown === 'saved' ? (
            <Alert tone="success">{p('done')}</Alert>
          ) : (
            <Alert tone="danger">
              {p(`errors.${shown as 'forbidden'}`)}{' '}
              {shown === 'stale_session' && (
                <a href={reauth} className="font-semibold underline">
                  {p('reauth')}
                </a>
              )}
            </Alert>
          )}
        </FocusNotice>
      )}
      <Card className="max-w-prose">
        <CardContent className="pt-6">
          <form action={savePolicyAction} className="flex flex-col gap-4" aria-labelledby="space-policy">
            <input type="hidden" name="code" value={detail.code} />
            <ChoiceGroup look="tiles" name="preset" legend={p('preset')} defaultValue={preset} options={presets.map((value) => ({ value, label: p(`presets.${value}.title`), hint: p(`presets.${value}.hint`) }))} />
            <details open={preset === 'custom'} className="rounded-control border border-border px-3" data-testid="policy-custom">
              <summary className="flex min-h-control cursor-pointer items-center rounded-control text-sm font-medium text-link outline-none focus-visible:ring-2 focus-visible:ring-ring">{p('customize')}</summary>
              <div className="flex flex-col gap-4 pb-3">
            <div className="flex flex-col gap-1">
              <Label htmlFor="policy-steps">{p('steps')}</Label>
              <Select id="policy-steps" name="steps" defaultValue={String(policy.steps)} aria-describedby="policy-steps-hint" className="tablet:max-w-xs">
                {Array.from({ length: APPROVAL_STEPS_MAX }, (_, i) => i + 1).map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </Select>
              <p id="policy-steps-hint" className="text-sm text-secondary-foreground">
                {p('stepsHint', { max: APPROVAL_STEPS_MAX })}
              </p>
            </div>
            <div className="flex flex-col gap-1">
              <label className="flex min-h-control-small items-center gap-2">
                <Checkbox name="selfPublish" defaultChecked={policy.selfPublish} aria-describedby="policy-self-hint" />
                {p('selfPublish')}
              </label>
              <p id="policy-self-hint" className="text-sm text-secondary-foreground">
                {p('selfPublishHint')}
              </p>
            </div>
            <fieldset className="flex flex-col gap-1" aria-describedby="policy-roles-hint">
              <legend className="text-sm font-medium">{p('finalRoles')}</legend>
              <div className="flex flex-wrap gap-x-4">
                {KB_SPACE_ROLES.map((role) => (
                  <label key={role} className="flex min-h-control-small items-center gap-2">
                    <Checkbox name="finalRoles" value={role} defaultChecked={policy.finalRoles.includes(role)} />
                    {roles(role)}
                  </label>
                ))}
              </div>
              <p id="policy-roles-hint" className="text-sm text-secondary-foreground">
                {p('finalRolesHint')}
              </p>
            </fieldset>
              </div>
            </details>
            <div className="flex flex-col gap-1">
              <label className="flex min-h-control-small items-center gap-2">
                <Checkbox name="notifyEmail" defaultChecked={policy.notifyEmail} aria-describedby="policy-email-hint" />
                {p('notifyEmail')}
              </label>
              <p id="policy-email-hint" className="text-sm text-secondary-foreground">
                {p('notifyEmailHint')}
              </p>
            </div>
            <div className="flex flex-col gap-1">
              <label className="flex min-h-control-small items-center gap-2">
                <Checkbox name="aiVisible" defaultChecked={detail.aiVisible} aria-describedby="policy-ai-hint" />
                {p('aiVisible')}
              </label>
              <p id="policy-ai-hint" className="text-sm text-secondary-foreground">
                {p('aiVisibleHint')}
              </p>
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor="policy-period">{p('reviewPeriod')}</Label>
              <Input
                id="policy-period"
                name="reviewPeriodDays"
                type="number"
                inputMode="numeric"
                min={REVIEW_PERIOD_DAYS_MIN}
                max={REVIEW_PERIOD_DAYS_MAX}
                step={1}
                defaultValue={detail.reviewPeriodDays ?? ''}
                aria-describedby="policy-period-hint"
                className="tablet:max-w-xs"
              />
              <p id="policy-period-hint" className="text-sm text-secondary-foreground">
                {p('reviewPeriodHint', { min: REVIEW_PERIOD_DAYS_MIN, max: REVIEW_PERIOD_DAYS_MAX })}
              </p>
            </div>
            <SubmitButton className="self-start">{p('save')}</SubmitButton>
          </form>
        </CardContent>
      </Card>
    </section>
  );
}
