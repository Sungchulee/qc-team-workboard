-- 2028년 이후 연간 로테이션에서 기기 정 담당을 제외합니다.
-- 기존 정 담당은 자격 상태와 무관하게 다음 연도로 그대로 복사합니다.
-- 새 연도의 정 담당 변경은 실별 SME 지정이나 직접 배정에서 별도로 진행합니다.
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
  insert into public.lab_duties(year,code,kind,category,area,title,frequency,detail,slots,min_level,weight,slot_weights,allowed_teams,fixed_only,active)
  select p_to_year,code,kind,category,area,title,frequency,detail,slots,min_level,weight,slot_weights,allowed_teams,fixed_only,active
  from public.lab_duties where year = p_from_year;

  -- Equipment primary owners are outside the annual rotation. Copy all existing
  -- assignments unchanged, including people whose current status or role has changed.
  insert into public.lab_assignments(duty_id,slot,assignment_role,person_id)
  select nd.id, oa.slot, oa.assignment_role, oa.person_id
  from public.lab_duties od
  join public.lab_duties nd on nd.year = p_to_year and nd.code = od.code and nd.active
  join public.lab_assignments oa on oa.duty_id = od.id and oa.assignment_role = 'primary'
  where od.year = p_from_year and od.active and od.kind = 'equipment'
  on conflict (duty_id,assignment_role,slot) do nothing;

  for item in select * from jsonb_to_recordset(p_items) as x(code text, role text, slot integer, person_id uuid) loop
    select * into d from public.lab_duties where year = p_to_year and code = item.code and active;
    if not found or item.person_id is null then raise exception '업무 또는 담당자가 잘못되었습니다'; end if;
    if d.kind = 'equipment' and item.role = 'primary' then
      raise exception '기기 정 담당은 연간 로테이션 대상이 아닙니다. 실별 SME 또는 직접 배정에서 변경해 주세요';
    end if;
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
  where od.year = p_from_year and od.active and nd.active
    and oa.person_id is distinct from na.person_id;

  -- Entries present only in the new year are added separately (the full join above is keyed by old slots).
  insert into public.lab_assignment_events(duty_id,assignment_role,slot,from_person_id,to_person_id,effective_date,reason,changed_by)
  select nd.id, na.assignment_role, na.slot, null, na.person_id,
    make_date(p_to_year,1,1), p_to_year::text || ' 연간 전체 로테이션', auth.uid()
  from public.lab_duties nd
  join public.lab_assignments na on na.duty_id = nd.id
  left join public.lab_duties od on od.year = p_from_year and od.code = nd.code
  left join public.lab_assignments oa on oa.duty_id = od.id
    and oa.assignment_role = na.assignment_role and oa.slot = na.slot
  where nd.year = p_to_year and nd.active and oa.id is null;
  return added;
end;
$$;

revoke all on function public.lab_create_annual_plan(integer,integer,jsonb) from public, anon;
grant execute on function public.lab_create_annual_plan(integer,integer,jsonb) to authenticated;

