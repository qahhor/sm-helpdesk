import 'server-only';

// Модуль hdt, слой api: рабочие минуты по календарю поддержки для других модулей (веха CA, поток Б: сигнал pbx_silent
// модуля каналов считает тишину АТС только в рабочее время). Чистая функция расчёта сроков SLA, без базы.

export { type Calendar, workingMinutesBetween } from '../sla';
