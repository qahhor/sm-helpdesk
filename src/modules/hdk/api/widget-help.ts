import 'server-only';
import * as z from 'zod';
import { withActor } from '@/db/with-actor';
import { LOCALES } from '@/i18n/locales';
import { problemResponse } from '@/modules/hdc/api';
import { withEmbedRequest } from '@/modules/hdu/api/embed';
import { articleByNumberTx, readerLocales } from '../core/reader';
import { ARTICLE_NUMBER_MAX } from '../pref';
import { clientContextHelp, clientHelpSearch } from './context-help';
import { collectArticleLinks } from '../doc-schema';
import { clientSolutionFileResponse } from './client';
import { clientHelpArticleLinks } from './reader';
import { noteArticleView } from './article-metrics';

const localeQuery = z.strictObject({ locale: z.enum(LOCALES).default('ru') });
const code = z.string().regex(/^[A-Za-z0-9_.:-]{1,64}$/);
// q: поиск с главной виджета (план GAP1, CR-3; решение 0523), от 2 до 200 знаков; без q подборка по экрану (KB-39).
const contextQuery = localeQuery.extend({ module: code.optional(), form: code.optional(), q: z.string().trim().min(2).max(200).optional() });
const articleNumber = z.string().regex(/^[1-9]\d{0,11}$/).transform(Number).pipe(z.int().max(ARTICLE_NUMBER_MAX));

export function handleEmbedHelp(request: Request): Promise<Response> {
  return withEmbedRequest(request, async (ctx) => {
    const query = contextQuery.safeParse(Object.fromEntries(new URL(request.url).searchParams));
    if (!query.success) return problemResponse(400, 'invalid_input');
    const { q, ...context } = query.data;
    return Response.json({ items: q ? await clientHelpSearch(ctx, { locale: context.locale, q }) : await clientContextHelp(ctx, context) });
  });
}

export function handleEmbedHelpArticle(request: Request, ref: string): Promise<Response> {
  return withEmbedRequest(request, async (ctx) => {
    const number = articleNumber.safeParse(ref);
    const query = localeQuery.safeParse(Object.fromEntries(new URL(request.url).searchParams));
    if (!number.success || !query.success) return problemResponse(400, 'invalid_input');
    const article = await withActor(ctx.actor, (tx) => articleByNumberTx(tx, number.data, readerLocales(query.data.locale)));
    if (!article) return problemResponse(404, 'not_found');
    const { title, summary, locale, doc } = article;
    // Просмотр в виджете (веха K8, KB-53): справка по месту.
    await noteArticleView(ctx.actor, { number: article.number, locale, zone: 'widget' });
    const links = await clientHelpArticleLinks(ctx, { numbers: collectArticleLinks(doc), locale: query.data.locale });
    return Response.json({ article: { number: article.number, title, summary, locale, doc, links: Object.fromEntries(links) } });
  });
}

export function handleEmbedHelpMedia(request: Request, number: string, fileId: string): Promise<Response> {
  return withEmbedRequest(request, async (ctx) => {
    if (!articleNumber.safeParse(number).success) return problemResponse(404, 'not_found');
    return clientSolutionFileResponse(ctx, { ref: number, fileId });
  });
}
