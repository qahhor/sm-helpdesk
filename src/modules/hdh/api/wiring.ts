import 'server-only';
export { replyChannelsImpl, threadSenderImpl } from '../core/outgoing';

// Модуль hdh, слой api: реализации интерфейсов каналов из hdc для src/wiring.ts (отправка строк очереди в диалог
// канала и ответ сотрудника в выбранный канал).
