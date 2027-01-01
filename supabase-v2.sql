-- ============================================================================
-- 여정 v2 — 추가 테이블 "제안용 초안" (아직 실행하지 않았습니다)
--   · 기존 trips 테이블/정책은 그대로 두고, 아래 내용은 사용자가 검토 후
--     Supabase SQL Editor에서 직접 실행해 주세요.
--   · v2 1단계 앱은 이 SQL 없이도 동작합니다.
--     (인기 검색은 브라우저 localStorage, 공유 일정은 URL 해시 #share= 사용)
-- ============================================================================


-- ─────────────────────────────────────────────────────────────────────────────
-- 1) 인기 검색 카운트: place_stats
--    검색어(동·구·시)별 검색 횟수를 쌓아 "요즘 인기 검색" 순위를 만드는 용도.
--    앱에서 검색할 때마다 rpc('bump_place_stat', { p_query }) 를 호출하면 됩니다.
-- ─────────────────────────────────────────────────────────────────────────────
create table if not exists public.place_stats (
  query text primary key,                       -- 정규화된 검색어 (예: '성수동', '부산 해운대')
  search_count integer not null default 0,      -- 누적 검색 횟수
  last_searched_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

alter table public.place_stats enable row level security;

-- 누구나(비로그인 포함) 읽을 수만 있고, 쓰기는 아래 RPC 함수로만 가능
drop policy if exists "place_stats read" on public.place_stats;
create policy "place_stats read" on public.place_stats for select using (true);
revoke insert, update, delete on public.place_stats from anon, authenticated;
grant select on public.place_stats to anon, authenticated;

-- 검색 카운트 +1 (정의자 권한 함수: 클라이언트가 임의로 큰 값을 넣지 못하게 p_delta는 1로 고정)
create or replace function public.bump_place_stat(p_query text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  q text := btrim(regexp_replace(coalesce(p_query, ''), '\s+', ' ', 'g'));
begin
  if length(q) = 0 or length(q) > 40 then
    return;
  end if;
  insert into public.place_stats (query, search_count)
  values (q, 1)
  on conflict (query) do update
    set search_count = public.place_stats.search_count + 1,
        last_searched_at = now();
end;
$$;

grant execute on function public.bump_place_stat(text) to anon, authenticated;

-- 인기 검색어 상위 20개 조회용 뷰
create or replace view public.popular_searches as
  select query, search_count, last_searched_at
  from public.place_stats
  order by search_count desc, last_searched_at desc
  limit 20;

grant select on public.popular_searches to anon, authenticated;


-- ─────────────────────────────────────────────────────────────────────────────
-- 2) 친구 추가: friends  (+ 프로필: profiles)  — v2 2단계 설계안
--    · profiles: 친구 검색/초대에 쓰는 최소 표시 정보(핸들·이름)만 저장
--    · friends : 요청(pending) → 수락(accepted) / 차단(blocked)
-- ─────────────────────────────────────────────────────────────────────────────
create table if not exists public.profiles (
  user_id uuid primary key references auth.users on delete cascade,
  handle text unique,                           -- 예: '@chansol' (검색·초대용)
  display_name text,
  avatar_url text,
  created_at timestamptz not null default now()
);

alter table public.profiles enable row level security;

drop policy if exists "profiles read" on public.profiles;
create policy "profiles read" on public.profiles for select to authenticated using (true);
drop policy if exists "profiles own write" on public.profiles;
create policy "profiles own write" on public.profiles for all to authenticated
  using (auth.uid() = user_id) with check (auth.uid() = user_id);
grant select, insert, update, delete on public.profiles to authenticated;

create table if not exists public.friends (
  id uuid primary key default gen_random_uuid(),
  requester_id uuid not null references auth.users on delete cascade,   -- 친구 요청 보낸 사람
  addressee_id uuid not null references auth.users on delete cascade,   -- 요청 받는 사람
  status text not null default 'pending'
    check (status in ('pending', 'accepted', 'blocked')),
  created_at timestamptz not null default now(),
  responded_at timestamptz,
  unique (requester_id, addressee_id),
  check (requester_id <> addressee_id)
);

create index if not exists friends_addressee_idx on public.friends (addressee_id, status);
create index if not exists friends_requester_idx on public.friends (requester_id, status);

alter table public.friends enable row level security;

-- 내가 보낸 요청이거나 내가 받은 요청만 조회/수정 가능
drop policy if exists "friends read own" on public.friends;
create policy "friends read own" on public.friends for select to authenticated
  using (auth.uid() in (requester_id, addressee_id));

drop policy if exists "friends send request" on public.friends;
create policy "friends send request" on public.friends for insert to authenticated
  with check (auth.uid() = requester_id and status = 'pending');

drop policy if exists "friends respond" on public.friends;
create policy "friends respond" on public.friends for update to authenticated
  using (auth.uid() = addressee_id)
  with check (auth.uid() = addressee_id and status in ('accepted', 'blocked'));

drop policy if exists "friends delete own" on public.friends;
create policy "friends delete own" on public.friends for delete to authenticated
  using (auth.uid() in (requester_id, addressee_id));

grant select, insert, update, delete on public.friends to authenticated;

-- 내 친구 목록(수락된 친구만) 편하게 보기
create or replace view public.my_friends as
  select
    f.id,
    auth.uid() as user_id,
    case when f.requester_id = auth.uid() then f.addressee_id else f.requester_id end as friend_id,
    f.status,
    f.created_at,
    f.responded_at
  from public.friends f
  where f.status = 'accepted'
    and auth.uid() in (f.requester_id, f.addressee_id);
grant select on public.my_friends to authenticated;


-- ─────────────────────────────────────────────────────────────────────────────
-- 3) (선택) 공유 일정 서버 저장: shared_trips — 1단계는 URL 해시 공유로 충분
--    긴 코스를 짧은 링크(slug)로 공유하고 조회수를 보고 싶을 때 사용
-- ─────────────────────────────────────────────────────────────────────────────
create table if not exists public.shared_trips (
  slug text primary key,                        -- 예: 'yeojeong-a1b2c3'
  owner_id uuid references auth.users on delete set null,
  title text,
  payload jsonb not null,                       -- 공유 페이로드 (region, plan, trip, check)
  views integer not null default 0,
  created_at timestamptz not null default now()
);

alter table public.shared_trips enable row level security;

drop policy if exists "shared_trips read" on public.shared_trips;
create policy "shared_trips read" on public.shared_trips for select using (true);
drop policy if exists "shared_trips insert own" on public.shared_trips;
create policy "shared_trips insert own" on public.shared_trips for insert to authenticated
  with check (auth.uid() = owner_id);
drop policy if exists "shared_trips update own" on public.shared_trips;
create policy "shared_trips update own" on public.shared_trips for update to authenticated
  using (auth.uid() = owner_id) with check (auth.uid() = owner_id);
drop policy if exists "shared_trips delete own" on public.shared_trips;
create policy "shared_trips delete own" on public.shared_trips for delete to authenticated
  using (auth.uid() = owner_id);

grant select on public.shared_trips to anon, authenticated;
grant insert, update, delete on public.shared_trips to authenticated;

create or replace function public.bump_shared_trip_view(p_slug text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.shared_trips set views = views + 1 where slug = p_slug;
end;
$$;
grant execute on function public.bump_shared_trip_view(text) to anon, authenticated;
