-- "supabase db push" stops when the database names a migration that the branch
-- does not have. Next starts a history of its own, and the old one stays beside
-- it. The new list names the first migration, so nothing runs it again.
do $$
begin
  alter table supabase_migrations.schema_migrations rename to first_site_migrations;

  if to_regclass('supabase_migrations.next_migrations') is not null then
    alter table supabase_migrations.next_migrations rename to schema_migrations;
  else
    create table supabase_migrations.schema_migrations
      (like supabase_migrations.first_site_migrations including all);
    insert into supabase_migrations.schema_migrations (version, name)
      values ('20261224000000', 'create_application');
  end if;
end;
$$;
