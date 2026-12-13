import 'server-only';

// Модуль hdc: нажатие кнопки оценки обращения в Telegram (план SQ1, шаг SQ1-2, решение 0422). Бот живёт в модуле hdu,
// оценку ставит hdt, который стоит выше: hdu знает только этот интерфейс, реализацию даёт hdt, соединяет src/wiring.ts
// (как кнопки Теза).

export type CsatCallbackResult =
  | { ok: true; number: number; score: number }
  | { ok: false; code: 'need_reason'; number: number; choices: { reason: 'slow' | 'not_solved' | 'unclear' | 'other'; data: string }[] }
  | { ok: false; code: 'invalid' | 'already_rated' | 'not_closed' | 'rate_limited' };
export type CsatCallbackHandler = (userId: string, data: string) => Promise<CsatCallbackResult>;

const shared = globalThis as typeof globalThis & { __hubCsatCallback?: CsatCallbackHandler };

export function registerCsatCallback(handler: CsatCallbackHandler): void {
  shared.__hubCsatCallback = handler;
}

/** Нажатие кнопки оценки. Не подключено (ошибка сборки процесса): кнопка не действует. */
export async function csatCallback(userId: string, data: string): Promise<CsatCallbackResult> {
  const handler = shared.__hubCsatCallback;
  return handler ? handler(userId, data) : { ok: false, code: 'invalid' };
}
