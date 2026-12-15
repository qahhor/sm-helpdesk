import { getTranslations } from 'next-intl/server';
import { getDates } from '@/i18n/dates';
import { OUTAGE_POSTMORTEM_MAX, OUTAGE_SEVERITIES } from '@/modules/hdp/api';
import type { Outage } from '@/modules/hdp/api/outages';
import { Card, CardContent } from '@/ui/components/card';
import { EmptyState } from '@/ui/components/EmptyState';
import { InfoList } from '@/ui/components/InfoList';
import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';
import { SectionCard } from '@/ui/components/SectionCard';
import { Select } from '@/ui/components/select';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { Textarea } from '@/ui/components/textarea';
import { announceOutageAction, saveOutageAction } from '../actions';
import { KeptForm, type KeptLabels } from '../KeptForm';
import { toSupportInput } from '../../../../datetime-input';

// Вкладка "Сбой сервиса" карточки проблемы (план SQ1, шаг SQ1-3, решение 0423): вид, важность, серверы, моменты и
// разбор после сбоя ведут agent_l2, care и admin; объявление о сбое выпускают care и admin. Время полей: Ташкент
// (время поддержки), как на странице объявлений. Клиент этих полей не видит.

/** Значение поля datetime-local во времени Ташкента. */

export async function OutageTab({
  number,
  outage,
  servers,
  canWrite,
  canAnnounce,
  locale,
  kept,
}: {
  number: number;
  outage: Outage;
  servers: { serverId: string; name: string }[];
  canWrite: boolean;
  canAnnounce: boolean;
  locale: string;
  kept: KeptLabels;
}) {
  const s = await getTranslations('agent.problems.outage');
  const d = await getDates();
  const serverName = new Map(servers.map((server) => [server.serverId, server.name]));
  const hidden = <input type="hidden" name="number" value={number} />;
  const when = (value: Date | null) => (value ? d.dateTime(value) : s('none'));
  const isOutage = outage.kind === 'outage';
  // Заполненные поля сбоя: смена вида на "ошибку" сотрёт их, поэтому нужна отметка (план HDP1, В, Б5).
  const filled = isOutage && (outage.severity !== null || outage.serverIds.length > 0 || outage.startedOn !== null || outage.detectedOn !== null || outage.restoredOn !== null || outage.postmortem !== null);
  const now = new Date();
  const affected = outage.serverIds.length > 0 ? outage.serverIds.map((id) => serverName.get(id) ?? id).join(', ') : s('allServers');

  return (
    <div className="flex flex-col gap-4" data-testid="problem-outage">
      <Card>
        <CardContent className="flex flex-col gap-3 pt-6">
          <p className="text-sm text-secondary-foreground">{s('hint')}</p>
          {canWrite ? (
            <KeptForm action={saveOutageAction} labels={kept} className="flex flex-col gap-2" testId="outage-form">
              {hidden}
              <Label htmlFor="outage-kind">{s('kind')}</Label>
              <Select id="outage-kind" name="kind" defaultValue={outage.kind}>
                <option value="bug">{s('kinds.bug')}</option>
                <option value="outage">{s('kinds.outage')}</option>
              </Select>
              <Label htmlFor="outage-severity">{s('severity')}</Label>
              <Select id="outage-severity" name="severity" defaultValue={outage.severity ?? ''}>
                <option value="">{s('severityNone')}</option>
                {OUTAGE_SEVERITIES.map((value) => (
                  <option key={value} value={value}>
                    {s(`severities.${value}`)}
                  </option>
                ))}
              </Select>
              <fieldset className="flex flex-col gap-1" aria-describedby="outage-servers-hint">
                <legend className="text-sm font-medium">{s('servers')}</legend>
                <p id="outage-servers-hint" className="text-xs text-muted-foreground">
                  {s('serversHint')}
                </p>
                {servers.map((server) => (
                  <label key={server.serverId} className="flex items-center gap-2 text-sm">
                    <input type="checkbox" name="serverIds" value={server.serverId} defaultChecked={outage.serverIds.includes(server.serverId)} className="size-5 accent-primary" />
                    {server.name}
                  </label>
                ))}
              </fieldset>
              <Label htmlFor="outage-started">{s('startedOn')}</Label>
              <Input id="outage-started" name="startedOn" type="datetime-local" defaultValue={toSupportInput(outage.startedOn)} />
              <Label htmlFor="outage-detected">{s('detectedOn')}</Label>
              <Input id="outage-detected" name="detectedOn" type="datetime-local" defaultValue={toSupportInput(outage.detectedOn)} />
              <Label htmlFor="outage-restored">{s('restoredOn')}</Label>
              <Input id="outage-restored" name="restoredOn" type="datetime-local" defaultValue={toSupportInput(outage.restoredOn)} aria-describedby="outage-restored-hint" />
              <p id="outage-restored-hint" className="text-xs text-muted-foreground">
                {s('restoredHint')}
              </p>
              <Label htmlFor="outage-postmortem">{s('postmortem')}</Label>
              <Textarea id="outage-postmortem" name="postmortem" rows={6} maxLength={OUTAGE_POSTMORTEM_MAX} defaultValue={outage.postmortem ?? ''} aria-describedby="outage-postmortem-hint" />
              <p id="outage-postmortem-hint" className="text-xs text-muted-foreground">
                {s('postmortemHint')}
              </p>
              {filled && (
                <label className="flex items-start gap-2 text-sm">
                  <input type="checkbox" name="clearFields" className="mt-0.5 size-5 accent-primary" aria-describedby="outage-clear-hint" />
                  <span>
                    {s('clearFields')}
                    <span id="outage-clear-hint" className="block text-xs text-muted-foreground">
                      {s('clearFieldsHint')}
                    </span>
                  </span>
                </label>
              )}
              <SubmitButton className="self-start">{s('save')}</SubmitButton>
            </KeptForm>
          ) : (
            <InfoList
              items={[
                { label: s('kind'), value: s(`kinds.${outage.kind}`) },
                { label: s('severity'), value: isOutage ? (outage.severity ? s(`severities.${outage.severity}`) : s('severityNone')) : null },
                { label: s('servers'), value: isOutage ? affected : null },
                { label: s('startedOn'), value: isOutage ? when(outage.startedOn) : null },
                { label: s('detectedOn'), value: isOutage ? when(outage.detectedOn) : null },
                { label: s('restoredOn'), value: isOutage ? when(outage.restoredOn) : null },
                { label: s('postmortem'), value: isOutage && outage.postmortem ? <span className="whitespace-pre-wrap">{outage.postmortem}</span> : null },
              ]}
            />
          )}
        </CardContent>
      </Card>

      {isOutage && (
        <SectionCard title={s('announcements.title')}>
          <div className="flex flex-col gap-3 text-sm" data-testid="outage-announcements">
            {outage.announcements.length === 0 ? (
              <EmptyState size="compact" text={s('announcements.none')} />
            ) : (
              <ul className="flex flex-col gap-1">
                {outage.announcements.map((a) => (
                  <li key={a.announcementId} className="flex flex-wrap items-center gap-2">
                    <StatusLabel tone={a.active ? 'green' : 'gray'}>{s(a.active ? 'announcements.active' : 'announcements.inactive')}</StatusLabel>
                    <span>{a.title ?? ''}</span>
                    <span className="text-muted-foreground">
                      {a.serverId ? (serverName.get(a.serverId) ?? '') : s('allServers')}, {d.dateTime(a.startsOn)} - {d.dateTime(a.endsOn)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            <a href={`/${locale}/agent/announcements`} className="self-start font-medium text-link underline-offset-2 hover:underline">
              {s('announcements.manage')}
            </a>
            {canAnnounce && !outage.restoredOn && (
              <KeptForm action={announceOutageAction} labels={kept} className="flex flex-col gap-2 border-t border-border pt-3" testId="outage-announce">
                {hidden}
                <input type="hidden" name="locale" value={locale} />
                <Label htmlFor="outage-ann-server">{s('announcements.audience')}</Label>
                <Select id="outage-ann-server" name="serverId" defaultValue={outage.serverIds.length === 1 ? outage.serverIds[0] : ''}>
                  <option value="">{s('allServers')}</option>
                  {(outage.serverIds.length > 0 ? outage.serverIds : servers.map((server) => server.serverId)).map((id) => (
                    <option key={id} value={id}>
                      {serverName.get(id) ?? id}
                    </option>
                  ))}
                </Select>
                <Label htmlFor="outage-ann-title">{s('announcements.titleField')}</Label>
                <Input id="outage-ann-title" name="title" required maxLength={200} defaultValue={s('announcements.defaultTitle')} />
                <Label htmlFor="outage-ann-body">{s('announcements.body')}</Label>
                <Textarea id="outage-ann-body" name="body" rows={3} maxLength={3000} defaultValue={s('announcements.defaultBody')} />
                <Label htmlFor="outage-ann-ends">{s('announcements.endsOn')}</Label>
                <Input id="outage-ann-ends" name="endsOn" type="datetime-local" required defaultValue={toSupportInput(new Date(now.getTime() + 86_400_000))} />
                <input type="hidden" name="startsOn" value={toSupportInput(now)} />
                <SubmitButton variant="secondary" className="self-start">
                  {s('announcements.create')}
                </SubmitButton>
              </KeptForm>
            )}
          </div>
        </SectionCard>
      )}
    </div>
  );
}
