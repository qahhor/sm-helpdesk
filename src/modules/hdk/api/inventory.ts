import 'server-only';
import { sql } from 'drizzle-orm';
import { KB_LEVELS } from '../pref';

const manager = sql`cardinality(app.kb_spaces(${KB_LEVELS.manager}))>0`;
const article = sql`a.status='active' and app.kb_level(a.space_id)>=${KB_LEVELS.author}`;
const editable = sql`(a.owner_id=app.user_uuid() or app.kb_level(a.space_id)>=${KB_LEVELS.publisher})`;
const related = sql`select jsonb_agg(jsonb_build_array(p.version_id,p.locale,p.audience,p.product_version) order by p.locale) from hdk_published p where p.article_id=a.article_id`;

// Список для разбора. Черновик или публикация вне области доступа не означают, что файл можно удалить.
export const unlinkedSources = {
  files: sql`select f.file_id id,'№'||a.number::text label,a.number::text dest
    from hdk_article_files f join hdk_articles a using(article_id) where ${article}
      and not exists(select from hdk_published p where p.article_id=a.article_id and f.file_id=any(p.file_ids))`,
  images: sql`select m.media_id id,m.product_version label,null::text dest from hdk_media m
    where m.replaced_by is null and app.kb_level(m.space_id)>=${KB_LEVELS.author}
    and not exists(select from hdk_media_usages u join hdk_published p using(version_id)
      where u.media_id=m.media_id and app.kb_level(p.space_id)>=${KB_LEVELS.author})`,
};

// Содержимое участвует только в отпечатке внутри PostgreSQL. В ответе нет текста документа или адреса ссылки.
export const hdkInventory = {
  glossary: sql`select term_id id,terms->>'ru' label,null::text dest,null::text lang,null::uuid owner,
    nullif(btrim(terms->>'ru'),'') is null or nullif(btrim(terms->>'uz'),'') is null or nullif(btrim(terms->>'en'),'') is null gap,
    null::int impact,${manager} editable,null::text signal,jsonb_build_array(terms,allowed,forbidden,note) revision
    from hdk_glossary_terms`,
  templates: sql`select template_id id,name label,template_id::text dest,locale lang,null::uuid owner,
    btrim(name)='' or doc='{}'::jsonb gap,null::int impact,${manager} editable,null::text signal,
    jsonb_build_array(name,type,locale,doc) revision from hdk_templates`,
  blocks: sql`select b.block_id id,b.name label,b.block_id::text dest,b.original_locale lang,null::uuid owner,
    v.docs is null gap,u.impact,app.kb_level(b.space_id)>=${KB_LEVELS.publisher} editable,null::text signal,
    jsonb_build_array(b.name,b.audience,b.original_locale,v.docs,u.scope) revision
    from hdk_reusable_blocks b
    cross join lateral (select jsonb_agg(jsonb_build_array(version_id,locale,doc) order by locale) docs
      from hdk_reusable_block_versions where block_id=b.block_id and state='published') v
    cross join lateral (select count(distinct p.article_id)::int impact,
      jsonb_agg(jsonb_build_array(p.article_id,p.locale,p.audience) order by p.article_id,p.locale) scope
      from hdk_reusable_block_usages u join hdk_published p using(version_id)
      where u.block_id=b.block_id and app.kb_level(p.space_id)>=${KB_LEVELS.author}) u
    where b.status='active' and app.kb_level(b.space_id)>=${KB_LEVELS.author}`,
  files: sql`select f.file_id id,'№'||a.number::text label,a.number::text dest,null::text lang,a.owner_id owner,
    f.scan_status<>'clean' gap,1 impact,${editable} editable,null::text signal,
    jsonb_build_array(f.sha256,f.file_name,f.scan_status,(${related})) revision
    from hdk_article_files f join hdk_articles a using(article_id) where ${article}
      and exists(select from hdk_published p where p.article_id=a.article_id and f.file_id=any(p.file_ids))`,
  images: sql`select m.media_id id,coalesce(m.product_version,'') label,null::text dest,null::text lang,null::uuid owner,
    m.scan_status<>'clean' or nullif(btrim(m.product_version),'') is null or u.missing gap,
    u.impact,app.kb_level(m.space_id)>=${KB_LEVELS.publisher} editable,null::text signal,
    jsonb_build_array(m.sha256,m.scan_status,m.alt,m.product_version,m.audience,u.scope) revision
    from hdk_media m cross join lateral (
      select count(distinct p.article_id)::int impact,bool_or(coalesce(btrim(m.alt->>u.locale),'')='') missing,
        jsonb_agg(jsonb_build_array(p.article_id,p.locale,p.audience,p.product_version) order by p.article_id,p.locale) scope
      from hdk_media_usages u join hdk_published p using(version_id)
      where u.media_id=m.media_id and app.kb_level(p.space_id)>=${KB_LEVELS.author}
    ) u where u.impact>0 and app.kb_level(m.space_id)>=${KB_LEVELS.author}`,
  links: sql`select l.check_id id,'№'||a.number::text label,a.number::text dest,l.locale lang,a.owner_id owner,
    l.state in ('broken','blocked','unreachable','skipped') gap,1 impact,${editable} editable,l.state signal,
    jsonb_build_array(l.version_id,l.block_id,l.url,l.kind,l.state,l.http_status,l.location_host,p.audience) revision
    from hdk_link_checks l join hdk_articles a using(article_id)
      join hdk_published p on p.version_id=l.version_id and p.article_id=a.article_id where ${article}`,
  context: sql`select l.link_id id,concat_ws(' / ',l.module_code,l.screen_code) label,a.number::text dest,null::text lang,a.owner_id owner,
    p.docs is null gap,case when p.docs is null then 0 else 1 end impact,${editable} editable,null::text signal,
    jsonb_build_array(l.module_code,l.screen_code,l.position,p.docs) revision
    from hdk_context_links l join hdk_articles a using(article_id)
    cross join lateral (select (${related}) docs) p where ${article}`,
};
