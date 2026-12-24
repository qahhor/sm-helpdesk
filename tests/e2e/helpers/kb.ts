import { expect, type Page } from '@playwright/test';
import { dbRows } from './db';

// Поле "Коротко" обязательно при публикации (решение владельца 0220, пункт 6; решение 0209): без него кнопка
// "Опубликовать" закрыта пунктом готовности. Автор заполняет поле на экране статьи, автосохранение уносит его в
// черновик; помощник ждёт, пока текст дойдёт до базы, чтобы панель готовности успела получить новый итог.

export const SUMMARY = 'Остаток пересчитывается после проведения документа.';

/**
 * Заполнить "Коротко" в редакторе статьи number на языке locale и дождаться сохранения черновика с ним. Машинный
 * перевод приходит без поля (его пишет только человек, KB-61): перед публикацией перевода поле заполняет сотрудник.
 */
export async function fillSummary(page: Page, number: number, text = SUMMARY, locale: 'ru' | 'uz' | 'en' = 'ru'): Promise<void> {
  await page.locator('#version-summary').fill(text);
  await expect
    .poll(
      async () =>
        (
          await dbRows<{ summary: string }>(
            `select v.summary from hdk_article_versions v join hdk_articles a on a.article_id = v.article_id where a.number = $1 and v.state = 'draft' and v.locale = $2`,
            [number, locale],
          )
        )[0]?.summary,
      { timeout: 20_000 },
    )
    .toBe(text);
  await expect(page.getByTestId('save-status')).toHaveText(/Сохранено в/, { timeout: 15_000 });
}

/**
 * Запуск фоновой задачи с расписанием раньше её часа (kb.freshness идёт раз в сутки): в очередь pg-boss ставится одна
 * задача, её берёт фоновый процесс прогона. У таких очередей одна ждущая задача на очередь (policy short): если она
 * уже стоит, новая не нужна. Итог ждёт вызывающий по своей строке в базе и при надобности зовёт помощника снова.
 */
export async function queueJob(name: 'kb.freshness'): Promise<void> {
  await dbRows(`insert into pgboss.job (name, data, policy) values ($1, '{}', 'short') on conflict do nothing`, [name]);
}

/** Вкладка статьи рядом с редактором (план HDK3, А3): поля и списки закрытой вкладки на странице есть, но скрыты. */
export async function openArticleTab(page: Page, name: 'Проверка' | 'Свойства' | 'История' | 'Связи' | 'Показатели'): Promise<void> {
  const tab = page.getByTestId('article-panels').getByRole('tab', { name, exact: true });
  await tab.click();
  await expect(tab).toHaveAttribute('aria-selected', 'true');
}
