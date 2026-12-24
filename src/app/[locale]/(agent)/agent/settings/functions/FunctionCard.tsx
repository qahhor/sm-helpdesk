import { getTranslations } from 'next-intl/server';
import { Link } from '@/i18n/navigation';
import { buttonVariants } from '@/ui/components/button';
import { ConfirmDialog } from '@/ui/components/ConfirmDialog';
import { Select } from '@/ui/components/select';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { setFunctionAction } from './actions';
import type { FunctionRow } from './view';

/** Строка функции: название, что она делает, действующее состояние с причиной и способ изменить. */
export async function FunctionCard({ row }: { row: FunctionRow }) {
  const t = await getTranslations('agent.settings.functions');
  const { def, value, active, blockedBy } = row;
  const name = t(`items.${def.key}.title`);
  const label = typeof value === 'string' ? t(`modes.${value}`) : t(value ? 'on' : 'off');
  const next = value === true ? 'off' : 'on';
  const action = t(next === 'on' ? 'turnOn' : 'turnOff');
  return (
    <li data-function={def.key} data-state={String(value)} className="flex flex-col gap-3 py-4 first:pt-0 last:pb-0 laptop:flex-row laptop:items-start laptop:justify-between">
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="flex flex-wrap items-center gap-2">
          <h3 id={`fn-${def.key}`} className="font-semibold">{name}</h3>
          <StatusLabel tone={active ? 'green' : blockedBy ? 'orange' : 'gray'} className="whitespace-normal">{label}</StatusLabel>
          {def.sensitive && <StatusLabel tone="purple">{t('sensitive')}</StatusLabel>}
        </div>
        <p className="text-sm text-secondary-foreground">{t(`items.${def.key}.text`)}</p>
        {blockedBy && <p className="text-sm font-medium text-label-orange-fg">{t('needs', { name: t(`items.${blockedBy}.title`) })}</p>}
        {def.edit === 'console' && (
          <p className="text-sm text-secondary-foreground wrap-anywhere">
            {t('console')}{' '}
            <code translate="no" className="text-caption">{`hub settings:set --code ${def.code} --value ${next} --admin <email> --reason <text>`}</code>
          </p>
        )}
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-2">
        {def.edit === 'here' && def.kind === 'switch' && (def.sensitive ? (
          <ConfirmDialog
            action={setFunctionAction}
            fields={{ key: def.key, value: next, confirmed: '1' }}
            tone={next === 'off' ? 'danger' : 'primary'}
            triggerVariant="secondary"
            size="small"
            testId={`fn-toggle-${def.key}`}
            labels={{
              open: action,
              title: t(next === 'on' ? 'confirm.onTitle' : 'confirm.offTitle', { name }),
              text: next === 'on' ? t(`items.${def.key}.text`) : t('confirm.offText'),
              confirm: action,
              cancel: t('confirm.cancel'),
              close: t('confirm.close'),
            }}
          />
        ) : (
          <form action={setFunctionAction}>
            <input type="hidden" name="key" value={def.key} />
            <input type="hidden" name="value" value={next} />
            <SubmitButton variant="secondary" size="small" aria-label={t('actionFor', { action, name })} data-testid={`fn-toggle-${def.key}`}>{action}</SubmitButton>
          </form>
        ))}
        {def.edit === 'here' && def.kind === 'mode' && (
          <form action={setFunctionAction} className="flex flex-wrap items-center gap-2">
            <input type="hidden" name="key" value={def.key} />
            <Select name="value" defaultValue={String(value)} aria-label={t('choose')}>
              {def.options.map((option) => <option key={option} value={option}>{t(`modes.${option}`)}</option>)}
            </Select>
            <SubmitButton variant="secondary" size="small">{t('save')}</SubmitButton>
          </form>
        )}
        {def.edit === 'screen' && def.screen && (
          <Link href={def.screen} prefetch={false} aria-describedby={`fn-${def.key}`} className={buttonVariants({ variant: 'secondary', size: 'small' })}>{t('open')}</Link>
        )}
      </div>
    </li>
  );
}
