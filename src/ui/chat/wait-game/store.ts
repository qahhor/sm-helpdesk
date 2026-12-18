// Только игровые очки на устройстве. Общие для мини-игр, не привязаны к клиенту или обращению.
export const catalog = [5, 10, 10, 15, 15, 20] as const;
export const REWARD = 5;
export type Store = { coins: number; owned: number[]; shown: number[]; night: boolean };
export const initialStore = (): Store => ({ coins: 5, owned: [], shown: [], night: false });

export function restoreStore(value: unknown): Store {
  if (!value || typeof value !== 'object') return initialStore();
  const { coins, owned, shown, night } = value as Store;
  const ids = (list: number[]) => Array.isArray(list) && list.every((i) => Number.isInteger(i) && i >= 0 && i < catalog.length) && new Set(list).size === list.length;
  if (!Number.isSafeInteger(coins) || coins < 0 || !ids(owned) || !ids(shown) || !shown.every((i) => owned.includes(i))) return initialStore();
  return { coins, owned, shown, night: night === true };
}

export const earn = (state: Store): Store => ({ ...state, coins: state.coins + REWARD });

export function buy(state: Store, i: number): Store {
  const price = catalog[i];
  if (!Number.isInteger(i) || !price || state.coins < price || state.owned.includes(i)) return state;
  return { ...state, coins: state.coins - price, owned: [...state.owned, i], shown: [...state.shown, i] };
}

export function toggle(state: Store, i: number): Store {
  if (!state.owned.includes(i)) return state;
  return { ...state, shown: state.shown.includes(i) ? state.shown.filter((id) => id !== i) : [...state.shown, i] };
}
