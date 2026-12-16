import { getTranslations } from 'next-intl/server';
import { getDates } from '@/i18n/dates';
import { AI_FLAG_REASONS } from '@/modules/hda/api/constants';
import { aiAnswerFlag } from '@/modules/hda/api/review';
import { requireStaffActor } from '@/modules/hdu/api';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { Label } from '@/ui/components/label';
import { Select } from '@/ui/components/select';
import { Textarea } from '@/ui/components/textarea';
import { flagAiAnswerAction } from './ai-actions';
import { DisclosureSummary } from '@/ui/components/DisclosureSummary';

// "Отметить ответ как неверный" у сообщения помощника (план M5b, задача 8; FR-AI-16, экран 8.12). Раскрывающаяся форма
// без скриптов: причина из закрытого списка и необязательный комментарий. Отметку видят только сотрудники. Отметка
// одна (HDA1, часть Д, находка У5): отмеченный ответ показывает причину и дату вместо формы, причина без значения по
// умолчанию.

export async function FlagAiAnswer({ number, messageId }: { number: number; messageId: string }) {
  const t = await getTranslations('agent.ticket.flag');
  const flag = await aiAnswerFlag(await requireStaffActor(), { messageId }).catch(() => null);
  if (flag) {
    const d = await getDates();
    return (
      <p className="text-sm text-secondary-foreground" data-flagged-ai>
        {t(flag.byMe ? 'flaggedByMe' : 'flagged', { reason: t(`reasons.${flag.reason}`), date: d.dateTime(flag.flaggedOn) })}
      </p>
    );
  }
  const id = `flag-${messageId}`;
  return (
    <details className="text-sm" data-flag-ai>
      <DisclosureSummary className="text-link">{t('open')}</DisclosureSummary>
      <form action={flagAiAnswerAction} className="mt-2 flex flex-col gap-2">
        <input type="hidden" name="number" value={number} />
        <input type="hidden" name="messageId" value={messageId} />
        <Label htmlFor={`${id}-reason`}>{t('reason')}</Label>
        <Select id={`${id}-reason`} name="reason" required defaultValue="">
          <option value="" disabled>
            {t('chooseReason')}
          </option>
          {AI_FLAG_REASONS.map((reason) => (
            <option key={reason} value={reason}>
              {t(`reasons.${reason}`)}
            </option>
          ))}
        </Select>
        <Label htmlFor={`${id}-comment`}>{t('comment')}</Label>
        <Textarea id={`${id}-comment`} name="comment" maxLength={500} rows={2} aria-describedby={`${id}-hint`} />
        <p id={`${id}-hint`} className="text-xs text-secondary-foreground">
          {t('commentHint')}
        </p>
        <SubmitButton variant="secondary" size="small" className="self-start">
          {t('submit')}
        </SubmitButton>
      </form>
    </details>
  );
}
