-- Q-Flow 시험실관리 (2027년 이후). 기존 주간업무 테이블은 변경하지 않습니다.
-- 이 파일을 먼저 SQL Editor에서 실행하고, 별도로 전달하는 비공개 초기자료 SQL을 실행하세요.

create table if not exists public.lab_people (
  id uuid primary key default gen_random_uuid(),
  source_code text unique,
  name text not null check (char_length(name) between 1 and 60),
  team text not null default '',
  job_role text not null default '시험자',
  level integer check (level between 1 and 4),
  employment text not null default '재직' check (employment in ('재직','휴직','퇴사','전배','입사예정')),
  daily_allowed boolean not null default false,
  equipment_allowed boolean not null default false,
  group_allowed boolean not null default false,
  join_month text,
  start_date date,
  end_date date,
  notes text not null default '',
  created_at timestamptz not null default now()
);

create table if not exists public.lab_years (
  year integer primary key check (year >= 2027),
  is_published boolean not null default false,
  published_at timestamptz,
  history_reset_at timestamptz
);
insert into public.lab_years(year) values (2027) on conflict (year) do nothing;

create table if not exists public.lab_duties (
  id uuid primary key default gen_random_uuid(),
  year integer not null check (year >= 2027),
  code text not null,
  kind text not null check (kind in ('daily','equipment','pipette','fixed','group')),
  category text not null default '',
  area text not null default '',
  title text not null,
  frequency text not null default '',
  detail text not null default '',
  slots integer not null default 1 check (slots between 1 and 30),
  min_level integer check (min_level between 1 and 4),
  weight numeric(7,2) not null default 1 check (weight between 0 and 100),
  allowed_teams text not null default '',
  fixed_only boolean not null default false,
  active boolean not null default true,
  unique (year, code)
);

create table if not exists public.lab_assignments (
  id uuid primary key default gen_random_uuid(),
  duty_id uuid not null references public.lab_duties(id) on delete restrict,
  slot integer not null check (slot between 1 and 30),
  assignment_role text not null check (assignment_role in ('primary','deputy','member','backup')),
  person_id uuid not null references public.lab_people(id) on delete restrict,
  updated_at timestamptz not null default now(),
  unique (duty_id, assignment_role, slot)
);
create index if not exists lab_assignments_person_idx on public.lab_assignments(person_id);

create table if not exists public.lab_assignment_events (
  id bigint generated always as identity primary key,
  duty_id uuid not null references public.lab_duties(id) on delete restrict,
  assignment_role text not null,
  slot integer not null,
  from_person_id uuid references public.lab_people(id) on delete restrict,
  to_person_id uuid references public.lab_people(id) on delete restrict,
  effective_date date not null,
  reason text not null,
  changed_by uuid references public.profiles(id) on delete set null,
  changed_at timestamptz not null default now()
);
create index if not exists lab_assignment_events_date_idx on public.lab_assignment_events(changed_at desc);

create or replace function public.lab_mark_review_needed()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_table_name = 'lab_people' then
    update public.lab_years set is_published = false, published_at = null where is_published;
  elsif tg_table_name = 'lab_duties' then
    update public.lab_years set is_published = false, published_at = null
      where year = new.year and is_published;
  end if;
  return new;
end;
$$;
drop trigger if exists lab_people_review on public.lab_people;
create trigger lab_people_review after insert or update on public.lab_people
  for each row execute function public.lab_mark_review_needed();
drop trigger if exists lab_duties_review on public.lab_duties;
create trigger lab_duties_review after insert or update on public.lab_duties
  for each row execute function public.lab_mark_review_needed();

alter table public.lab_people enable row level security;
alter table public.lab_years enable row level security;
alter table public.lab_duties enable row level security;
alter table public.lab_assignments enable row level security;
alter table public.lab_assignment_events enable row level security;

drop policy if exists lab_people_read on public.lab_people;
create policy lab_people_read on public.lab_people for select to authenticated using (public.is_active_user());
drop policy if exists lab_years_read on public.lab_years;
create policy lab_years_read on public.lab_years for select to authenticated using (public.is_active_user());
drop policy if exists lab_years_admin_update on public.lab_years;
create policy lab_years_admin_update on public.lab_years for update to authenticated using (public.is_admin()) with check (public.is_admin());
drop policy if exists lab_people_admin_insert on public.lab_people;
create policy lab_people_admin_insert on public.lab_people for insert to authenticated with check (public.is_admin());
drop policy if exists lab_people_admin_update on public.lab_people;
create policy lab_people_admin_update on public.lab_people for update to authenticated using (public.is_admin()) with check (public.is_admin());
drop policy if exists lab_duties_read on public.lab_duties;
create policy lab_duties_read on public.lab_duties for select to authenticated using (public.is_active_user());
drop policy if exists lab_duties_admin_insert on public.lab_duties;
create policy lab_duties_admin_insert on public.lab_duties for insert to authenticated with check (public.is_admin());
drop policy if exists lab_duties_admin_update on public.lab_duties;
create policy lab_duties_admin_update on public.lab_duties for update to authenticated using (public.is_admin()) with check (public.is_admin());
drop policy if exists lab_assignments_read on public.lab_assignments;
create policy lab_assignments_read on public.lab_assignments for select to authenticated using (public.is_active_user());
drop policy if exists lab_events_read on public.lab_assignment_events;
create policy lab_events_read on public.lab_assignment_events for select to authenticated using (public.is_active_user());

