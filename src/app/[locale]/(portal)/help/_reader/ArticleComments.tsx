import { getClientDates } from '@/i18n/dates';
import type { Locale } from '@/i18n/locales';
import { articleComments } from '@/modules/hdk/api/comments';
import type { ClientContext } from '@/modules/hdu/api/orgs';
import { Comments } from '@/ui/reader/Comments';
import { commentsLabels } from '@/ui/reader/labels';
import { addCommentAction } from './actions';
import { commentItem } from './items';

/**
 * Блок комментариев статьи в кабинете (веха K3, задача В2; KB-60): опубликованные комментарии без организации автора,
 * свои в любом состоянии и форма. Только для вошедшего клиента: на открытой странице блока нет.
 */
export async function ArticleComments({ client, number, locale }: { /** Клиент из requireClientActor страницы. */ client: Pick<ClientContext, 'actor'>; number: number; /** Язык показанной копии. */ locale: Locale }) {
  const dates = await getClientDates();
  const items = (await articleComments(client, { number, locale })).map((comment) => commentItem(comment, dates));
  return <Comments number={number} locale={locale} items={items} action={addCommentAction} labels={await commentsLabels()} />;
}
