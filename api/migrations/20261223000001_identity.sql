-- GoTrue owns credential changes. Revoke Bluelearn sessions in the same
-- transaction, even if the client disconnects or a link opens outside the app.
create function api.revoke_on_credential_change() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update api.sessions set revoked_at = now()
   where user_id = new.id and revoked_at is null;
  return new;
end;
$$;

revoke all on function api.revoke_on_credential_change() from public;
create trigger revoke_bluelearn_sessions
  after update of encrypted_password, email, email_confirmed_at, deleted_at on auth.users
  for each row when (
    old.encrypted_password is distinct from new.encrypted_password
    or old.email is distinct from new.email
    or old.email_confirmed_at is distinct from new.email_confirmed_at
    or old.deleted_at is distinct from new.deleted_at
  ) execute function api.revoke_on_credential_change();

-- handle_new_user can silently suffix a duplicate username. A racing signup
-- must instead roll back before GoTrue sends the confirmation email.
create function api.check_signup_username() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.profiles
                  where id = new.id and username = new.raw_user_meta_data ->> 'username') then
    raise unique_violation using message = 'Username unavailable';
  end if;
  return new;
end;
$$;

revoke all on function api.check_signup_username() from public;
-- PostgreSQL runs this after on_auth_user_created, in trigger name order.
create trigger verify_bluelearn_signup
  after insert on auth.users for each row
  when (new.raw_user_meta_data ->> 'accepted_policies' = 'true')
  execute function api.check_signup_username();
