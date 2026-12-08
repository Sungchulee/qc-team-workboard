-- 미생물실 일일·기기 업무는 미생물팀 전용입니다. 일반 QC 일일·기기 업무에서는 미생물팀을 제외합니다.
-- 조편성과 피펫의 자격·기존 배정은 변경하지 않습니다.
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
        or coalesce(p.level,0) < greatest(case when d.area like '%미생물%' and d.allowed_teams like '%미생물%' then 4 else 3 end,d.min_level)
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
          and x.category = '기기점검' and x.id <> d.id
      ) then raise exception '아침 기기점검과 청소는 함께 배정할 수 없습니다'; end if;
      if d.category = '기기점검' and exists (
        select 1 from public.lab_assignments a join public.lab_duties x on x.id = a.duty_id
        where a.person_id = p.id and x.year = d.year and x.kind = 'daily'
          and x.category = '청소/정리' and x.id <> d.id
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

create or replace function public.lab_check_assignment_team()
returns trigger language plpgsql set search_path = public as $$
declare
  duty public.lab_duties%rowtype;
  person public.lab_people%rowtype;
begin
  select * into duty from public.lab_duties where id = new.duty_id;
  if not found or duty.allowed_teams = '' or (duty.kind = 'equipment' and new.assignment_role = 'primary'
    and not (duty.area like '%미생물%' and duty.allowed_teams like '%미생물%')) then
    return new;
  end if;
  select * into person from public.lab_people where id = new.person_id;
  if not exists (
    select 1 from unnest(string_to_array(duty.allowed_teams, ',')) as allowed(team)
    where btrim(allowed.team) in ('QC 공통', 'QC 전체')
      or btrim(allowed.team) = person.team
      or (btrim(allowed.team) like '%미생물%' and person.team like '%미생물%')
      or (btrim(allowed.team) = '제품분석팀' and person.team ~ '^제품분석.*팀$')
      or (btrim(allowed.team) = '제품분석팀 SME' and person.team ~ '^제품분석.*팀$' and position('SME' in person.job_role) > 0)
      or (btrim(allowed.team) = '시험검체실 SME' and position('SME' in person.job_role) > 0)
  ) then
    raise exception '이 업무의 대상 소속에 해당하지 않습니다';
  end if;
  return new;
end;
$$;

drop trigger if exists lab_check_assignment_team on public.lab_assignments;
create trigger lab_check_assignment_team
before insert or update of person_id, duty_id, assignment_role on public.lab_assignments
for each row execute function public.lab_check_assignment_team();

