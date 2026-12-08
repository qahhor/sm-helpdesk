import pg from 'pg';

// Учебная статья для экрана "Новый заказ" локального Smartup Web. Вызывается только из dev:up после миграций.
// Коды модуля и экрана совпадают с docs/pilot/seed.example.json.
const ARTICLE_ID = '5b6e4fd1-06e5-4d6a-857c-f383ac452323';
const moduleName = { ru: 'Торговля', uz: 'Savdo', en: 'Trade' };
const screen = { code: 'trade.order', name: { ru: 'Заказ', uz: 'Buyurtma', en: 'Order' } };
const translations = [
  ['ru', 'Как заполнить новый заказ', 'Создание заказа в учебном примере Smartup.', 'Выберите клиента и склад, добавьте товар и укажите количество.'],
  ['uz', 'Yangi buyurtmani qanday tõldiriş mumkin', 'Smartup õquv misolida buyurtma yaratiş.', 'Mijoz va omborni tanlang, mahsulotni qõşing va miqdorini kiriting.'],
  ['en', 'How to fill in a new order', 'Create an order in the Smartup training example.', 'Select the customer and warehouse, add an item and enter the quantity.'],
];

export async function prepareWidgetDemo() {
  if (process.env.NODE_ENV === 'production' || !process.env.DATABASE_URL_SUPERUSER) return;
  const connection = new URL(process.env.DATABASE_URL_SUPERUSER);
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(connection.hostname)) return;
  connection.pathname = `/${process.env.HUB_DB_NAME ?? 'hub'}`;
  const db = new pg.Client({ connectionString: connection.href });
  await db.connect();
  try {
    await db.query('begin');
    const created = await db.query(
      `insert into hdk_articles(article_id, audience, type, original_locale, space_id, status)
       select $1, 'clients', 'instruction', 'ru', space_id, 'active' from hdk_spaces where code = 'clients'
       on conflict (article_id) do nothing returning number`, [ARTICLE_ID],
    );
    if (created.rowCount) {
      await db.query(
        `insert into hdr_product_modules(code, name, screens) values ('trade', $1, jsonb_build_array($2::jsonb))
         on conflict (code) do update set screens = hdr_product_modules.screens || excluded.screens
         where not hdr_product_modules.screens @> '[{"code":"trade.order"}]'`,
        [JSON.stringify(moduleName), JSON.stringify(screen)],
      );
      for (const [locale, title, summary, body] of translations) {
        const doc = { version: 1, blocks: [{ type: 'paragraph', attrs: { id: 'demo-order' }, content: [{ type: 'text', text: body }] }] };
        const version = await db.query(
          `insert into hdk_article_versions(article_id, locale, number, title, summary, doc, state)
           values ($1, $2, 1, $3, $4, $5, 'published') returning version_id`, [ARTICLE_ID, locale, title, summary, JSON.stringify(doc)],
        );
        await db.query(
          `insert into hdk_article_translations(article_id, locale, published_version_id, slug, status)
           values ($1, $2, $3, app.kb_slug($4), 'reviewed')`, [ARTICLE_ID, locale, version.rows[0].version_id, title],
        );
        await db.query(
          `insert into hdk_published(article_id, article_number, locale, version_id, type, audience, title, summary, doc, body_text, slug, original_locale, space_id, section_key, section_position)
           select a.article_id, a.number, v.locale, v.version_id, a.type, a.audience, v.title, v.summary, v.doc, app.kb_doc_body_text(v.doc),
                  app.kb_slug(v.title), a.original_locale, a.space_id, a.section_key, a.section_position
             from hdk_articles a join hdk_article_versions v using (article_id) where v.version_id = $1`, [version.rows[0].version_id],
        );
      }
      await db.query("insert into hdk_context_links(article_id, module_code, screen_code, position) values ($1, 'trade', 'trade.order', 0)", [ARTICLE_ID]);
    }
    await db.query('commit');
  } catch (error) {
    await db.query('rollback');
    throw error;
  } finally {
    await db.end();
  }
}
