// Модуль hda, слой api: прежняя точка входа задач AI-сотрудника. Разделена на всплески (agent-spikes.ts) и события
// (agent-events.ts) (HDA2, К15; решение 0568); файл оставлен переэкспортом, чтобы не менять страницы и фоновый процесс.

import 'server-only';

export * from './agent-events';
export * from './agent-spikes';
