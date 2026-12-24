import { randomUUID } from 'node:crypto';
import { getTranslations } from 'next-intl/server';
import { getDates } from '@/i18n/dates';
import { CLIENT_FLAGS } from '@/modules/hdt/api/client-care';
import { Label } from '@/ui/components/label';
import { Select } from '@/ui/components/select';
import { Textarea } from '@/ui/components/textarea';

export const root = '/agent/client-care';
export async function careText() {
  const [t, agent, d] = await Promise.all([getTranslations('agent.clientCare'), getTranslations('agent'), getDates()]);
  const signal = (kind: string) => (CLIENT_FLAGS.some((f) => f === kind) ? agent(`metrics.clients.flag.${kind}`) : t(kind));
  const errors = Object.fromEntries(['changed', 'invalid', 'denied', 'stale'].map((key) => [key, t(key)]));
  return { t, agent, d, signal, errors };
}

export function Fields({ item }: { item?: { caseId: string; version: number } }) {
  return (
    <>
      <input type="hidden" name="commandId" value={randomUUID()} />
      {item && (
        <>
          <input type="hidden" name="caseId" value={item.caseId} />
          <input type="hidden" name="version" value={item.version} />
        </>
      )}
    </>
  );
}

export function Choice({
  name,
  label,
  choices,
  value,
  empty,
}: {
  name: string;
  label: string;
  choices: readonly (readonly [string, string])[];
  value?: string;
  empty?: string;
}) {
  return (
    <Label className="grid w-full min-w-0 gap-1">
      {label}
      <Select name={name} defaultValue={value} required={!empty}>
        {empty && <option value="">{empty}</option>}
        {choices.map(([id, text]) => (
          <option key={id} value={id}>
            {text}
          </option>
        ))}
      </Select>
    </Label>
  );
}

export function Note({ label, placeholder }: { label: string; placeholder?: string }) {
  return (
    <Label className="grid w-full gap-1">
      {label}
      <Textarea className="min-h-20 max-h-48" name="note" placeholder={placeholder} required rows={2} maxLength={500} />
    </Label>
  );
}
