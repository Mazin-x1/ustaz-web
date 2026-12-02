-- Run once in the Supabase SQL editor (project ejnmkcifpfwnqylouwmm).
-- The app only talks to these tables through its server with the service key, which bypasses RLS.
-- Turning RLS on blocks everyone else (anon key, signed-in browsers) from reading them directly.
alter table ustaz_users  enable row level security;
alter table ustaz_books  enable row level security;
alter table ustaz_chunks enable row level security;

-- Optional: let a signed-in user read only their own rows if you ever query from the browser.
-- Account owners are stored as 'u' + user id without dashes.
create policy own_chats on ustaz_users for select to authenticated
  using (chat_id like 'u' || replace(auth.uid()::text, '-', '') || '%');
create policy own_books on ustaz_books for select to authenticated
  using (id like 'u' || replace(auth.uid()::text, '-', '') || '%');
create policy own_chunks on ustaz_chunks for select to authenticated
  using (book_id like 'u' || replace(auth.uid()::text, '-', '') || '%');
