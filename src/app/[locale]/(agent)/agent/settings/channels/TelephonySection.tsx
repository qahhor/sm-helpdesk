import { getLocale, getTranslations } from 'next-intl/server';
import { getEnv } from '@/env';
import { pbxOverview } from '@/modules/hdh/api/calls';
import { listStaff, type StaffContext } from '@/modules/hdu/api';
import { Alert } from '@/ui/components/alert';

import { Card, CardContent } from '@/ui/components/card';
import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';
import { SaveBar } from '@/ui/components/SaveBar';
import { saveBarLabels } from '@/ui/components/save-bar-labels';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { savePbxSettingsAction, setExtensionAction } from './actions';
import { ConnectPbx } from './ConnectPbx';

// Телефония на экране "Настройки > Каналы" (веха C6; ТЗ 19.14; план C6, решения 3, 4, 8; решение 0271): подключение
// АТС, адреса событий АТС, звонок из обращения и внутренние номера сотрудников. Только администратор. Вкладка
// "Телефония" (решение 0305): настройки АТС одной формой с полосой "Сохранить", внутренние номера отдельной карточкой,
// каждый номер сохраняется в своей строке. Запись и расшифровка на своей вкладке (RecordingSection).

const LINE_ROLES = new Set(['agent_l1', 'agent_l2', 'care', 'admin']);

export async function TelephonySection({ staff, done, error }: { staff: StaffContext; done: string | null; error: string | null }) {
  const c = await getTranslations('agent.settings.channels.telephony');
  const ce = await getTranslations('agent.settings.channels');
  const locale = await getLocale();
  const overview = await pbxOverview(staff);
  const extensionOf = new Map(overview.extensions.map((e) => [e.userId, e.extension]));
  // Действующие сотрудники линий и те, у кого номер остался после отключения: его можно снять.
  const people = (await listStaff(staff)).filter((p) => (p.state === 'active' && LINE_ROLES.has(p.role)) || extensionOf.has(p.userId));
  const head = (
    <>
      <h2 id="telephony" className="text-base font-semibold">
        {c('title')}
      </h2>
      <p className="text-secondary-foreground">{c('text')}</p>
      {done && <Alert tone="success">{done}</Alert>}
      {error && <Alert tone="danger">{error}</Alert>}
      {!overview.apiKey && <p className="text-sm text-muted-foreground">{c('noKey')}</p>}
    </>
  );
  return (
    <div className="flex flex-col gap-4" data-telephony-section="">
      {!overview.account ? (
        <Card>
          <CardContent className="flex flex-col gap-4 pt-6">
            {head}
            <ConnectPbx
              hubUrl={getEnv().HUB_URL}
              labels={{
                name: c('connect.name'),
                defaultName: c('connect.defaultName'),
                domain: c('connect.domain'),
                domainHint: c('connect.domainHint'),
                allowedIps: c('allowedIps'),
                allowedIpsHint: c('allowedIpsHint'),
                originate: c('originate'),
                submit: c('connect.submit'),
                created: c('connect.created'),
                address: ce('test.address'),
                copy: ce('test.copy'),
                copied: ce('test.copied'),
                continue: c('connect.continue'),
                continueHref: `/${locale}/agent/settings/channels?tab=telephony#telephony`,
                errors: { invalid_input: c('connect.invalid'), forbidden: ce('errors.forbidden'), stale_session: ce('errors.stale_session') },
              }}
            />
          </CardContent>
        </Card>
      ) : (
        <form action={savePbxSettingsAction} className="flex flex-col gap-4" data-pbx-settings="">
          <Card>
            <CardContent className="flex flex-col gap-4 pt-6">
              {head}
              <p className="text-sm" data-pbx-account="">
                {c('connected', { name: overview.account.name, domain: overview.account.domain })}
              </p>
              {overview.account.allowedIps.length === 0 && !overview.apiKey && <Alert tone="danger">{c('noCheck')}</Alert>}
              <div className="flex flex-col gap-1">
                <Label htmlFor="pbx-ips-edit">{c('allowedIps')}</Label>
                <Input id="pbx-ips-edit" name="allowedIps" maxLength={2000} defaultValue={overview.account.allowedIps.join(', ')} aria-describedby="pbx-ips-edit-hint" />
                <p id="pbx-ips-edit-hint" className="text-xs text-muted-foreground">
                  {c('allowedIpsHint')}
                </p>
              </div>
              <label className="inline-flex min-h-control items-center gap-3 text-sm">
                <input type="checkbox" name="originate" defaultChecked={overview.account.originate} aria-describedby="pbx-originate-hint" className="size-5 accent-primary" />
                {c('originate')}
              </label>
              <p id="pbx-originate-hint" className="text-xs text-muted-foreground">
                {overview.canOriginate ? c('originateHint') : c('originateUnavailable')}
              </p>
            </CardContent>
          </Card>
          <SaveBar labels={await saveBarLabels()}>
            <SubmitButton>{c('save')}</SubmitButton>
          </SaveBar>
        </form>
      )}
      <Card>
        <CardContent className="pt-6">
          <section className="flex flex-col gap-2" aria-labelledby="pbx-extensions">
            <h3 id="pbx-extensions" className="font-semibold">
              {c('extensions.title')}
            </h3>
            <p className="text-sm text-muted-foreground">{c('extensions.hint')}</p>
            <ul className="flex flex-col divide-y divide-border" data-pbx-extensions="">
              {people.map((p) => (
                <li key={p.userId} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <span className="min-w-0">{p.name}</span>
                  <form action={setExtensionAction} className="flex items-center gap-2">
                    <input type="hidden" name="userId" value={p.userId} />
                    <label htmlFor={`ext-${p.userId}`} className="sr-only">
                      {c('extensions.label', { name: p.name })}
                    </label>
                    <Input id={`ext-${p.userId}`} name="extension" inputMode="numeric" maxLength={6} className="w-24" defaultValue={extensionOf.get(p.userId) ?? ''} />
                    <SubmitButton variant="secondary" size="small">
                      {c('extensions.save')}
                    </SubmitButton>
                  </form>
                </li>
              ))}
            </ul>
          </section>
        </CardContent>
      </Card>
    </div>
  );
}
