import 'server-only';
import { withActor } from '@/db/with-actor';
import type { MailAccessCheck } from '@/modules/hdc/api';
import { flowMailAllowedTx } from '../core/flow-notify';

// Модуль hdk, слой api: повторная проверка доступа получателя письма согласования перед отправкой (W15, строка A2.2;
// долг K2 B10). Письмо staff_kb_flow несёт название статьи и ждёт в очереди; после переноса статьи или смены роли
// получатель мог потерять доступ к её пространству. Проверку вызывает очередь писем через интерфейс hdc, подключает
// src/wiring.ts. Читает система: получателя здесь нет как актора.

/** Письмо согласования статьи уходит, только если у получателя сейчас есть уровень 1 в её пространстве. */
export const kbFlowMailAccess: MailAccessCheck = ({ userId, payload }) => withActor({ type: 'system', job: 'kb.flow_mail' }, (tx) => flowMailAllowedTx(tx, { userId, payload }));
