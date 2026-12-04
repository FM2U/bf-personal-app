-- BF Personal App: update for emails sent from Gmail (push L, 2026-12-04). For the NEW database
-- (bf-personal-app-final) that already has SETUP_NEW_DATABASE.sql and the updates B to K run. SQL Editor, New query,
-- paste this whole file, Run. Safe to run twice.
--
-- What it changes (Bram, 2026-12-04; claude/2026-12-04-report-counts-release-2-build-plan.md):
--   Emails, calls and meetings (communications): a mark for an email brought in from Gmail's Sent mail, and a rule
--   that the same Gmail message is saved only once per person, so two reads at the same moment never save it twice.
--   The Google connection (google_connections): when Gmail's Sent mail was last read.
--   No row changes. Nothing is deleted. The new mark starts as "no" on every row; the new time starts empty.
--
-- The last statement is a check. Expected result: one row, push_l_ready = true.

do $$
begin
  -- Stops here, changing nothing, on the old database, on an empty one, or before the push K update.
  if to_regclass('public.contacts') is null then
    raise exception 'This database does not have the app''s tables yet. Run SETUP_NEW_DATABASE.sql first. Nothing was changed.';
  end if;
  if to_regclass('public.tasks') is not null
     or exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'partner_reports' and column_name = 'partner_id') then
    raise exception 'This is the old database. Run this file only in the new project (bf-personal-app-final). Nothing was changed.';
  end if;
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'communications' and column_name = 'calendar_event_id') then
    raise exception 'Run UPDATE_PREVIEW_PUSH_K.sql first (and the updates before it), then this file. Nothing was changed.';
  end if;

  alter table public.communications add column if not exists sent_from_gmail boolean not null default false;
  alter table public.google_connections add column if not exists sent_checked_at timestamp with time zone;
  -- One row per Gmail message and person, among the emails brought in from Gmail only (emails written in the app are
  -- not touched by this rule).
  create unique index if not exists communications_sent_gmail_key on public.communications using btree (owner_id, gmail_message_id, contact_id) where (sent_from_gmail and gmail_message_id is not null);
end;
$$;

select ((select count(*) from information_schema.columns where table_schema = 'public' and ((table_name = 'communications' and column_name = 'sent_from_gmail') or (table_name = 'google_connections' and column_name = 'sent_checked_at'))) = 2
        and exists (select 1 from pg_indexes where schemaname = 'public' and indexname = 'communications_sent_gmail_key')) as push_l_ready;
