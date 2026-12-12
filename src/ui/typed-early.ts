import { type RefObject, useLayoutEffect, useRef } from 'react';

// Отдельный модуль, а не src/ui/drafts.ts: черновики берёт и панель виджета, у которой бюджет скриптов 170 КБ
// (ТЗ 8.9) почти выбран, а этот приём ей не нужен.

/**
 * Текст, набранный в поле до загрузки скриптов (план TQ1, задача В; решение 0390). На медленном телефоне клиент
 * печатает в поле, отрисованное сервером, раньше, чем React к нему подключился: onChange не срабатывал, а
 * пересоздание полей с черновиком стирало набранное. Поле читается один раз в первой отрисовке в браузере; текст,
 * отличный от отрисованного сервером, отдаётся onTyped, форма оставляет его и не подставляет черновик.
 * enabled: только экземпляр полей, отрисованный сервером (у пересозданного после гидратации поле уже своё).
 */
export function useTypedBeforeHydration(
  ref: RefObject<HTMLInputElement | HTMLTextAreaElement | null>,
  enabled: boolean,
  onTyped: (value: string) => void,
): void {
  const checked = useRef(!enabled);
  // Без списка зависимостей: эффект дешёвый и после первой проверки сразу выходит (меньше кода в бюджете 170 КБ, ТЗ 8.9).
  useLayoutEffect(() => {
    const field = ref.current;
    if (checked.current || !field) return;
    checked.current = true;
    // Значение, отрисованное сервером, лежит в defaultValue: подставленное сервером набранным не считается.
    if (field.value !== field.defaultValue && field.value.trim()) onTyped(field.value);
  });
}
