// Показать поле, спрятанное в свёрнутом разделе или закрытом меню (details), перед тем как перевести на него фокус:
// клавиши страницы обращения ("Отложить", "Решено" из палитры) и напоминание об отметке знаний (решение 0300).
// Закрытый details не даёт фокуса своим полям, поэтому раскрываются все закрытые предки.

export function revealElement<T extends HTMLElement>(element: T | null): T | null {
  for (let node = element?.parentElement ?? null; node; node = node.parentElement) {
    if (node instanceof HTMLDetailsElement && !node.open) node.open = true;
  }
  return element;
}
