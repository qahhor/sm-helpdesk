import 'server-only';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { type ClientActor, type SystemActor, withActor } from '@/db/with-actor';
import { consumeRateLimit, type CsatCallbackResult, wakeAutomation } from '@/modules/hdc/api';
import { cleanUserText } from '@/modules/hdc/pref';
import { RATE_RULES } from './rate-rules';
import { replyConfig } from '@/modules/hdn/api/inbound';
import { replyRole } from '@/modules/hdu/api/recipients';
import { rateTx } from '../core/actions';
import { csatCallbackData, parseCsatCallbackData, parseCsatToken } from '../csat-link';
import { isHdtError } from '../error';
import { CSAT_REASONS } from '../pref';
import { tickets } from '../schema';

// Модуль hdt, слой api: оценка обращения по ссылке из письма, без входа в портал (FR-TK-11, UX-C-07; решение 0040).
// Правом служит подпись ссылки: она называет обращение и автора. Оценку ставит актор клиента, собранный из подписи
// и действующего членства автора: политики RLS и правила базы действуют так же, как при оценке на странице.

const SYSTEM: SystemActor = { type: 'system', job: 'csat.link' };

const linkInput = z.object({ token: z.string().min(1).max(120), score: z.coerce.number().int().min(1).max(5) });
const detailsInput = z.object({
  reason: z.preprocess((value) => (value === '' || value === null ? undefined : value), z.enum(CSAT_REASONS).optional()),
  // Комментарий из одних пробелов или переводов строк считается пустым: человек его не писал.
  comment: z.preprocess((value) => (typeof value !== 'string' || value.trim() === '' ? undefined : value), z.string().overwrite(cleanUserText).trim().max(2000).optional()),
});

export type RateByLinkResult = { ok: true; number: number } | { ok: false; code: 'link_invalid' | 'already_rated' | 'not_closed' | 'not_rateable' | 'reason_required' | 'rate_limited' };

const secrets = (): string[] => {
  const cfg = replyConfig();
  return cfg ? [cfg.secret, ...(cfg.previousSecret ? [cfg.previousSecret] : [])] : [];
};

/** Номер обращения из ссылки: для страницы подтверждения. Базу не читает и ничего не меняет. */
export function csatLinkNumber(token: unknown): number | null {
  return typeof token === 'string' ? (parseCsatToken(token, secrets())?.number ?? null) : null;
}

/**
 * Ставит оценку по ссылке из письма. Негодная подпись, не автор, отключённый участник и несуществующее обращение
 * отвечают одинаково (link_invalid): по ответу нельзя узнать, есть ли обращение с таким номером.
 */
export async function rateByLink(input: unknown, request: { ip: string | null }): Promise<RateByLinkResult> {
  const link = linkInput.safeParse(input);
  if (!link.success) return { ok: false, code: 'link_invalid' };
  const parsed = parseCsatToken(link.data.token, secrets());
  if (!parsed) return { ok: false, code: 'link_invalid' };
  const details = detailsInput.safeParse(input);
  if (!details.success) return { ok: false, code: 'link_invalid' };
  // Причина при оценке 1-3 обязательна, как на странице обращения (FR-TK-11).
  if (link.data.score <= 3 && !details.data.reason) return { ok: false, code: 'reason_required' };
  // Предел на обращение: подпись у ссылки одна на все оценки, перебирать нечего, но запросы к базе ограничены.
  if (!(await consumeRateLimit(`csat-link:${parsed.number}`, RATE_RULES.csatLinkPerTicket)).allowed) return { ok: false, code: 'rate_limited' };

  const outcome = await rateAsAuthor(
    parsed.number,
    parsed.userId,
    { score: link.data.score, ...(link.data.score <= 3 && details.data.reason ? { reason: details.data.reason } : {}), ...(details.data.comment ? { comment: details.data.comment } : {}) },
    { byLink: true, ip: request.ip },
  );
  if (outcome === 'invalid') return { ok: false, code: 'link_invalid' };
  if (outcome === 'already_rated') return { ok: false, code: 'already_rated' };
  // Закрытое отказывает только без решения или как дубль (решения 0317, 0555): "ещё не закрыто" там неправда (HDT2, К17).
  if (outcome === 'refused_closed') return { ok: false, code: 'not_rateable' };
  if (outcome === 'refused') return { ok: false, code: 'not_closed' };
  return { ok: true, number: parsed.number };
}

