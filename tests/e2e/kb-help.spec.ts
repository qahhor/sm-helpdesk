import { expect, test } from '@playwright/test';
import { CLIENT_STATE, signInAs } from './helpers/client';
import { kbArticle, kbSection, runMark } from './helpers/kb-reader';

// Справка в кабинете /{язык}/help (веха K3, задача Б2; решения 0230, 0231): только после входа, клиент видит публичные
// и клиентские статьи, внутренние и фрагменты для AI никогда; страницы закрыты от индексации; у архивной статьи ссылка
// на замену, если замена клиенту видна.

test.beforeEach(({}, info) => {
  test.skip(info.project.name === 'narrow', 'кабинет клиента проверяется на телефоне и ноутбуке');
});

test('help requires sign-in and returns after it', async ({ page }) => {
  const mark = runMark();
  const section = await kbSection('clients', { ru: `Возвраты ${mark}` });
  const article = await kbArticle({ title: `Возврат поставщику ${mark}`, section, space: 'clients' });
  for (const path of ['/ru/help', `/ru/help/s/${section.ref}`, `/ru/help/a/${article.ref}`]) {
    const response = await page.request.get(path, { maxRedirects: 0 });
    expect(response.status(), path).toBe(307);
    expect(response.headers().location, path).toBe(`/ru/login?next=${encodeURIComponent(path)}`);
  }
  await signInAs(page, 'alisher', { startAt: `/ru/login?next=${encodeURIComponent(`/ru/help/s/${section.ref}`)}` });
  await expect(page).toHaveURL(`/ru/help/s/${section.ref}`);
  await expect(page.getByRole('heading', { level: 1, name: `Возвраты ${mark}` })).toBeVisible();
});

test.describe('signed-in client', () => {
  test.use({ storageState: CLIENT_STATE });

  test('client sees public and client articles, never internal', async ({ page }) => {
    const mark = runMark();
    const section = await kbSection('help', { ru: `Склад кабинета ${mark}` });
    const open = await kbArticle({ title: `Открытая статья ${mark}`, section });
    const mine = await kbArticle({ title: `Клиентская статья ${mark}`, section, audience: 'clients' });
    const internal = await kbArticle({ title: `Внутренняя памятка ${mark}`, section, audience: 'internal' });
    const fragment = await kbArticle({ title: `Фрагмент для AI ${mark}`, section, audience: 'clients', type: 'ai_fragment' });

    await page.goto('/ru/help');
    await expect(page.getByRole('heading', { level: 1, name: 'Справка' })).toBeVisible();
    const card = page.getByTestId('reader-sections').getByRole('link', { name: new RegExp(`Склад кабинета ${mark}`) });
    await expect(card).toContainText('2 статьи');
    await card.click();

    await expect(page).toHaveURL(`/ru/help/s/${section.ref}`);
    const list = page.getByTestId('reader-articles');
    await expect(list.getByRole('link')).toHaveCount(2);
    await expect(list.getByRole('link', { name: new RegExp(open.title) })).toHaveAttribute('href', `/ru/help/a/${open.ref}`);
    await expect(list.getByRole('link', { name: new RegExp(mine.title) })).toHaveAttribute('href', `/ru/help/a/${mine.ref}`);
    await expect(page.getByRole('main')).not.toContainText(internal.title);
    await expect(page.getByRole('main')).not.toContainText(fragment.title);
    // EXT1-4b (решение 0345): статьи раздела карточками, на телефоне одна колонка, шире две.
    await expect(list).toHaveAttribute('data-layout', 'cards');
    const [first, second] = [await list.getByRole('listitem').nth(0).boundingBox(), await list.getByRole('listitem').nth(1).boundingBox()];
    if ((page.viewportSize()?.width ?? 0) >= 600) expect(Math.abs(first!.y - second!.y)).toBeLessThan(2);
    else expect(second!.y).toBeGreaterThan(first!.y + first!.height - 1);

    await list.getByRole('link', { name: new RegExp(mine.title) }).click();
    await expect(page.getByRole('heading', { level: 1, name: mine.title })).toBeVisible();
    await expect(page.getByTestId('reader-breadcrumbs').getByRole('link', { name: `Склад кабинета ${mark}` })).toHaveAttribute('href', `/ru/help/s/${section.ref}`);
    await expect(page.getByTestId('reader-related-list').getByRole('link', { name: new RegExp(open.title) })).toBeVisible();
    await expect(page.getByTestId('reader-related')).not.toContainText(internal.title);

    for (const hidden of [internal, fragment]) {
      const response = await page.request.get(`/ru/help/a/${hidden.ref}`, { maxRedirects: 0 });
      expect(response.status(), hidden.title).toBe(404);
      expect(await response.text(), hidden.title).not.toContain(hidden.title);
    }
  });

  test('help pages carry noindex', async ({ page }) => {
    const mark = runMark();
    const section = await kbSection('clients', { ru: `Индексация ${mark}` });
    const article = await kbArticle({ title: `Статья кабинета ${mark}`, section, space: 'clients' });
    for (const path of ['/ru/help', `/ru/help/s/${section.ref}`, `/ru/help/a/${article.ref}`]) {
      await page.goto(path);
      await expect(page.locator('meta[name="robots"]'), path).toHaveAttribute('content', /noindex/);
    }
  });

  test('archived article shows the replacement link when it is visible', async ({ page }) => {
    const mark = runMark();
    const section = await kbSection('clients', { ru: `Архив ${mark}` });
    const replacement = await kbArticle({ title: `Новая инструкция ${mark}`, section, space: 'clients' });
    const hidden = await kbArticle({ title: `Внутренняя замена ${mark}`, section: await kbSection('internal', { ru: `Внутреннее ${mark}` }), space: 'internal' });
    const archived = await kbArticle({ title: `Старая инструкция ${mark}`, section, space: 'clients', archived: { replacedBy: replacement } });
    const orphan = await kbArticle({ title: `Снятая статья ${mark}`, section, space: 'clients', archived: { replacedBy: hidden } });

    await page.goto(`/ru/help/a/${archived.ref}`);
    await expect(page.getByTestId('solution-archived')).toContainText('Решение больше не действует');
    const link = page.getByTestId('solution-replacement').getByRole('link', { name: replacement.title });
    await expect(link).toHaveAttribute('href', `/ru/help/a/${replacement.ref}`);
    await link.click();
    await expect(page.getByRole('heading', { level: 1, name: replacement.title })).toBeVisible();

    // Замена, которую клиент не видит, не показывается и не выдаёт свой заголовок.
    await page.goto(`/ru/help/a/${orphan.ref}`);
    await expect(page.getByTestId('solution-archived')).toBeVisible();
    await expect(page.getByTestId('solution-replacement')).toHaveCount(0);
    await expect(page.getByRole('main')).not.toContainText(hidden.title);
  });
});
