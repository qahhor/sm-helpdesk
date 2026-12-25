import 'server-only';

// Действия журнала аудита модуля базы знаний: те, что он пишет сам. Их собирает src/audit-registry.ts (решение 0672).
export const HDK_AUDIT_ACTIONS = [
  // Имя автора в комментариях к статьям обезличенной учётной записи снято (веха K3, задача В2; решение 0232).
  'user.comments_anonymized',
  // Проверка ответов сотрудника по чек-листу (план SQ1, решение 0425).
  'qa.material',
  'qa.contract',
  'qa.release',
  // Решения (веха M5): публикация, архив, аудитория, возврат версии, отметка "Текст прочитан", заражённое изображение.
  'solution.published',
  'solution.archived',
  'solution.audience_changed',
  'solution.version_restored',
  'solution.text_read',
  'solution.file_infected',
  'solution.created_from_ticket',
  // Перевод рядом (веха K5, поток А): автор подтвердил машинный перевод; статус "проверен" даёт публикация.
  'kb.translation_confirmed',
  // Привязка решения к сигнатуре ошибки (веха M5, задача 8): с ней решение показывается точным совпадением.
  'solution.signature_bound',
  'solution.signature_unbound',
  // Кандидаты в решения (веха M5c, задачи 9 и 10): возврат отклонённого в очередь, черновик решения, объединение с
  // решением, отклонение с причиной, отметка проверенных находок недоверенного текста. Текста кандидата в журнале нет.
  'solution.untrusted_confirmed',
  'solution.created_from_candidate',
  // Независимая проверка M8c (решение 0134, находка M1): истечение срока и ответ агента на запрос анализа.
  'solution.created_from_code',
  // База знаний (веха K0, задачи 2 и 3; решение 0191): пространства, уровни доступа, разделы, распределение решений по
  // разделам модулей, перенос решения в другое пространство или раздел.
  'kb.space_created',
  'kb.space_updated',
  // База ушла в архив и вернулась (план HDK3, Ж2; решение 0677): код и число статей.
  'kb.space_archived',
  'kb.space_restored',
  'kb.level_changed',
  'kb.member_changed',
  'kb.section_saved',
  'kb.section_moved',
  'kb.section_deleted',
  // Порядок статей в разделе (KB-33, решение 0315): номер статьи, раздел и направление.
  'kb.article_moved',
  'kb.spaces_distributed',
  'solution.space_changed',
  // Смена вида статьи (находка B11 проверки K0, решение 0199): вид regulation делает статью только внутренней.
  'solution.type_changed',
  // Теги базы знаний (веха K0, задача 4; решение 0192): тег создан или переименован, удалён, теги статьи изменены.
  'kb.tag_saved',
  'kb.tag_deleted',
  // Прежний адрес справки добавлен или удалён администратором (план HDK3, Ж2; решение 0676): откуда, куда, счётчик.
  'kb.redirect_added',
  'kb.redirect_deleted',
  'kb.article_tagged',
  // Версии статьи (веха K1, задачи 2 и 3; решения 0202, 0203): правка опубликованной начата, откат к прежней версии,
  // черновик передан другому автору.
  'solution.edit_started',
  'solution.rolled_back',
  'kb.lock_handed_over',
  'kb.lock_force_released',
  // Шаблоны статей (веха K1, задача 5; решение 0205): шаблон создан или изменён, удалён.
  'kb.template_saved',
  'kb.template_deleted',
  // Заметки для сотрудников (веха K1, задача 7; решение 0207): без текста заметки, только длина и автор.
  'kb.staff_note_saved',
  'kb.staff_note_deleted',
  // Повторно используемые блоки (веха K1, задача 6; решение 0206): блок или черновик сохранён, версия опубликована
  // (с числом пересобранных копий), блок в архиве.
  'kb.reusable_saved',
  'kb.reusable_published',
  'kb.reusable_archived',
  // Согласование блока публичной статьи по шагам правила пространства (W15, строка A2.1; решение 0225): отправка на
  // проверку, утверждение шага, возврат автору. Без текста блока и причины возврата.
  'kb.reusable_review_requested',
  'kb.reusable_review_approved',
  'kb.reusable_review_returned',
  'kb.reusable_review_cancelled',
  // Медиатека и снимки (веха K1, задачи 4 и 8; решения 0204, 0208): описание и версия Smartup сохранены (без текста
  // описания), изображение удалено, снимок с находкой заменён размытым.
  'kb.media_saved',
  'kb.media_deleted',
  'kb.ocr_blurred',
  // Согласование (веха K2, задача 2; решение 0210): отправка на проверку, утверждение шага, возврат автору, сброс
  // утверждения, отклонение версии.
  'kb.review_requested',
  'kb.review_approved',
  'kb.review_returned',
  'kb.review_reset',
  'kb.version_rejected',
  // Публикация по правилу (веха K2, задача 4; решение 0212): дата публикации, её отмена и устаревшая основа, срочная
  // правка и её последующая проверка, дата архива и архив по дате.
  'kb.version_scheduled',
  'kb.schedule_cancelled',
  'kb.schedule_stale',
  // План HDK2, К26: связи статьи с экранами Smartup.
  'kb.context_links_changed',
  'kb.urgent_published',
  'kb.follow_up_closed',
  'kb.archive_scheduled',
  'kb.archived_by_date',
  // Актуальность (веха K2, задача 5; решение 0213): подтверждение, пометка "требует проверки", передача управляющим,
  // смена владельца.
  'kb.verified',
  'kb.needs_review_marked',
  'kb.verify_escalated',
  'kb.owner_changed',
  // Массовые действия (веха K2, задача 8; решение 0215): итог массового действия с числами (kb.owner_changed выше).
  'kb.bulk_action',
  // Правило пространства, "открыто AI-сотруднику", срок актуальности и переход уровней ролей на ТЗ 18.5 (веха K2,
  // задача 3; решение 0211): прежнее и новое значение; миграция 0163 пишет итог с числами от системы.
  'kb.policy_changed',
  'kb.ai_visibility_changed',
  'kb.review_period_changed',
  // Отдельная справка пространства (EXT1-4d, решение 0347): прежнее и новое значение адреса и цвета.
  'kb.help_site_changed',
  'kb.role_levels_migrated',
  // Волна W15, строка A1.1 (решения 0221 и 0224): миграция 0170 перевела права на сигнатуры и кандидатов на уровень пространства.
  'kb.source_rights_migrated',
  // Пробелы в знаниях (веха K4, задача 5; решение 0235): смена состояния темы (закрыта, открыта снова, создан черновик).
  'kb.gap_status_changed',
  // Модерация комментариев клиентов к статьям (веха K3, задача В2; KB-60, решение 0232): опубликован, отклонён.
  'kb.comment_published',
  'kb.comment_rejected',
  // Регламенты и статьи в обращении (веха K4, поток Г, задачи 11 и 12; решение 0237): привязка регламента к модулю и
  // типу обращения (сотрудник или перенос памяток системой); пометка "статью нужно исправить" из обращения.
  'kb.regulation_bound',
  'kb.flagged_from_ticket',
  // Глоссарий статей (веха K5, поток Б, задачи 5 и 7; решение 0241): термин сохранён или удалён управляющим, перенос
  // glossary.csv командой kb:glossary-import (одна запись на запуск).
  'kb.glossary_term_saved',
  'kb.glossary_term_deleted',
  'kb.glossary_imported',
  // Черновик статьи с Claude (веха K5, поток Г, задача 11; KB-11, решение 17 плана K5): запрос автора с источником.
  'kb.ai_draft_requested',
  // Проверка качества Claude (веха K5, поток В; решение 14 плана K5): автор принял или отклонил замечание.
  'kb.quality_finding_resolved',
  'kb.export_requested',
  'kb.import_requested',
  'kb.import_started',
  'kb.import_finished',
  'kb.import_interrupted',
  'kb.import_item_processed',
  'kb.media_imported',
  'kb.export_status',
  'kb.release_published',
  'kb.release_draft_saved',
  // Исправление текста опубликованного релиза (план HDK3, Г2).
  'kb.release_text_corrected',
  // База вида "Документация API" (план HDK3, часть В).
  'kb.api_spec_uploaded',
  'kb.api_spec_published',
  // Свой домен сайта базы (план HDK3, Д3).
  'kb.site_domain_changed',
  'kb.site_domain_checked',
] as const;
