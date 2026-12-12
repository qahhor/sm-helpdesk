// Мост страницы мобильного приложения /{язык}/m/report к самому приложению Smartup (план MOB1, задача 2). Страница
// сообщает число непрочитанных для значка: уведомления портала (unread) и релизы "Что нового" (unread-releases).
// iOS (WKWebView): обработчик window.webkit.messageHandlers.smartupHub получает объект. Android (WebView):
// объект window.SmartupHubAndroid из addJavascriptInterface получает строку JSON. Моста нет: ничего не уходит.
// Только числа: ни номеров обращений, ни текста, ни токенов.

export type AppMessage = { type: 'unread' | 'unread-releases'; count: number };

type Poster = { postMessage(message: unknown): void };
type BridgeWindow = { webkit?: { messageHandlers?: { smartupHub?: Poster } }; SmartupHubAndroid?: Poster };

const valid = (message: AppMessage) => Number.isSafeInteger(message.count) && message.count >= 0;

/** Отправляет сообщение приложению. true: мост нашёлся и принял сообщение. */
export function postToApp(message: AppMessage, win: unknown = typeof window === 'undefined' ? {} : window): boolean {
  if (!valid(message)) return false;
  const bridge = win as BridgeWindow;
  const payload = { type: message.type, count: message.count };
  try {
    const ios = bridge.webkit?.messageHandlers?.smartupHub;
    if (ios && typeof ios.postMessage === 'function') {
      ios.postMessage(payload);
      return true;
    }
    const android = bridge.SmartupHubAndroid;
    if (android && typeof android.postMessage === 'function') {
      android.postMessage(JSON.stringify(payload));
      return true;
    }
  } catch {
    return false;
  }
  return false;
}
