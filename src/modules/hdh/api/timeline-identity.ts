import 'server-only';
import { sql } from 'drizzle-orm';
import * as z from 'zod';
import { withActor } from '@/db/with-actor';
import { FRESH_SIGN_IN_SEC, isFresh, type StaffContext, writeAudit } from '@/modules/hdc/api';
import { timelineSources, timelineTicket } from '@/modules/hdt/api/timeline';
import { memberSinceTx } from '@/modules/hdu/api/members';
import { HdhError } from '../error';
import { parse, requireCare } from './guards';

const input = z.strictObject({
  callId: z.uuid(),
  orgId: z.uuid(),
  person: z.uuid(),
  revision: z.iso.datetime({ precision: 6 }),
  basis: z.enum(['ticket', 'conversation']),
});

// Версия включает микросекунды. Повтор старой формы не сможет затереть решение коллеги.
export const callRevision = sql`to_char(p.modified_on at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;

/** Только для истории. Не меняет привязку номера к учётной записи и разбор звонка. */
export async function confirmCallPerson(ctx: StaffContext, raw: unknown) {
  const actor = requireCare(ctx);
  const { orgId, person, callId, revision, basis } = parse(input, raw);
  if (!isFresh(ctx, new Date(), FRESH_SIGN_IN_SEC)) throw new HdhError('stale_session');
  if (!(await timelineSources(ctx, orgId))?.verify) throw new HdhError('forbidden');
  await withActor(actor, async (tx) => {
    if (!(await memberSinceTx(tx, orgId, person))) throw new HdhError('not_found');
    const { rows } = await tx.execute<{ previous: string | null; revision: string; checked: boolean }>(sql`
      select p.user_id previous, ${callRevision} revision, p.identity_checked_on is not null checked
        from hdh_calls p
       where p.call_id = ${callId}::uuid and p.status in ('ended','missed') and p.client_number is not null
         and p.outcome is distinct from 'not_client'
         and (p.org_id = ${orgId}::uuid or (p.org_id is null and p.user_id is null and p.ticket_id is not null))
         and (p.ticket_id in (${timelineTicket(orgId)}) or (p.ticket_id is null and ${basis} = 'conversation'))
       for update of p
    `);
    const call = rows[0];
    if (!call) throw new HdhError('not_found');
    if (call.revision !== revision || (call.checked && call.previous === person)) throw new HdhError('already_bound');
    await tx.execute(sql`
      update hdh_calls set user_id = ${person}::uuid, org_id = ${orgId}::uuid, identity_checked_on = clock_timestamp()
       where call_id = ${callId}::uuid
    `);
    await writeAudit(tx, {
      action: 'org.contact_changed',
      objectType: 'organization',
      objectId: orgId,
      orgId,
      diff: { kind: 'callPerson', callId, previous: call.previous, person, basis },
    });
  });
}
