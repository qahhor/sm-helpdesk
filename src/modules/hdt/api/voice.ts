import 'server-only';

// Модуль hdt, слой api: голосовые вложения для машинной расшифровки (веха C7; CH-30; решение 0273). Узкий файл для
// модуля каналов (hdh): чистое вложение-звук для передачи потоком в сервис расшифровки и голосовые вложения человека
// для удаления их расшифровок.

export { type VoiceAttachment, voiceAttachmentFor, voiceAttachmentIdsOf } from '../core/voice';
