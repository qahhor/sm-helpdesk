import { randomUUID } from 'node:crypto';
import { getTranslations } from 'next-intl/server';
import { getDates } from '@/i18n/dates';
import type { ArticlePlan } from '@/modules/hdk/api/article-plan';
import type { StaffMember } from '@/modules/hdu/api';
import { Alert } from '@/ui/components/alert';
import { Card, CardContent } from '@/ui/components/card';
import { FocusNotice } from '@/ui/components/FocusNotice';
import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';
import { Select } from '@/ui/components/select';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { SectionTitle } from '@/ui/components/typography';
import { scheduleArchiveAction, setOwnerAction, verifyArticleAction } from './plan-actions';

const DONE = new Set(['owner', 'verify', 'verifySame', 'archive', 'archiveClear']);
const ERRORS = new Set(['forbidden', 'invalid_input', 'not_found', 'conflict']);

/** Владелец, проверка актуальности и архив по дате (план HDK3, Ж1): у публикующего в пространстве статьи. */
export async function PlanPanel({ number, plan, people, result }: { number: number; plan: ArticlePlan; people: readonly StaffMember[]; result?: string }) {
  const p = await getTranslations('agent.solutions.plan');
  const dates = await getDates();
  const ref = <input type="hidden" name="number" value={number} />;
  return (
    <Card id="kb-plan" tabIndex={-1} className="scroll-mt-header" data-testid="solution-plan">
      <CardContent className="flex flex-col gap-4 pt-6">
        <SectionTitle>{p('title')}</SectionTitle>
        {result && (DONE.has(result) || ERRORS.has(result)) && (
          <FocusNotice key={randomUUID()} className="scroll-mt-header" dropParams={['plan']}>
            <Alert tone={DONE.has(result) ? 'success' : 'danger'}>{p(`${DONE.has(result) ? 'done' : 'errors'}.${result}` as 'done.owner')}</Alert>
          </FocusNotice>
        )}
        <form action={setOwnerAction} className="flex flex-wrap items-end gap-2">
          {ref}
          <div className="flex min-w-0 flex-1 basis-64 flex-col gap-1">
            <Label htmlFor="plan-owner">{p('owner')}</Label>
            <Select id="plan-owner" name="ownerId" required defaultValue={plan.ownerId ?? ''}>
              <option value="" disabled>{p('noOwner')}</option>
              {people.map((person) => <option key={person.userId} value={person.userId}>{person.name}</option>)}
            </Select>
          </div>
          <SubmitButton variant="secondary">{p('ownerSave')}</SubmitButton>
        </form>
        <form action={verifyArticleAction} className="flex flex-wrap items-center gap-3 border-t border-border pt-4">
          {ref}
          <p className="min-w-0 flex-1 basis-64 text-sm text-secondary-foreground">{p('verifyHint')}</p>
          {plan.needsReview ? <StatusLabel tone="orange">{p('needsReview')}</StatusLabel> : <SubmitButton variant="secondary">{p('verify')}</SubmitButton>}
        </form>
        <form action={scheduleArchiveAction} className="flex flex-col gap-3 border-t border-border pt-4" aria-labelledby="plan-archive">
          {ref}
          <SectionTitle as="h3" size="sub" id="plan-archive">{p('archive')}</SectionTitle>
          {plan.archiveAt ? (
            <>
              <p className="text-sm">{plan.replacedBy ? p('archiveSetReplaced', { date: dates.date(plan.archiveAt), number: plan.replacedBy }) : p('archiveSet', { date: dates.date(plan.archiveAt) })}</p>
              <SubmitButton variant="secondary" name="clear" value="1" className="self-start">{p('archiveClear')}</SubmitButton>
            </>
          ) : (
            <>
              <div className="flex flex-wrap gap-3">
                <div className="flex flex-col gap-1">
                  <Label htmlFor="plan-archive-on">{p('archiveOn')}</Label>
                  <Input id="plan-archive-on" name="archiveOn" type="date" required />
                </div>
                <div className="flex flex-col gap-1">
                  <Label htmlFor="plan-replaced">{p('replacedBy')}</Label>
                  <Input id="plan-replaced" name="replacedBy" inputMode="numeric" pattern="#?[1-9][0-9]{0,11}" autoComplete="off" placeholder="1003" aria-describedby="plan-replaced-hint" />
                </div>
              </div>
              <p id="plan-replaced-hint" className="text-sm text-secondary-foreground">{p('replacedHint')}</p>
              <SubmitButton variant="secondary" className="self-start">{p('archiveSave')}</SubmitButton>
            </>
          )}
        </form>
      </CardContent>
    </Card>
  );
}
