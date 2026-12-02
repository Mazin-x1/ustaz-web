-- Run once in Supabase: SQL Editor -> paste -> Run. Safe to re-run.
create table if not exists ustaz_users (
  chat_id text primary key,
  data jsonb not null default '{}'::jsonb,   -- language, mode, current book, reading position, profile, mastery scores, chat history
  updated_at timestamptz not null default now()
);
create table if not exists ustaz_books (
  id text primary key,
  title text not null,
  pages int not null default 0,
  chunk_count int not null default 0,
  created_at timestamptz not null default now()
);
create table if not exists ustaz_chunks (
  book_id text not null references ustaz_books(id) on delete cascade,
  idx int not null,
  page int not null,
  text text not null,
  primary key (book_id, idx)
);
-- The bot uses the service_role key from the server only. Lock the tables from the public anon key:
alter table ustaz_users enable row level security;
alter table ustaz_books enable row level security;
alter table ustaz_chunks enable row level security;
grant usage on schema public to service_role;
grant all on ustaz_users, ustaz_books, ustaz_chunks to service_role;
