-- 일반 업무의 대상 역할은 시험자가 기본값입니다. 기기 정은 SME, 부는 시험자입니다.
-- 컴플라이언스팀이 대상 소속이면 해당 팀 SME도 기기 부 후보에 포함합니다.
begin;
create or replace function public.lab_role_category(p_role text) returns text
language sql immutable set search_path = public as $$
  select case when coalesce(p_role,'') ~ '부서장' then '부서장'
    when coalesce(p_role,'') ~ '팀장' then '팀장'
    when coalesce(p_role,'') ~ 'SME|중간관리자|코디네이터' then 'SME/중간관리자'
    else '시험자' end
$$;

create or replace function public.lab_team_allowed(p_team text, p_role text, p_allowed text) returns boolean
language sql immutable set search_path = public as $$
  select coalesce(p_allowed,'') = '' or exists (
    select 1 from unnest(string_to_array(p_allowed,',')) as x(team)
    where btrim(x.team) in ('QC 전체','QC 공통') or btrim(x.team) = p_team
      or (btrim(x.team) = '제품분석팀' and p_team ~ '^제품분석.*팀$')
      or (btrim(x.team) in ('미생물시험팀','미생물분석팀') and p_team in ('미생물시험팀','미생물분석팀'))
      or (btrim(x.team) = '제품분석팀 SME' and p_team ~ '^제품분석.*팀$' and p_role like '%SME%')
      or (btrim(x.team) = '시험검체실 SME' and p_role like '%SME%')
  )
$$;

alter table public.lab_duties add column if not exists target_role text not null default '시험자';
alter table public.lab_duties drop constraint if exists lab_duties_target_role_check;
alter table public.lab_duties add constraint lab_duties_target_role_check
  check (target_role in ('부서장','팀장','SME/중간관리자','시험자'));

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
    if d.kind <> 'equipment' and public.lab_role_category(p.job_role) <> d.target_role then
      raise exception '이 업무의 배정 대상 역할은 %입니다', d.target_role;
    end if;
    if d.kind = 'equipment' then
      if not public.lab_team_allowed(p.team, p.job_role, d.allowed_teams) then
        raise exception '기기 정·부 담당의 대상 소속을 확인해 주세요';
      end if;
      if p_role = 'primary' then
        if public.lab_role_category(p.job_role) <> 'SME/중간관리자' then
          raise exception '기기 정 담당은 지정된 소속의 SME/중간관리자만 배정할 수 있습니다'; end if;
        if (p.team like '%미생물%') <> (d.area like '%미생물%' and d.allowed_teams like '%미생물%') then
          raise exception '미생물실 기기와 일반 기기의 대상 소속을 확인해 주세요'; end if;
      elsif not (
        public.lab_role_category(p.job_role) = '시험자'
        or (p.team like '%컴플라이언스%' and d.allowed_teams like '%컴플라이언스%'
          and public.lab_role_category(p.job_role) = 'SME/중간관리자')
      ) or (not p.equipment_allowed and not (p.team like '%컴플라이언스%'
          and public.lab_role_category(p.job_role) = 'SME/중간관리자'))
        or (d.min_level is not null and coalesce(p.level,0) < d.min_level)
        or (d.area like '%미생물%' and d.allowed_teams like '%미생물%' and p.team not like '%미생물%')
        or (not (d.area like '%미생물%' and d.allowed_teams like '%미생물%')
          and p.team like '%미생물%') then
        raise exception '기기 부 담당의 소속·Level·참여 허용을 확인해 주세요';
      end if;
    elsif d.kind = 'daily' then
      if p.team like '%미생물%' then
        if d.area not like '%미생물%' or d.allowed_teams not like '%미생물%'
          or (d.target_role = '시험자' and not d.fixed_only and not p.daily_allowed) then
          raise exception '미생물팀은 미생물실 전용 일일업무만 배정할 수 있습니다'; end if;
      elsif d.area like '%미생물%' and d.allowed_teams like '%미생물%' then
        raise exception '미생물실 전용 일일업무는 미생물팀만 배정할 수 있습니다';
      elsif p.team like '%컴플라이언스%' then
        if not (
          p.team = any(string_to_array(replace(d.allowed_teams,' ',''),','))
          or 'QC전체' = any(string_to_array(replace(d.allowed_teams,' ',''),','))
          or 'QC공통' = any(string_to_array(replace(d.allowed_teams,' ',''),','))
        ) then raise exception '컴플라이언스팀을 이 업무의 대상 소속에 포함해 주세요'; end if;
      elsif d.target_role = '시험자' and not d.fixed_only and not p.daily_allowed then
        raise exception '일일 참여 허용 여부를 확인해 주세요';
      end if;
    elsif d.kind = 'group' then
      if (d.target_role = '시험자' and not p.group_allowed)
        or p.team like '%미생물%' or p.team like '%컴플라이언스%' then
        raise exception '조별 참여 허용 여부를 확인해 주세요'; end if;
      if exists (select 1 from public.lab_assignments a join public.lab_duties x on x.id = a.duty_id
        where a.person_id = p.id and x.year = d.year and x.kind = 'group' and x.id <> d.id) then
        raise exception '한 해에 두 조에 소속될 수 없습니다'; end if;
    elsif d.kind = 'pipette' then
      if d.category = '일반QC' then
        if (d.target_role = '시험자' and not p.equipment_allowed) or coalesce(p.level,0) < 3
          or p.team like '%미생물%' or p.team like '%컴플라이언스%' then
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

-- 기존 유형 변경 RPC도 같은 역할 값을 저장합니다. 배정/이력 처리 방식은 그대로 유지합니다.
do $migration$
declare old_sql text; new_sql text;
begin
  old_sql := pg_get_functiondef('public.lab_change_duty_kind(uuid,jsonb,text,date)'::regprocedure);
  if position('target_role = ' in old_sql) = 0 then
    new_sql := replace(old_sql,
      'fixed_only = (p_values->>''fixed_only'')::boolean,',
      'target_role = coalesce(p_values->>''target_role'', ''시험자''),' || chr(10) ||
      '    fixed_only = (p_values->>''fixed_only'')::boolean,');
    if new_sql = old_sql then raise exception '업무 유형 변경 함수의 역할 설정 위치를 찾지 못했습니다'; end if;
    execute new_sql;
  end if;

  old_sql := pg_get_functiondef('public.lab_create_annual_plan(integer,integer,jsonb)'::regprocedure);
  if position('active,target_role' in old_sql) = 0 then
    new_sql := replace(old_sql,
      'slot_weights,allowed_teams,fixed_only,active)',
      'slot_weights,allowed_teams,fixed_only,active,target_role)');
    new_sql := replace(new_sql,
      'slot_weights,allowed_teams,fixed_only,active' || chr(10) || '  from public.lab_duties',
      'slot_weights,allowed_teams,fixed_only,active,target_role' || chr(10) || '  from public.lab_duties');
    if new_sql = old_sql or position('active,target_role)' in new_sql) = 0
      or position('active,target_role' || chr(10) || '  from public.lab_duties' in new_sql) = 0 then
      raise exception '연간 계획 복사 함수의 역할 설정 위치를 찾지 못했습니다';
    end if;
    execute new_sql;
  end if;
end;
$migration$;
commit;
