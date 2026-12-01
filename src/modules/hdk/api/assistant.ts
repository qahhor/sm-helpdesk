import 'server-only';
import type { ClientActor } from '@/db/with-actor';
import type { Locale } from '@/i18n/locales';
import { splitParts } from '../parts';
import type { ArticleType } from '../pref';
import { compareInvariants, textSegments } from '../translation';
import { type PublishedSolution, readPublishedSolution } from './articles';

// Модуль hdk, слой api: статьи для помощника первой линии (план M5b, задача 4, решения 7 и 9; FR-AI-02, FR-AI-12;
// веха K4, поток Г, задача 9: KB-32, решение владельца 0229, п. 1 и 3). Читает только hdk_published и только от имени
// клиента-автора обращения: политика отдаёт ему статьи любого вида с аудиторией public и clients, внутреннее ("только
// через сотрудника") для него не существует. Фрагмент для AI (вид из UNLISTED_TYPES) помощник читает теми же правами
// клиента. Во вход модели идёт текст найденной части статьи (разбиение то же, что у индекса поиска), а не начало
// статьи. Машинный перевод годится в ответ, только если ссылки, числа, фрагменты в кавычках и число шагов совпадают
// с оригиналом (сравнивается статья целиком).

export type AssistantSolution = {
  articleId: string;
  number: number;
  locale: Locale;
  title: string;
  /** Вид статьи (веха K4): фрагмент для AI показывается клиенту без ссылки на страницу. */
  type: ArticleType;
  /**
   * Текст для входа модели: найденная часть статьи, если часть задана и есть в копии; иначе весь документ кусками по
   * порядку (до 1500 знаков обрежет сборщик входа).
   */
  text: string;
  /** Весь текст копии кусками по порядку: строки письма и Telegram с ответом помощника. */
  fullText: string;
  isMachine: boolean;
  /** Машинный перевод совпал с оригиналом по инвариантам (или это не машинный перевод). */
  invariantsOk: boolean;
};

const plainText = (solution: PublishedSolution) => textSegments(solution.doc).map((s) => s.text).join('\n');

/**
 * Статья по номеру и языку от имени клиента. part: номер части из выдачи поиска (решение 3 плана K4). Копия могла
 * смениться после построения индекса и части с таким номером уже нет: тогда текст всей статьи.
 */
export async function assistantSolution(actor: ClientActor, input: { number: number; locale: Locale; part?: number }): Promise<AssistantSolution | null> {
  const ctx = { actor };
  const solution = await readPublishedSolution(ctx, { number: input.number, locale: input.locale });
  if (!solution) return null;
  let invariantsOk = true;
  if (solution.isMachine) {
    const original = await readPublishedSolution(ctx, { number: input.number, locale: solution.originalLocale });
    invariantsOk = original !== null && compareInvariants({ title: original.title, doc: original.doc }, { title: solution.title, doc: solution.doc }).length === 0;
  }
  const fullText = plainText(solution);
  const part = input.part === undefined ? undefined : splitParts({ title: solution.title, summary: solution.summary, doc: solution.doc }).find((p) => p.part === input.part);
  return {
    articleId: solution.articleId,
    number: solution.number,
    locale: solution.locale,
    title: solution.title,
    type: solution.type,
    text: part ? part.text : fullText,
    fullText,
    isMachine: solution.isMachine,
    invariantsOk,
  };
}
