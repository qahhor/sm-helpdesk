import { Merge } from 'lucide-react';
import { getTranslations } from 'next-intl/server';
import { Link } from '@/i18n/navigation';
import type { KnownTag } from '@/modules/hdr/api';
import type { TagReference } from '@/modules/hdw/api/tags';
import { Alert } from '@/ui/components/alert';
import { buttonVariants } from '@/ui/components/button-variants';
import { Label } from '@/ui/components/label';
import { Select } from '@/ui/components/select';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { SectionTitle } from '@/ui/components/typography';
import { mergeTagAction } from './actions';
import { type Filters, queryFor, TAGS_PATH } from './directory';

// Слияние тега (план HDR2, 1.5, решение 0668): второй шаг после кнопки "Объединить" в строке. Говорит, сколько обращений
// затронет, и называет правила и макросы, которые держат тег: пока они есть, объединять нечего.

const PATH = { rule: '/agent/settings/rules/', macro: '/agent/settings/macros/' } as const;

export async function MergePanel({ tag, count, others, used, filters }: { tag: KnownTag; count: number; others: KnownTag[]; used: TagReference[]; filters: Filters }) {
  const t = await getTranslations('agent.settings.tags');
  const cancel = <Link href={TAGS_PATH + queryFor(filters)} scroll={false} className={buttonVariants({ variant: 'ghost' })}>{t('cancel')}</Link>;
  return (
    <section id="tag-merge" aria-labelledby="tag-merge-title" data-tag-merge="" className="grid min-w-0 scroll-mt-20 gap-3 bg-card-soft p-4">
      <SectionTitle id="tag-merge-title" as="h3" size="sub" className="flex items-center gap-2">
        <Merge aria-hidden className="size-4 text-link" />{t('merge.title', { name: tag.name })}
      </SectionTitle>
      {used.length > 0 ? (
        <>
          <Alert tone="info">
            <p>{t('merge.used')}</p>
            <ul className="mt-1 list-disc ps-5">
              {used.map((item) => (
                <li key={item.id}>
                  {t(`merge.${item.kind}`)}: <Link href={PATH[item.kind] + item.id} className="font-semibold underline">{item.name}</Link>
                </li>
              ))}
            </ul>
          </Alert>
          <div>{cancel}</div>
        </>
      ) : (
        <form action={mergeTagAction} className="grid min-w-0 gap-3">
          <input type="hidden" name="from" value={tag.tagId} />
          {Object.entries(filters).map(([name, value]) => <input key={name} type="hidden" name={name} value={value} />)}
          <p className="max-w-prose text-sm text-secondary-foreground">{t('merge.text', { name: tag.name, count })}</p>
          <div className="flex min-w-0 max-w-sm flex-col gap-1">
            <Label htmlFor="tag-merge-to">{t('merge.to')}</Label>
            <Select id="tag-merge-to" name="to" required defaultValue="">
              <option value="" disabled>{t('merge.choose')}</option>
              {others.map((item) => <option key={item.tagId} value={item.tagId}>{item.name}</option>)}
            </Select>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <SubmitButton variant="danger">{t('merge.submit')}</SubmitButton>
            {cancel}
          </div>
        </form>
      )}
    </section>
  );
}
