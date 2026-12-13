import 'server-only';

// Модуль hda, слой api: свободные ответы помощника в режиме "тень" (решение 0450, план HG1, шаг HG1-3). Сама логика в
// free-answer/run.ts и free-answer/check.ts; здесь то, что берут страница сотрудника и фоновый процесс.

export { cleanupFreeAnswers, type FreeAnswerView, freeAnswerView, markFreeAnswer, runFreeAnswerJob } from '../free-answer/run';
export { isHdaError } from '../error';
