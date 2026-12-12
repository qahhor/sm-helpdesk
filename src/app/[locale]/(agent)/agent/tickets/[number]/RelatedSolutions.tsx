import { getTranslations } from 'next-intl/server';
import { env } from '@/env';
import { Link } from '@/i18n/navigation';
import { relatedSolutionsFor } from '@/modules/hdk/api/suggest';
import { isListedType } from '@/modules/hdk/api/constants';
import type { TicketFacts } from '@/modules/hdt/api/ticket-facts';
import type { StaffContext } from '@/modules/hdu/api';
import { ArticleFlagForm, type ArticleFlagLabels } from './ArticleFlagForm';
import { InsertSolutionLink } from './InsertSolutionLink';
import { ReplyFromSolution } from './ReplyFromSolution';
import { solutionInsertText } from './insert-text';
import { SideBlock } from './SideBlock';

// "Связанные решения" на странице обращения сотрудника (FR-AG-05; план M5, задача 10): поиск по сигнатуре и теме
// обращения. Ссылку в ответ можно вставить только на статью, которую клиент откроет: публичную или для клиентов.
// Внутреннюю клиент не откроет, её сотрудник пересказывает сам. Веха K4, задача 12 (KB-23): статьи всех аудиторий и
// видов с подписью вида; фрагмент для AI страницы у клиента не имеет, ссылки на него нет; у каждой статьи пометка
// "статью нужно исправить" с комментарием (ArticleFlagForm). Вставка в ответ: заголовок опубликованной версии и ссылка
// отдельной строкой, без шагов (аудит удобства 06.12.2026, Р-14; UX8, решение 2). Рядом "Ответ из решения": черновик со
// шагами решения дословно, без модели (CMP1-1, часть А; решение 0350).

// Сведения обращения приходят со страницы: блок не перечитывает обращение (аудит удобства 06.12.2026, П3; решение 0319).
export async function RelatedSolutions({ staff, facts, canWrite }: { staff: StaffContext; facts: TicketFacts; canWrite: boolean }) {
  const { ticketId, locale, number } = facts;
  const items = await relatedSolutionsFor(staff, facts);
  if (items.length === 0) return null;
  const t = await getTranslations('agent.ticket.related');
  const types = await getTranslations('agent.kb.types');
  const f = await getTranslations('agent.ticket.articleFlag');
  const lang = ['ru', 'uz', 'en'].includes(locale) ? locale : 'ru';
  const flagLabels: ArticleFlagLabels = {
    open: f('open'),
    label: f('label'),
    hint: f('hint'),
    submit: f('submit'),
    done: f('done'),
    doneNoMark: f('doneNoMark'),
    errors: { forbidden: f('errors.forbidden'), not_found: f('errors.not_found'), invalid_input: f('errors.invalid_input'), other: f('errors.other') },
  };
  return (
    <SideBlock title={t('title')} data-testid="related-solutions">
      <ul className="flex flex-col gap-3">
        {items.map((item) => (
          <li key={item.number} className="flex flex-col items-start gap-1" data-related={item.number} data-type={item.type}>
            {item.exact && <span className="text-xs font-semibold text-secondary-foreground">{t('exact')}</span>}
            <Link href={`/agent/solutions/${item.number}`} className="font-semibold text-link underline">
              {item.title}
            </Link>
            <span className="text-xs text-secondary-foreground">{types(item.type)}</span>
            {item.audience === 'internal' ? (
              <span className="text-secondary-foreground">{t('internal')}</span>
            ) : !isListedType(item.type) ? (
              <span className="text-secondary-foreground">{t('aiFragment')}</span>
            ) : (
              canWrite && (
                <div className="flex flex-wrap items-start gap-2">
                  <InsertSolutionLink text={solutionInsertText(item.title, `${env.HUB_URL}/${lang}/help/a/${item.number}-${item.slug}`)} label={t('insert')} />
                  <ReplyFromSolution number={number} article={item.number} label={t('fromSolution')} />
                </div>
              )
            )}
            {canWrite && <ArticleFlagForm number={item.number} ticketId={ticketId} labels={flagLabels} />}
          </li>
        ))}
      </ul>
    </SideBlock>
  );
}
