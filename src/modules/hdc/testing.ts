import 'server-only';

// Модуль hdc: заглушки хранилища и очереди задач для тестов (CLAUDE.md: интерфейс, настоящая реализация и заглушка).
// Не слой api: страницы и другие модули их не видят (правило линтера), их берут только тесты.

export { setScannerForTests } from './antivirus';
export { createStubPurger, setCdnPurgerForTests, type StubPurger } from './cdn';
export { MemoryJobQueue, setJobQueueForTests } from './jobs';
export { setStorageForTests } from './storage';
export { MemoryStorage } from './storage/memory';
// Поток событий (веха C0): своё соединение LISTEN к тестовой базе и разбор уведомления без базы.
export { dispatchNotification, setListenFactoryForTests, subscribe as subscribeLiveForTests } from './realtime/hub';