revoke all on public.lab_people, public.lab_years, public.lab_duties, public.lab_assignments, public.lab_assignment_events from anon;
grant select, insert, update on public.lab_people, public.lab_duties to authenticated;
grant select, update on public.lab_years to authenticated;
grant select on public.lab_assignments, public.lab_assignment_events to authenticated;

-- 모든 배정 변경은 이 함수를 통해서만 수행하며 이력은 같은 트랜잭션에 저장합니다.
create or replace function public.lab_set_assignment(
  p_duty_id uuid, p_slot integer, p_role text, p_person_id uuid,
  p_reason text, p_effective_date date
) returns void language plpgsql security definer set search_path = public as $$
declare
  d public.lab_duties%rowtype;
  p public.lab_people%rowtype;
  previous_id uuid;
  n integer;
begin
  if not public.is_admin() then raise exception '관리자만 배정을 변경할 수 있습니다'; end if;
  if length(btrim(coalesce(p_reason,''))) < 2 then raise exception '변경 사유를 입력해 주세요'; end if;
  select * into d from public.lab_duties where id = p_duty_id and active for update;
  if not found then raise exception '업무를 찾지 못했습니다'; end if;
  if p_effective_date is null or extract(year from p_effective_date)::integer <> d.year then
    raise exception '적용일은 해당 운영 연도여야 합니다';
  end if;
  if p_slot < 1 or p_slot > d.slots then raise exception '담당자 순번이 업무의 필요 인원을 초과했습니다'; end if;
  if (d.kind = 'equipment' and p_role not in ('primary', 'deputy'))
    or (d.kind = 'group' and p_role <> 'member')
    or (d.kind not in ('equipment', 'group') and p_role <> 'primary') then
    raise exception '업무 유형에 맞지 않는 배정 역할입니다';
  end if;
  select person_id into previous_id from public.lab_assignments
    where duty_id = p_duty_id and slot = p_slot and assignment_role = p_role for update;
  if previous_id is not distinct from p_person_id then return; end if;
  if p_person_id is not null then
    select * into p from public.lab_people where id = p_person_id for update;
    if not found or p.employment <> '재직' then raise exception '재직 중인 인원만 배정할 수 있습니다'; end if;
    if (p.start_date is not null and p.start_date > p_effective_date)
      or (p.end_date is not null and p.end_date < p_effective_date) then
      raise exception '배정 적용일과 재직 기간을 확인해 주세요';
    end if;
    if exists (select 1 from public.lab_assignments a where a.duty_id = d.id and a.person_id = p.id
      and (a.slot <> p_slot or a.assignment_role <> p_role)) then
      raise exception '같은 업무에 중복 배정할 수 없습니다';
    end if;
    if d.kind = 'equipment' then
      if p_role = 'primary' then
        if position('SME' in p.job_role) = 0 then raise exception '정 담당은 SME만 지정할 수 있습니다'; end if;
        if (p.team like '%미생물%') <> (d.area like '%미생물%' and d.allowed_teams like '%미생물%') then
          raise exception '미생물실 장비는 미생물팀 SME만, 일반 장비는 일반 QC SME만 지정할 수 있습니다'; end if;
      elsif not p.equipment_allowed
        or (d.min_level is not null and coalesce(p.level,0) < d.min_level)
        or p.team like '%컴플라이언스%'
        or (d.area like '%미생물%' and d.allowed_teams like '%미생물%' and p.team not like '%미생물%')
        or (not (d.area like '%미생물%' and d.allowed_teams like '%미생물%')
          and (p.team like '%미생물%' or position('SME' in p.job_role) > 0)) then
        raise exception '기기 부 담당의 소속·Level·참여 허용을 확인해 주세요';
      end if;
      if p_role = 'deputy' and d.allowed_teams <> '' and not (
        p.team = any(string_to_array(replace(d.allowed_teams,' ',''),','))
        or (position('제품분석팀' in d.allowed_teams) > 0 and p.team like '제품분석%팀')
        or (position('미생물' in d.allowed_teams) > 0 and p.team like '%미생물%')
      ) then raise exception '기기 부 담당의 허용 소속을 확인해 주세요'; end if;
    elsif d.kind = 'daily' then
      if p.team like '%미생물%' then
        if d.area not like '%미생물%' or d.allowed_teams not like '%미생물%'
          or (not d.fixed_only and not p.daily_allowed) then
          raise exception '미생물팀은 미생물실 전용 일일업무만 배정할 수 있습니다'; end if;
      elsif d.area like '%미생물%' and d.allowed_teams like '%미생물%' then
        raise exception '미생물실 전용 일일업무는 미생물팀만 배정할 수 있습니다';
      elsif p.team like '%컴플라이언스%' then
        if d.area not like '%3층%' or d.area not like '%사무실%' or d.category not like '%청소%' then
          raise exception '컴플라이언스팀은 3층 청소 업무만 배정할 수 있습니다'; end if;
      elsif not d.fixed_only and (not p.daily_allowed or position('SME' in p.job_role) > 0 or p.job_role like '%팀장%') then
        raise exception '일일 참여 허용 여부를 확인해 주세요';
      end if;
      if d.category = '청소/정리' and exists (
        select 1 from public.lab_assignments a join public.lab_duties x on x.id = a.duty_id
        where a.person_id = p.id and x.year = d.year and x.kind = 'daily'
          and x.active and x.category = '기기점검' and x.id <> d.id
      ) then raise exception '아침 기기점검과 청소는 함께 배정할 수 없습니다'; end if;
      if d.category = '기기점검' and exists (
        select 1 from public.lab_assignments a join public.lab_duties x on x.id = a.duty_id
        where a.person_id = p.id and x.year = d.year and x.kind = 'daily'
          and x.active and x.category = '청소/정리' and x.id <> d.id
      ) then raise exception '아침 청소와 기기점검은 함께 배정할 수 없습니다'; end if;
    elsif d.kind = 'group' then
      if not p.group_allowed or p.team like '%미생물%' or p.team like '%컴플라이언스%'
        or position('SME' in p.job_role) > 0 or p.job_role like '%팀장%' then
        raise exception '조별 참여 허용 여부를 확인해 주세요'; end if;
      if exists (select 1 from public.lab_assignments a join public.lab_duties x on x.id = a.duty_id
        where a.person_id = p.id and x.year = d.year and x.kind = 'group' and x.id <> d.id) then
        raise exception '한 해에 두 조에 소속될 수 없습니다'; end if;
    elsif d.kind = 'pipette' then
      if d.category = '일반QC' then
        if not p.equipment_allowed or coalesce(p.level,0) < 3 or p.team like '%미생물%'
          or p.team like '%컴플라이언스%' or position('SME' in p.job_role) > 0 then
          raise exception '일반 QC 피펫은 Level 3 이상 적격 시험자만 가능합니다'; end if;
        select count(*) into n from public.lab_assignments a join public.lab_duties x on x.id = a.duty_id
          where a.person_id = p.id and x.year = d.year and x.kind = 'pipette'
            and x.category = '일반QC' and x.id <> d.id;
        if n >= 2 then raise exception '일반 QC 피펫은 1인당 최대 2대입니다'; end if;
      elsif p.team not like '%미생물%' then
        raise exception '미생물 피펫은 해당 팀에서 지정해 주세요';
      end if;
    elsif d.kind = 'fixed' and p.team like '%컴플라이언스%'
      and not (d.fixed_only and p.team = any(string_to_array(replace(d.allowed_teams,' ',''),','))) then
      raise exception '컴플라이언스팀 고정업무는 대상 소속에 명시된 경우만 배정할 수 있습니다';
    end if;
  end if;
  if p_person_id is null then
    delete from public.lab_assignments where duty_id = p_duty_id and slot = p_slot and assignment_role = p_role;
  else
    insert into public.lab_assignments(duty_id, slot, assignment_role, person_id)
    values (p_duty_id, p_slot, p_role, p_person_id)
    on conflict(duty_id, assignment_role, slot) do update
      set person_id = excluded.person_id, updated_at = now();
  end if;
  insert into public.lab_assignment_events(duty_id, assignment_role, slot, from_person_id, to_person_id,
    effective_date, reason, changed_by)
  values (p_duty_id, p_role, p_slot, previous_id, p_person_id, p_effective_date, btrim(p_reason), auth.uid());
  update public.lab_years set is_published = false, published_at = null where year = d.year and is_published;
end;
$$;
revoke all on function public.lab_set_assignment(uuid,integer,text,uuid,text,date) from public, anon;
grant execute on function public.lab_set_assignment(uuid,integer,text,uuid,text,date) to authenticated;
revoke all on function public.lab_mark_review_needed() from public, anon, authenticated;
