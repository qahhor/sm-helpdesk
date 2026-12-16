// Подписи служебных кодов каналов на языке экрана (HDH1, Д2): статусы шаблонов Meta, сервисы расшифровки, состояния
// групп Telegram, категории сообщений WhatsApp. Код с ключом в messages показывается переводом, неизвестный код -
// общей подписью из ключа unknown того же раздела, а не самим кодом: сотрудник не видит PENDING или tinyasr.

/** Переводчик раздела: ключ и проверка наличия ключа. */
export type CodeTranslator = {
  (key: string): string;
  has(key: string): boolean;
};

/** Статусы шаблонов сообщений Meta, у которых есть своя подпись (templates.statuses.<код в нижнем регистре>). */
export const WA_TEMPLATE_STATUSES = ['approved', 'pending', 'rejected', 'paused', 'disabled', 'in_appeal', 'pending_deletion', 'deleted', 'limit_exceeded', 'archived', 'reinstated', 'flagged'] as const;

/** Сервисы машинной расшифровки (hdh_call_transcripts.provider) со своей подписью. */
export const TRANSCRIBER_PROVIDERS = ['tinyasr', 'gemini'] as const;

/**
 * Подпись кода: перевод ключа `${prefix}.${code}`, а без такого ключа перевод `${prefix}.unknown`. Код приводится к
 * нижнему регистру: Meta присылает статусы заглавными буквами.
 */
export function codeLabel(t: CodeTranslator, prefix: string, code: string | null | undefined): string {
  const key = `${prefix}.${(code ?? '').trim().toLowerCase()}`;
  return code && t.has(key) ? t(key) : t(`${prefix}.unknown`);
}
