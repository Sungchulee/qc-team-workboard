-- Apply once after lab_management.sql and the private 2027 seed.
-- Keeps prior-year assignments; creates a new, unpublished annual draft atomically.

alter table public.lab_people add column if not exists hire_date date;
alter table public.lab_people add column if not exists is_hidden boolean not null default false;

drop policy if exists lab_people_admin_delete on public.lab_people;
create policy lab_people_admin_delete on public.lab_people for delete to authenticated
using (public.is_admin());
grant delete on public.lab_people to authenticated;
drop trigger if exists lab_people_review on public.lab_people;
create trigger lab_people_review after insert or update or delete on public.lab_people
  for each row execute function public.lab_mark_review_needed();

create or replace function public.lab_fill_unassigned(p_year integer, p_items jsonb, p_effective_date date)
returns integer language plpgsql security definer set search_path = public as $$
declare
  item record;
  d public.lab_duties%rowtype;
  added integer := 0;
begin
  if not public.is_admin() then raise exception '관리자만 일괄 배정할 수 있습니다'; end if;
  if p_year < 2027 or p_effective_date is null or extract(year from p_effective_date)::integer <> p_year then
    raise exception '적용일과 연도를 확인해 주세요'; end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) > 1000 then
    raise exception '배정 목록 형식 또는 건수를 확인해 주세요'; end if;
  if exists (select 1 from jsonb_to_recordset(p_items) as x(code text, role text, slot integer, person_id uuid)
    group by code, role, slot having count(*) > 1) then
    raise exception '배정 목록에 중복된 업무 순번이 있습니다'; end if;
  for item in select * from jsonb_to_recordset(p_items) as x(code text, role text, slot integer, person_id uuid) loop
    select * into d from public.lab_duties where year = p_year and code = item.code and active for update;
    if not found or item.person_id is null then raise exception '업무 또는 담당자가 잘못되었습니다'; end if;
    if exists (select 1 from public.lab_assignments
      where duty_id = d.id and assignment_role = item.role and slot = item.slot) then
      raise exception '이미 배정된 업무는 일괄 채우기로 변경할 수 없습니다'; end if;
    perform public.lab_set_assignment(d.id, item.slot, item.role, item.person_id,
      p_year::text || ' 미배정 업무 일괄 보완', p_effective_date);
    added := added + 1;
  end loop;
  return added;
end;
$$;

create or replace function public.lab_create_annual_plan(p_from_year integer, p_to_year integer, p_items jsonb)
returns integer language plpgsql security definer set search_path = public as $$
declare
  item record;
  d public.lab_duties%rowtype;
  added integer := 0;
begin
  if not public.is_admin() then raise exception '관리자만 연간 계획을 생성할 수 있습니다'; end if;
  if p_from_year < 2027 or p_to_year <> p_from_year + 1 then
    raise exception '직전 연도의 계획에서 다음 연도 계획만 생성할 수 있습니다'; end if;
  if not exists (select 1 from public.lab_years where year = p_from_year)
    or exists (select 1 from public.lab_years where year = p_to_year) then
    raise exception '기준 연도가 없거나 다음 연도 계획이 이미 있습니다'; end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) < 1 or jsonb_array_length(p_items) > 1500 then
    raise exception '연간 배정 목록 형식 또는 건수를 확인해 주세요'; end if;
  if exists (select 1 from jsonb_to_recordset(p_items) as x(code text, role text, slot integer, person_id uuid)
    group by code, role, slot having count(*) > 1) then
    raise exception '연간 배정 목록에 중복된 업무 순번이 있습니다'; end if;

  insert into public.lab_years(year) values (p_to_year);
  insert into public.lab_duties(year,code,kind,category,area,title,frequency,detail,slots,min_level,allowed_teams,fixed_only,active)
  select p_to_year,code,kind,category,area,title,frequency,detail,slots,min_level,allowed_teams,fixed_only,active
  from public.lab_duties where year = p_from_year;

  -- Preserve already designated primary equipment owners, including legacy non-SME roles.
  -- This never selects a different primary owner automatically.
  insert into public.lab_assignments(duty_id,slot,assignment_role,person_id)
  select nd.id, oa.slot, oa.assignment_role, oa.person_id
  from public.lab_duties od
  join public.lab_duties nd on nd.year = p_to_year and nd.code = od.code and nd.active
  join public.lab_assignments oa on oa.duty_id = od.id and oa.assignment_role = 'primary'
  join public.lab_people p on p.id = oa.person_id
  where od.year = p_from_year and od.kind = 'equipment' and position('SME' in p.job_role) = 0
    and p.employment = '재직' and not p.is_hidden
    and (p.start_date is null or p.start_date <= make_date(p_to_year,1,1))
    and (p.end_date is null or p.end_date >= make_date(p_to_year,1,1))
  on conflict (duty_id,assignment_role,slot) do nothing;

  for item in select * from jsonb_to_recordset(p_items) as x(code text, role text, slot integer, person_id uuid) loop
    select * into d from public.lab_duties where year = p_to_year and code = item.code and active;
    if not found or item.person_id is null then raise exception '업무 또는 담당자가 잘못되었습니다'; end if;
    perform public.lab_set_assignment(d.id, item.slot, item.role, item.person_id,
      p_to_year::text || ' 연간 전체 로테이션', make_date(p_to_year,1,1));
    added := added + 1;
  end loop;

  -- Replace the temporary null->person creation logs with one previous-year->new-year handover row.
  delete from public.lab_assignment_events e using public.lab_duties d
  where e.duty_id = d.id and d.year = p_to_year
    and e.reason = p_to_year::text || ' 연간 전체 로테이션';

  insert into public.lab_assignment_events(duty_id,assignment_role,slot,from_person_id,to_person_id,effective_date,reason,changed_by)
  select nd.id, coalesce(oa.assignment_role,na.assignment_role), coalesce(oa.slot,na.slot),
    oa.person_id, na.person_id, make_date(p_to_year,1,1),
    p_to_year::text || ' 연간 전체 로테이션', auth.uid()
  from public.lab_duties od
  join public.lab_duties nd on nd.year = p_to_year and nd.code = od.code
  join public.lab_assignments oa on oa.duty_id = od.id
  left join public.lab_assignments na on na.duty_id = nd.id
    and na.assignment_role = oa.assignment_role and na.slot = oa.slot
  where od.year = p_from_year and oa.person_id is distinct from na.person_id;

  -- Entries present only in the new year are added separately (the full join above is keyed by old slots).
  insert into public.lab_assignment_events(duty_id,assignment_role,slot,from_person_id,to_person_id,effective_date,reason,changed_by)
  select nd.id, na.assignment_role, na.slot, null, na.person_id,
    make_date(p_to_year,1,1), p_to_year::text || ' 연간 전체 로테이션', auth.uid()
  from public.lab_duties nd
  join public.lab_assignments na on na.duty_id = nd.id
  left join public.lab_duties od on od.year = p_from_year and od.code = nd.code
  left join public.lab_assignments oa on oa.duty_id = od.id
    and oa.assignment_role = na.assignment_role and oa.slot = na.slot
  where nd.year = p_to_year and oa.id is null;
  return added;
end;
$$;

revoke all on function public.lab_fill_unassigned(integer,jsonb,date) from public, anon;
grant execute on function public.lab_fill_unassigned(integer,jsonb,date) to authenticated;
revoke all on function public.lab_create_annual_plan(integer,integer,jsonb) from public, anon;
grant execute on function public.lab_create_annual_plan(integer,integer,jsonb) to authenticated;
