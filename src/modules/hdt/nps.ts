import { NPS_FIRST_AFTER_DAYS, NPS_POSTPONE_DAYS, NPS_POSTPONE_MAX, NPS_WINDOW_DAYS, type NpsGroup, type NpsState } from './pref';

// Модуль hdt: правила опроса NPS без базы (план SQ1, шаг SQ1-1; решение 0421). Окно опроса начинается первым
// ответом или откладыванием и длится NPS_WINDOW_DAYS дней: в одном окне участник отвечает не больше одного раза.

const DAY = 86_400_000;

/** Последнее окно опроса участника в организации. */
export type NpsWindow = { state: NpsState; createdOn: Date; postponeCount: number; postponedUntil: Date | null };

/** 9-10 сторонник, 7-8 нейтральный, 0-6 критик. */
export function npsGroup(score: number): NpsGroup {
  return score >= 9 ? 'promoter' : score >= 7 ? 'passive' : 'detractor';
}

export type NpsSummary = { count: number; promoters: number; passives: number; detractors: number; index: number | null; distribution: number[] };

/** Индекс NPS: доля сторонников минус доля критиков в процентах, округлённая до целого; без ответов индекса нет. */
export function npsSummary(scores: readonly number[]): NpsSummary {
  const distribution = Array.from({ length: 11 }, () => 0);
  for (const score of scores) distribution[score] = (distribution[score] ?? 0) + 1;
  const count = scores.length;
  const promoters = scores.filter((score) => npsGroup(score) === 'promoter').length;
  const detractors = scores.filter((score) => npsGroup(score) === 'detractor').length;
  const passives = count - promoters - detractors;
  return { count, promoters, passives, detractors, index: count === 0 ? null : Math.round(((promoters - detractors) * 100) / count), distribution };
}

/** Окно ещё открыто: отложенное, начатое меньше NPS_WINDOW_DAYS дней назад. В нём ответ и откладывание меняют ту же строку. */
export const npsWindowOpen = (last: NpsWindow | null, now: Date): last is NpsWindow =>
  last !== null && last.state === 'postponed' && now.getTime() - last.createdOn.getTime() < NPS_WINDOW_DAYS * DAY;

/** Показывать ли опрос: участник в организации не меньше NPS_FIRST_AFTER_DAYS дней и окно не закрыто. */
export function npsDue(input: { now: Date; memberSince: Date; last: NpsWindow | null }): boolean {
  const { now, memberSince, last } = input;
  if (now.getTime() - memberSince.getTime() < NPS_FIRST_AFTER_DAYS * DAY) return false;
  if (!last) return true;
  if (last.state === 'postponed') return last.postponedUntil === null || last.postponedUntil.getTime() <= now.getTime();
  return now.getTime() - last.createdOn.getTime() >= NPS_WINDOW_DAYS * DAY;
}

export type NpsPostponeStep = { reuse: boolean; state: Extract<NpsState, 'postponed' | 'skipped'>; postponeCount: number; postponedUntil: Date | null };

/** "Спросить позже": в открытом окне ещё одно откладывание, последнее разрешённое закрывает окно без ответа. */
export function npsPostpone(input: { now: Date; last: NpsWindow | null }): NpsPostponeStep {
  const { now, last } = input;
  const reuse = npsWindowOpen(last, now);
  const postponeCount = (reuse ? last.postponeCount : 0) + 1;
  if (postponeCount >= NPS_POSTPONE_MAX) return { reuse, state: 'skipped', postponeCount, postponedUntil: null };
  return { reuse, state: 'postponed', postponeCount, postponedUntil: new Date(now.getTime() + NPS_POSTPONE_DAYS * DAY) };
}
