-- Only for local databases, which run this after the migrations. Never run it on the
-- hosted database, because it lifts the limit that stops one person from filling it.
-- The browser tests start hundreds of sessions, which is far more than 200 an hour.
update public.pickup_settings set max_new_sessions_per_hour = 1000000;
