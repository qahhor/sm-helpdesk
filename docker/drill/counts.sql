-- Число строк каждой таблицы схем public и auth, по алфавиту.
do $$ declare r record; n bigint; begin
  create temp table if not exists drill_counts (name text, n bigint);
  truncate drill_counts;
  for r in select schemaname, tablename from pg_tables where schemaname in ('public','auth') loop
    execute format('select count(*) from %I.%I', r.schemaname, r.tablename) into n;
    insert into drill_counts values (r.schemaname || '.' || r.tablename, n);
  end loop; end $$;
select name || ' ' || n from drill_counts order by name;
