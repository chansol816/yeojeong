create table trips (user_id uuid primary key references auth.users on delete cascade, data jsonb not null);
alter table trips enable row level security;
grant select, insert, update, delete on trips to authenticated;
create policy "own trip" on trips for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
