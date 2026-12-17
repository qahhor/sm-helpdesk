import 'server-only';
import { requireSystem } from './guards';
import type { SystemActor } from '@/db/with-actor';
import { withActor } from '@/db/with-actor';
import { logEvent } from '@/lib/log';
import { writeAudit } from '@/modules/hdc/api';
import { noticeSentSinceTx, notifyTx } from '@/modules/hdn/api/notifications';
import { staffRoster } from '@/modules/hdu/api/automation';
import { budgetRefusalsLastHourTx, insertCutoffTx, monthSpendTx, publicAnswerSpendTx, reconcileSpendTx, releaseStaleReservationsTx } from '../core/runs';
import { AI_BUDGET_REFUSALS_TO_CUT, AI_BUDGET_WARN_SHARE } from '../pref';
import { aiConfig } from './config';
import { kbPublicBudgetUsd } from './run';

// Модуль hda, слой api: задача ai.budget раз в 10 минут (FR-AI-17; проверка на AI-инъекции, пункт 5; план M5b,
// решение 11). Расход читается из счётчика месяца по Ташкенту (план MR3, задача Д), все цели вместе:
//   - от 80% месячного предела организации, израсходовавшие больше доли предела (ai.cutoff_share, 25%), отключаются от
//     помощника до конца месяца: один клиент не выключает помощника всем;
//   - от 100% помощник отключается для всех до конца месяца.
// Каждое новое отключение пишется в журнал аудита и один раз уведомляет администраторов портала в колокольчике. Повтор задачи ничего не дублирует.
// Ответы справки посетителям (веха K4, решение 14 плана K4) считаются отдельно, по цели kb_answer_public и своему
// пределу ai.kb_public_budget_usd: при его достижении строка kb_public (одна на месяц), журнал аудита и одно
// уведомление; помощник в обращениях при этом работает.

export type BudgetResult = { spentUsd: number; budgetUsd: number; orgsCut: number; allCut: boolean; publicCut: boolean };

/** Расход и предел ответов справки посетителям за текущий месяц по Ташкенту (веха K4, задача 7). Только система. */
export async function publicAnswerSpend(system: SystemActor): Promise<{ spentUsd: number; budgetUsd: number }> {
  requireSystem(system);
  const budgetUsd = await kbPublicBudgetUsd();
  const spent = await withActor(system, (tx) => publicAnswerSpendTx(tx));
  return { spentUsd: Math.round(spent * 1e6) / 1e6, budgetUsd };
}

export async function runAiBudget(system: SystemActor): Promise<BudgetResult> {
  requireSystem(system);
  const config = await aiConfig();
  const budget = config.monthlyBudgetUsd;
  const publicBudget = await kbPublicBudgetUsd();
  const admins = (await staffRoster()).filter((member) => member.role === 'admin');
  return withActor(system, async (tx) => {
    // Резерв вызова, который так и не записал строку журнала (процесс упал во время запроса к модели), снимается
    // через 10 минут: дольше срока ответа модели вызов не живёт (план MR3, задача Д).
    const stale = await releaseStaleReservationsTx(tx, AI_RESERVATION_STALE_MINUTES);
    if (stale > 0) logEvent('warn', 'ai.stale_reservations', { count: stale });
    const spend = await monthSpendTx(tx);
    const result: BudgetResult = { spentUsd: Math.round(spend.total * 100) / 100, budgetUsd: budget, orgsCut: 0, allCut: false, publicCut: false };
    // Предел посетителей: своя строка, свой журнал и своё уведомление, общий счёт не трогает.
    if ((await publicAnswerSpendTx(tx)) >= publicBudget && (await insertCutoffTx(tx, null, { kbPublic: true }))) {
      result.publicCut = true;
      await writeAudit(tx, { action: 'settings.changed', objectType: 'setting', objectId: 'ai.cutoff', diff: { cut: 'kb_public' } });
      for (const admin of admins) await notifyTx(tx, { userId: admin.userId, kind: 'ai_budget', payload: { percent: 'kb_public', orgs: 0 } });
      logEvent('warn', 'ai.kb_public_cutoff', {});
    }
    if (spend.total < budget * AI_BUDGET_WARN_SHARE) return result;
    // Отключение меняет права на помощника: каждое новое пишется в журнал аудита той же транзакцией (независимая
    // проверка M5b, M10). Снятие отключения администратором пишет тот же объект ai.cutoff (settings.ts).
    const audit = (orgId: string | null) =>
      writeAudit(tx, { action: 'settings.changed', objectType: 'setting', objectId: 'ai.cutoff', ...(orgId ? { orgId } : {}), diff: { cut: orgId ? 'budget_share' : 'budget_total' } });
    for (const org of spend.byOrg)
      if (org.usd > budget * config.cutoffShare && (await insertCutoffTx(tx, org.orgId))) {
        await audit(org.orgId);
        result.orgsCut++;
      }
    // Бюджет исчерпан: расход дошёл до предела или резерв уже отказывает вызовам (остаток меньше оценки вызова, HDA2, Б2).
    const reached = spend.total >= budget || (await budgetRefusalsLastHourTx(tx)) >= AI_BUDGET_REFUSALS_TO_CUT;
    if (reached) {
      result.allCut = await insertCutoffTx(tx, null);
      if (result.allCut) await audit(null);
    }
    const ids = admins.map((admin) => admin.userId);
    // Уведомление 80% раз в месяц и без отключения организаций (HDA2, Б2, ответ владельца на вопрос 6).
    const warn = !reached && (result.orgsCut > 0 || !(await noticeSentSinceTx(tx, { userIds: ids, kind: 'ai_budget', key: 'percent', value: '80', since: monthStartTashkent() })));
    if (result.allCut || warn) {
      const percent = result.allCut ? 100 : 80;
      for (const admin of admins) await notifyTx(tx, { userId: admin.userId, kind: 'ai_budget', payload: { percent, orgs: result.orgsCut } });
      logEvent('warn', 'ai.budget_cutoff', { percent, orgs: result.orgsCut, all: result.allCut });
    }
    return result;
  });
}

/** Резерв вызова старше этого срока считается зависшим (план MR3, задача Д). */
export const AI_RESERVATION_STALE_MINUTES = 10;

/**
 * Ночная сверка счётчика расхода месяца с журналом вызовов (план MR3, задача Д): расхождение пишется в журнал работы
 * и исправляется. Возвращает число исправленных строк.
 */
export async function reconcileAiSpend(system: SystemActor): Promise<number> {
  requireSystem(system);
  const fixed = await withActor(system, (tx) => reconcileSpendTx(tx));
  if (fixed > 0) logEvent('warn', 'ai.spend_reconciled', { rows: fixed });
  return fixed;
}

/** Начало текущего месяца по Ташкенту (UTC+5 без перехода на летнее время). */
function monthStartTashkent(now: Date = new Date()): Date {
  const local = new Date(now.getTime() + 5 * 3600_000);
  return new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), 1) - 5 * 3600_000);
}
