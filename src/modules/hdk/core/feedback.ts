import 'server-only';
import type { Tx } from '@/db/client';
import type { Locale } from '@/i18n/locales';
import type { FeedbackReason } from '../pref';

// Модуль hdk, слой core: оценки статей (веха K3; задача 0 даёт сигнатуры, поток В пишет тела, задача В1; решения 8 и
// 9 плана K3; KB-03, KB-62). Оценка это строка hdk_feedback (миграция 0188): посетитель и клиент только добавляют
// строку под своим актором, счётчики статьи и порог "требует проверки" считает задача kb.feedback_apply от системы.

// Параметры принимаются, чтобы сигнатуры заготовок не расходились с договором; тело пишет поток.
function notImplemented(name: string, ...args: unknown[]): never {
  void args;
  throw new Error(`не реализовано: ${name} (веха K3, поток В, задача В1)`);
}

export type AddFeedbackInput = {
  articleNumber: number;
  locale: Locale;
  helpful: boolean;
  /** Обязательна при плохой оценке, при хорошей не принимается. */
  reason?: FeedbackReason;
  /** Свободный текст до 500 знаков: только от вошедшего клиента. */
  comment?: string;
  /** Посетитель: HMAC адреса и строки браузера с суточной солью. У клиента нет: читателя задаёт актор транзакции. */
  visitorHash?: string;
};

/**
 * Строка оценки от актора транзакции (посетитель или клиент) к видимой ему копии. Копия не видна: ошибка "не
 * найдено", как для несуществующей статьи. Повторный голос читателя за ту же версию: counted = false.
 */
export async function addFeedbackTx(tx: Tx, input: AddFeedbackInput): Promise<{ counted: boolean }> {
  return notImplemented('addFeedbackTx', tx, input);
}

/**
 * Задача kb.feedback_apply (актор system): переносит неучтённые оценки в счётчики статей; три плохие оценки разных
 * читателей за 30 суток ставят "требует проверки" с журналом и уведомлением владельца в той же транзакции. Идемпотентна.
 */
export async function applyFeedbackTx(tx: Tx, now: Date): Promise<{ applied: number; marked: number }> {
  return notImplemented('applyFeedbackTx', tx, now);
}
