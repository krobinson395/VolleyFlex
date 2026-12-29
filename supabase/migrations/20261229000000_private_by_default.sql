-- QUAL-3: nothing in the public schema can be reached through the API until a
-- migration grants access on purpose. Hosted Supabase projects may grant access
-- to new tables and functions automatically, so this can't rely on the setting
-- in config.jsonc, which only affects local databases.
alter default privileges for role postgres in schema public
  revoke all on tables from anon, authenticated, service_role;
alter default privileges for role postgres in schema public
  revoke all on sequences from anon, authenticated, service_role;
alter default privileges for role postgres in schema public
  revoke all on functions from anon, authenticated, service_role;

-- Postgres itself lets everyone run new functions. That default isn't tied to a
-- schema, so it can only be removed for all of them.
alter default privileges for role postgres
  revoke execute on functions from public;