type RateOutcome = 'rated' | 'invalid' | 'already_rated' | 'refused' | 'refused_closed';

/**
 * Оценка автором по подписанной ссылке или кнопке, общая для письма и Telegram (HDT2, К22): обращение и автор
 * проверяются от имени системы, оценку ставит rateTx от имени автора, правила будятся после фиксации. Не автор,
 * отключённый участник и несуществующее обращение дают одно invalid. Отказ перехода у закрытого обращения отдельный.
 */
async function rateAsAuthor(number: number, userId: string, rating: Parameters<typeof rateTx>[2], opts: Parameters<typeof rateTx>[3]): Promise<RateOutcome> {
  const ticket = (await withActor({ ...SYSTEM, wide: 'entry' }, (tx) => tx.select({ orgId: tickets.orgId, authorId: tickets.authorId, status: tickets.status }).from(tickets).where(eq(tickets.number, number)).limit(1)))[0];
  if (!ticket || ticket.authorId !== userId) return 'invalid';
  const role = await replyRole(userId, ticket.orgId);
  if (!role) return 'invalid';
  const client: ClientActor = { type: 'client', userId, orgId: ticket.orgId, orgRole: role };
  try {
    await rateTx(client, number, rating, opts);
  } catch (error) {
    if (!isHdtError(error)) throw error;
    if (error.code === 'already_rated') return 'already_rated';
    if (error.code === 'transition_refused') return ticket.status === 'closed' ? 'refused_closed' : 'refused';
    return 'invalid';
  }
  await wakeAutomation();
  return 'rated';
}

export type RateByTelegramResult = CsatCallbackResult;

/**
 * Оценка кнопкой в Telegram (план SQ1, шаг SQ1-2, решение 0422): нажатие привязанного к боту участника. Подпись
 * кнопки выдана автору этого обращения, поэтому чужое нажатие (переслали сообщение) не сработает. Оценка 1-3 без
 * причины отвечает кнопками причин той же подписью; затем та же операция rateTx, что у кабинета и письма.
 */
export async function rateByTelegram(userId: string, data: string): Promise<RateByTelegramResult> {
  const parsed = parseCsatCallbackData(data, userId, secrets());
  if (!parsed) return { ok: false, code: 'invalid' };
  if (parsed.score <= 3 && !parsed.reason) {
    const cfg = replyConfig();
    if (!cfg) return { ok: false, code: 'invalid' };
    return {
      ok: false,
      code: 'need_reason',
      number: parsed.number,
      choices: CSAT_REASONS.map((reason) => ({ reason, data: csatCallbackData({ number: parsed.number, userId, score: parsed.score, reason }, cfg.secret) })),
    };
  }
  if (!(await consumeRateLimit(`csat-link:${parsed.number}`, RATE_RULES.csatLinkPerTicket)).allowed) return { ok: false, code: 'rate_limited' };
  const outcome = await rateAsAuthor(parsed.number, userId, { score: parsed.score, ...(parsed.reason ? { reason: parsed.reason } : {}) }, { byLink: true, ip: null, channel: 'telegram' });
  if (outcome === 'invalid') return { ok: false, code: 'invalid' };
  if (outcome === 'already_rated') return { ok: false, code: 'already_rated' };
  // Ответ кнопкой короче: у канала один код отказа перехода (решение 0422).
  if (outcome === 'refused' || outcome === 'refused_closed') return { ok: false, code: 'not_closed' };
  return { ok: true, number: parsed.number, score: parsed.score };
}
