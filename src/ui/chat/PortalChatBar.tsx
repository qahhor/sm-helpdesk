'use client';

import type { Locale } from '@/i18n/locales';
import { ChatBar, type ChatBarLabels } from './ChatBar';

// Полоса онлайн-чата на странице обращения в портале (веха C3): запросы со своей сессией, поток через EventSource.

const portalRequest = (path: string, init?: RequestInit) => fetch(path, { ...init, credentials: 'same-origin' });

export function PortalChatBar(props: { number: number; labels: ChatBarLabels; locale: Locale; timeZone: string }) {
  return <ChatBar {...props} request={portalRequest} />;
}

export { portalRequest };
