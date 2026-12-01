import { getTranslations } from 'next-intl/server';
import { env } from '@/env';
import { Link } from '@/i18n/navigation';
import { relatedSolutions } from '@/modules/hdk/api/suggest';
import { isListedType } from '@/modules/hdk/api/constants';
import type { StaffContext } from '@/modules/hdu/api';
import { Card, CardContent } from '@/ui/components/card';
import { ArticleFlagForm, type ArticleFlagLabels } from './ArticleFlagForm';
import { InsertSolutionLink } from './InsertSolutionLink';

// "Связанные решения" на странице обращения сотрудника (FR-AG-05; план M5, задача 10): поиск по сигнатуре и теме
// обращения. Ссылку в ответ можно вставить только на статью, которую клиент откроет: публичную или для клиентов.
// Внутреннюю клиент не откроет, её сотрудник пересказывает сам. Веха K4, задача 12 (KB-23): статьи всех аудиторий и
// видов с подписью вида; фрагмент для AI страницы у клиента не имеет, ссылки на него нет; у каждой статьи пометка
// "статью нужно исправить" с комментарием (ArticleFlagForm).

export async function RelatedSolutions({ staff, ticketId, locale, canWrite }: { staff: StaffContext; ticketId: string; locale: string; canWrite: boolean }) {
  const items = await relatedSolutions(staff, { ticketId });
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
    <Card data-testid="related-solutions">
      <CardContent className="flex flex-col gap-2 pt-6 text-sm">
        <h2 className="text-xs font-medium text-secondary-foreground">{t('title')}</h2>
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
                canWrite && <InsertSolutionLink text={`${env.HUB_URL}/${lang}/help/a/${item.number}-${item.slug}`} label={t('insert')} />
              )}
              {canWrite && <ArticleFlagForm number={item.number} ticketId={ticketId} labels={flagLabels} />}
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}
