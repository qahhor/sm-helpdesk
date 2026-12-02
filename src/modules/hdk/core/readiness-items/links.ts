import 'server-only';
import { extractLinks } from '../../link-extract';
import { badExternalUrlsTx, copyAudiencesTx, internalLinkOk, portalHosts } from '../link-checks';
import type { ReadinessItem } from './index';

// Пункт готовности "ссылки статьи" (веха K5, задача 12; UX-W-19, UX-W-07, решение 18 плана K5). Внутренние ссылки
// сверяются сразу по базе: статья действует и её копия видна читателям этой статьи (под актором транзакции). Внешние
// по последнему итогу задачи kb.links для этого адреса статьи: broken, redirect и blocked отмечаются. Ещё не
// проверенная внешняя ссылка и одна неудача подряд (unreachable) не отмечаются: чужой сайт бывает недоступен минуту.
// Домен вне списка закрывает публикацию проверкой текста (checkSolution), здесь не повторяется. Пункт предупреждает,
// публикацию не закрывает (решение 18).

export const linksItem: ReadinessItem = {
  key: 'links',
  check: async (tx, { article, doc }) => {
    // Без ссылок база не читается.
    if (extractLinks(doc).length === 0) return { ok: true, blocking: false };
    const links = extractLinks(doc, { portalHosts: portalHosts() });
    const internal = links.filter((link) => link.kind === 'internal');
    const copies = await copyAudiencesTx(
      tx,
      internal.flatMap((link) => (link.articleNumber === null ? [] : [link.articleNumber])),
    );
    if (internal.some((link) => !internalLinkOk(link, article.audience, copies))) return { ok: false, blocking: false };
    const bad = await badExternalUrlsTx(
      tx,
      article.articleId,
      links.filter((link) => link.kind === 'external').map((link) => link.href),
    );
    return { ok: bad.size === 0, blocking: false };
  },
};
