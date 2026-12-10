// Стрелки вверх и вниз в списке очереди (UX-A-01; аудит удобства 06.12.2026, Р-13; план UX8, решение 5). Стрелка
// двигает выделение строки, только когда фокус внутри списка или на теле страницы, а под указателем нет своей
// прокручиваемой области. Иначе нажатие остаётся браузеру и страница (или область под указателем) прокручивается.
// Почему тело страницы считается списком: после загрузки и после нажатия на строку (не на ссылку) фокус стоит на теле,
// и сотрудник сразу ведёт строки клавишами (UX-A-01). Сама страница очередей своей прокрутки внутри не имеет, поэтому
// "своя прокрутка под указателем" бывает только у вложенных областей; их стрелки листают как обычно.

export type ArrowPlace = {
  /** Фокус на строке, флажке или области таблицы очереди. */
  inList: boolean;
  /** Фокус на теле страницы: ни один элемент его не держит. */
  onPage: boolean;
  /** Под указателем мыши есть область с собственной вертикальной прокруткой (не сама страница). */
  scrollUnderPointer: boolean;
};

export function arrowsMoveRows(place: ArrowPlace): boolean {
  return place.inList || (place.onPage && !place.scrollUnderPointer);
}

const SCROLLS = /^(auto|scroll|overlay)$/;

/** Место фокуса и указателя в документе браузера. list: таблица очереди; pointer: последнее положение мыши. */
export function arrowPlaceIn(doc: Document, list: Element | null, pointer: { x: number; y: number } | null): ArrowPlace {
  const active = doc.activeElement;
  const onPage = active === null || active === doc.body || active === doc.documentElement;
  // Область таблицы (TableFrame) получает фокус для прокрутки клавишами; она и всё внутри неё считаются списком.
  const inList = !onPage && list !== null && active !== null && (list.contains(active) || (active.getAttribute('role') === 'region' && active.contains(list)));
  let scrollUnderPointer = false;
  if (onPage && pointer) {
    for (let node = doc.elementFromPoint(pointer.x, pointer.y); node && node !== doc.body && node !== doc.documentElement; node = node.parentElement) {
      if (node.scrollHeight > node.clientHeight && SCROLLS.test(getComputedStyle(node).overflowY)) {
        scrollUnderPointer = true;
        break;
      }
    }
  }
  return { inList, onPage, scrollUnderPointer };
}
