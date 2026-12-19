import { getTranslations } from 'next-intl/server';
import type { StaffContext } from '@/modules/hdc/api';
import { qualityQueue, reviewStatuses, reviewTeams } from '@/modules/hdt/api/contact-quality-queue';
import { goals, outcomes, isHdtError } from '@/modules/hdt/api/contacts';
import { Alert } from '@/ui/components/alert';
import { Card } from '@/ui/components/card';
import { Label } from '@/ui/components/label';
import { Input } from '@/ui/components/input';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { TextLink } from '@/ui/components/TextLink';
import { Choice, root, type View } from './view';

export async function QualityQueue({ ctx, v, q }: { ctx: StaffContext; v: View; q: (key: string) => string | undefined }) {
  const { board, d, t, extra, org, owner, orgs, options } = v;
  const [labels, stats] = await Promise.all([getTranslations('agent.ccQuality'), getTranslations('agent.ccStats')]);
  const date = (days: number) => new Date(+d.now + 5 * 3600000 - days * 86400000).toISOString().slice(0, 10);
  const offset = Number(q('page') ?? 0);
  const fields = ['orgId', 'team', 'channel', 'goal', 'agentId', 'outcome', 'sample', 'reviewStatus'];
  const params = new URLSearchParams({ view: 'review', from: q('from') ?? date(29), to: q('to') ?? date(0) });
  for (const key of [...fields, 'size', 'revision']) {
    const value = q(key);
    if (value) params.set(key, value);
  }
  const link = (n: number) => root + '?' + params.toString() + '&page=' + n;
  const queue = await qualityQueue(ctx, {
    from: params.get('from'),
    to: params.get('to'),
    offset,
    ...Object.fromEntries(fields.map((k) => [k, q(k)])),
    size: q('size') ? Number(q('size')) : undefined,
    revision: q('revision') ? Number(q('revision')) : undefined,
  }).catch((error) => {
    if (isHdtError(error)) return null;
    throw error;
  });
  const status = (k: string) => (k === 'pending' ? labels(k) : extra(k));
  const categories = ['risk', 'random'] as const;
  return (
    <>
      <Card className="grid gap-3 p-4">
        <h2 className="font-semibold">{labels('period')}</h2>
        <form className="grid min-w-0 items-end gap-2 tablet:grid-cols-2 desktop:grid-cols-4">
          <input type="hidden" name="view" value="review" />
          {(['from', 'to'] as const).map((k) => (
            <Label key={k} className="grid min-w-0 gap-1">
              {stats(k)}
              <Input name={k} type="date" defaultValue={params.get(k) ?? ''} required />
            </Label>
          ))}
          <Choice
            name="channel"
            label={extra('channel')}
            choices={options(['chat', 'phone'])}
            value={q('channel')}
            empty={t('all')}
          />
          <Choice name="orgId" label={t('org')} choices={orgs} value={q('orgId')} empty={t('all')} />
          {board.team && (
            <>
              <Choice
                name="team"
                label={labels('team')}
                choices={reviewTeams.map((k) => [k, labels(k)])}
                value={q('team')}
                empty={t('all')}
              />
              <Choice
                name="agentId"
                label={extra('staff')}
                choices={board.names.map((m) => [m.userId, m.name])}
                value={q('agentId')}
                empty={t('all')}
              />
            </>
          )}
          <Choice name="goal" label={t('library')} choices={options(goals)} value={q('goal')} empty={t('all')} />
          <Label className="grid min-w-0 gap-1">
            {t('version')}
            <Input name="revision" type="number" min={0} defaultValue={q('revision')} />
          </Label>
          <Choice name="outcome" label={t('outcome')} choices={options(outcomes)} value={q('outcome')} empty={t('all')} />
          <Choice
            name="reviewStatus"
            label={t('status')}
            choices={reviewStatuses.map((k) => [k, status(k)])}
            value={q('reviewStatus')}
            empty={t('all')}
          />
          <Choice
            name="sample"
            label={labels('sample')}
            choices={categories.map((k) => [k, labels(k)])}
            value={q('sample')}
            empty={t('all')}
          />
          {board.manager && (
            <Label className="grid min-w-0 gap-1">
              {labels('size')}
              <Input name="size" min={1} max={500} type="number" defaultValue={q('size')} />
            </Label>
          )}
          <SubmitButton>{t('filter')}</SubmitButton>
          <TextLink href={root + '?view=review'}>{t('reset')}</TextLink>
        </form>
      </Card>
      {queue ? (
        <>
          <div className="grid gap-3 tablet:grid-cols-2">
            {categories.map((key) => {
              const { total, reviewed, insufficient } = queue[key];
              return (
                <Card key={key} className="grid gap-1 p-4">
                  <strong>
                    {labels(key)} · {labels('coverage')} {reviewed}/{total}{' '}
                    {total > 0 && '(' + Math.round((reviewed * 100) / total) + '%)'}
                  </strong>
                  <p>
                    {extra('insufficient')} {insufficient}
                  </p>
                </Card>
              );
            })}
          </div>
          {!queue.rows.length && <p>{t('empty')}</p>}
          {queue.rows.map((r) => (
            <Card key={r.id + r.agentId} className="grid min-w-0 gap-2 p-4">
              <TextLink href={root + '?id=' + r.id + '&agentId=' + r.agentId + '#quality'}>
                {owner(r.agentId)} · {t(r.channel)} · {org(r.orgId)} · {r.ended && d.dateTime(r.ended)}
              </TextLink>
              <p>
                {t(r.goal)} · {t('version')} {r.revision} · {r.outcome && t(r.outcome)} · {status(r.status)}
              </p>
              <p>{r.reasons.length ? r.reasons.map((k) => labels(k)).join(' · ') : labels('random')}</p>
            </Card>
          ))}
          {offset > 0 && <TextLink href={link(offset - 50)}>{t('previous')}</TextLink>}
          {queue.more && <TextLink href={link(offset + 50)}>{t('next')}</TextLink>}
        </>
      ) : (
        <Alert tone="danger">{t('invalid')}</Alert>
      )}
    </>
  );
}
