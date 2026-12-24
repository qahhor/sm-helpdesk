import { Plus } from 'lucide-react';
import { getTranslations } from 'next-intl/server';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { quickArticleAction } from '../actions';

/** "Новая статья" в открытом пространстве и разделе (план HDK3, А2): одно нажатие, дальше редактор. */
export async function NewArticle({ space, sectionId }: { space: string; sectionId?: string }) {
  const r = await getTranslations('agent.kb.read');
  return (
    <form action={quickArticleAction}>
      <input type="hidden" name="spaceCode" value={space} />
      {sectionId && <input type="hidden" name="sectionId" value={sectionId} />}
      <SubmitButton variant="primary"><Plus className="size-4" aria-hidden />{r('create')}</SubmitButton>
    </form>
  );
}
