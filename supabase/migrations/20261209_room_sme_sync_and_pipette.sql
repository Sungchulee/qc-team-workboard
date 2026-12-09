-- 2027년 실별 SME와 실제 비치 실의 기기 정 담당을 연결합니다.
-- 기존 배정은 이 SQL 실행 시 변경하지 않습니다. 이후 실별 SME 저장 시에만 정 담당을 갱신합니다.
-- 대상 소속 불일치도 배정하고 변경이력에 기록하되, 화면에 검토 대상으로 표시합니다.
begin;

alter table public.lab_duties add column if not exists room_key text;
alter table public.lab_room_smes add column if not exists responsibilities text not null default '';
alter table public.lab_room_smes add column if not exists person_id uuid references public.lab_people(id);

create or replace function public.lab_room_for_area(p_area text) returns text
language sql immutable set search_path = public as $$
  select case
    when coalesce(p_area,'') ~ '안정성' then 'stability_storage'
    when coalesce(p_area,'') ~ '시약|표준품' then 'reagent_standard_storage'
    when coalesce(p_area,'') ~ '검체[[:space:]]*보관' then 'sample_storage'
    when coalesce(p_area,'') ~* 'HPLC|GC' then 'hplc_gc'
    when coalesce(p_area,'') ~* 'ICP|칭량' then 'icp_weighing'
    when coalesce(p_area,'') ~ '일반기기' then 'general_equipment'
    when coalesce(p_area,'') ~ '이화학' then 'chemistry'
    when coalesce(p_area,'') ~ '후드|세척|초자' then 'hood_washing_glassware'
    else null end
$$;

create or replace function public.lab_fill_duty_room() returns trigger
language plpgsql set search_path = public as $$
declare previous_room text;
begin
  if new.kind <> 'equipment' then
    new.room_key := null;
  elsif new.room_key is null then
    if tg_op = 'INSERT' and new.year > 2027 then
      select d.room_key into previous_room from public.lab_duties d
      where d.year = new.year - 1 and d.code = new.code limit 1;
    end if;
    new.room_key := coalesce(previous_room, public.lab_room_for_area(new.area));
  end if;
  return new;
end;
$$;

drop trigger if exists lab_fill_duty_room on public.lab_duties;
create trigger lab_fill_duty_room before insert or update of kind, area, room_key
on public.lab_duties for each row execute function public.lab_fill_duty_room();

-- 기존 업무는 비치 구역 표기로 연동합니다. 모호한 구역은 업무 수정에서 실을 선택합니다.
update public.lab_duties set room_key = public.lab_room_for_area(area)
where kind = 'equipment' and room_key is null and public.lab_room_for_area(area) is not null;
create index if not exists lab_duties_room_lookup on public.lab_duties(year, room_key)
where kind = 'equipment' and active;

-- 같은 이름의 인원이 여러 명이면 자동 연결하지 않고 화면에서 인원을 선택하게 합니다.
update public.lab_room_smes r set person_id = p.id
from public.lab_people p
where r.person_id is null and r.sme_name = p.name
  and p.job_role ~ 'SME|중간관리자|코디네이터'
  and (select count(*) from public.lab_people q where q.name = r.sme_name) = 1;

-- 다음 연도 계획을 만들 때 실별 SME 표도 복사합니다.
create or replace function public.lab_copy_room_smes() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.lab_room_smes(year, room_key, room_name, sme_name, responsibilities, person_id)
  select new.year, room_key, room_name, sme_name, responsibilities, person_id
  from public.lab_room_smes where year = new.year - 1
  on conflict (year,room_key) do nothing;
  return new;
end;
$$;
drop trigger if exists lab_copy_room_smes on public.lab_years;
create trigger lab_copy_room_smes after insert on public.lab_years
for each row execute function public.lab_copy_room_smes();

create or replace function public.lab_room_team_matches(p_team text, p_role text, p_allowed text)
returns boolean language sql immutable set search_path = public as $$
  select coalesce(p_allowed,'') = '' or exists (
    select 1 from unnest(string_to_array(p_allowed,',')) as x(team)
    where btrim(x.team) in ('QC 전체','QC 공통') or btrim(x.team) = p_team
      or (btrim(x.team) = '제품분석팀' and p_team ~ '^제품분석.*팀$')
      or (btrim(x.team) in ('미생물시험팀','미생물분석팀')
        and p_team in ('미생물시험팀','미생물분석팀'))
      or (btrim(x.team) = '제품분석팀 SME'
        and p_team ~ '^제품분석.*팀$' and p_role like '%SME%')
      or (btrim(x.team) = '시험검체실 SME' and p_role like '%SME%')
  )
$$;

create or replace function public.lab_set_room_sme(
  p_year integer, p_room_key text, p_person_id uuid,
  p_responsibilities text, p_effective_date date
) returns jsonb language plpgsql security definer set search_path = public as $$
declare
  person public.lab_people%rowtype;
  duty public.lab_duties%rowtype;
  old_id uuid;
  room_name text;
  changed integer := 0;
  skipped text[] := '{}';
  mismatches text[] := '{}';
begin
  if not public.is_admin() then raise exception '관리자만 실별 SME를 저장할 수 있습니다'; end if;
  if p_room_key not in ('hplc_gc','chemistry','general_equipment','sample_storage',
    'icp_weighing','hood_washing_glassware','reagent_standard_storage','stability_storage') then
    raise exception '실 구분을 확인해 주세요'; end if;
  if p_effective_date is null or extract(year from p_effective_date)::integer <> p_year then
    raise exception '적용일은 운영 연도로 지정해 주세요'; end if;
  if not exists (select 1 from public.lab_years where year = p_year) then
    raise exception '운영 연도를 찾지 못했습니다'; end if;
  select * into person from public.lab_people where id = p_person_id for share;
  if not found or person.employment <> '재직' or person.is_hidden
    or person.job_role !~ 'SME|중간관리자|코디네이터'
    or person.job_role ~ '부서장|팀장' then
    raise exception '재직 중인 SME/중간관리자를 선택해 주세요'; end if;
  if (person.start_date is not null and person.start_date > p_effective_date)
    or (person.end_date is not null and person.end_date < p_effective_date) then
    raise exception 'SME의 재직 기간과 적용일을 확인해 주세요'; end if;

  select r.room_name into room_name from public.lab_room_smes r
  where r.year = p_year and r.room_key = p_room_key for update;
  room_name := coalesce(room_name, case p_room_key
    when 'hplc_gc' then 'HPLC / GC' when 'chemistry' then '이화학시험실'
    when 'general_equipment' then '일반기기실' when 'sample_storage' then '시험검체보관실'
    when 'icp_weighing' then 'ICP / 칭량실' when 'hood_washing_glassware' then '후드 / 세척 / 초자실'
    when 'reagent_standard_storage' then '시약·표준품 보관실'
    when 'stability_storage' then '안정성 검체 보관실' end);
  insert into public.lab_room_smes(year,room_key,room_name,sme_name,responsibilities,person_id)
  values (p_year,p_room_key,room_name,person.name,btrim(coalesce(p_responsibilities,'')),person.id)
  on conflict (year,room_key) do update set sme_name = excluded.sme_name,
    responsibilities = excluded.responsibilities, person_id = excluded.person_id;

  for duty in select * from public.lab_duties
    where year = p_year and kind = 'equipment' and active and room_key = p_room_key
    order by code for update loop
    old_id := null;
    select a.person_id into old_id from public.lab_assignments a
    where a.duty_id = duty.id and a.assignment_role = 'primary' and a.slot = 1 for update;
    if old_id is not distinct from person.id then
      if not public.lab_room_team_matches(person.team,person.job_role,duty.allowed_teams) then
        mismatches := array_append(mismatches,duty.code);
      end if;
      continue;
    end if;
    if exists (select 1 from public.lab_assignments a
      where a.duty_id = duty.id and a.person_id = person.id
        and (a.assignment_role <> 'primary' or a.slot <> 1)) then
      skipped := array_append(skipped,duty.code);
      continue;
    end if;
    if not public.lab_room_team_matches(person.team,person.job_role,duty.allowed_teams) then
      mismatches := array_append(mismatches,duty.code);
    end if;
    insert into public.lab_assignments(duty_id,slot,assignment_role,person_id)
    values (duty.id,1,'primary',person.id)
    on conflict (duty_id,assignment_role,slot) do update
      set person_id = excluded.person_id, updated_at = now();
    insert into public.lab_assignment_events
      (duty_id,assignment_role,slot,from_person_id,to_person_id,effective_date,reason,changed_by)
    values (duty.id,'primary',1,old_id,person.id,p_effective_date,
      room_name || ' 실별 SME 변경에 따른 기기 정 담당 자동 반영',auth.uid());
    changed := changed + 1;
  end loop;
  update public.lab_years set is_published = false, published_at = null
  where year = p_year and is_published;
  return jsonb_build_object('updated',changed,'skipped',to_jsonb(skipped),'mismatches',to_jsonb(mismatches));
end;
$$;
revoke all on function public.lab_set_room_sme(integer,text,uuid,text,date) from public, anon;
grant execute on function public.lab_set_room_sme(integer,text,uuid,text,date) to authenticated;

-- 유형 변경 시에도 지정한 연동 실이 보존되게 합니다.
do $migration$
declare old_sql text; new_sql text;
begin
  old_sql := pg_get_functiondef('public.lab_change_duty_kind(uuid,jsonb,text,date)'::regprocedure);
  if position('room_key = ' in old_sql) = 0 then
    new_sql := replace(old_sql,
      'fixed_only = (p_values->>''fixed_only'')::boolean,',
      'room_key = case when new_kind = ''equipment'' then nullif(p_values->>''room_key'','''') else null end,'
        || chr(10) || '    fixed_only = (p_values->>''fixed_only'')::boolean,');
    if new_sql = old_sql then raise exception '업무 유형 변경 함수의 실 연동 위치를 찾지 못했습니다'; end if;
    execute new_sql;
  end if;

  old_sql := pg_get_functiondef('public.lab_set_assignment(uuid,integer,text,uuid,text,date)'::regprocedure);
  if position('피펫 교정담당은 대상 소속과 기기 부 참여 허용' in old_sql) = 0 then
    -- 미생물 전용 분기의 줄바꿈/표현은 설치 버전마다 다를 수 있으므로
    -- 피펫 업무 분기 앞에 일반 피펫 분기를 추가하고 기존 분기는 그대로 둡니다.
    new_sql := regexp_replace(old_sql,
      'elsif[[:space:]]+d[.]kind[[:space:]]*=[[:space:]]*''pipette''[[:space:]]+then',
      'elsif d.kind = ''pipette'' and d.category <> ''일반QC'''
        || chr(10) || '      and d.category not like ''%미생물%'''
        || chr(10) || '      and not (d.area like ''%미생물%'' and d.allowed_teams like ''%미생물%'') then'
        || chr(10) || '      if p.job_role <> ''시험자'' or not p.equipment_allowed'
        || chr(10) || '        or not public.lab_room_team_matches(p.team,p.job_role,d.allowed_teams) then'
        || chr(10) || '        raise exception ''피펫 교정담당은 대상 소속과 기기 부 참여 허용을 확인해 주세요''; end if;'
        || chr(10) || '    elsif d.kind = ''pipette'' then', 'i');
    if new_sql = old_sql then raise exception '피펫 업무 분기 자체를 찾지 못했습니다. 현재 배정 함수 정의를 확인해 주세요'; end if;
    execute new_sql;
  end if;

  -- 삭제된 피펫은 배정 이력이 남아도 현재 보유 2건 제한에 포함하지 않습니다.
  old_sql := pg_get_functiondef('public.lab_set_assignment(uuid,integer,text,uuid,text,date)'::regprocedure);
  new_sql := regexp_replace(old_sql,
    'x[.]category[[:space:]]*=[[:space:]]*''일반QC''[[:space:]]+and[[:space:]]+x[.]id[[:space:]]*<>[[:space:]]*d[.]id',
    'x.category = ''일반QC'' and x.active and x.id <> d.id', 'i');
  if new_sql <> old_sql then execute new_sql; end if;

end;
$migration$;

-- 일반QC 개인 피펫은 Level 3, 미생물 피펫은 기존 기준을 유지합니다.
-- 세부 분류가 빈 일반 피펫 교정 업무에는 설정한 최소 Level을 적용합니다.
create or replace function public.lab_check_assignment_level()
returns trigger language plpgsql set search_path = public as $$
declare duty public.lab_duties%rowtype; person public.lab_people%rowtype; required_level integer;
begin
  select * into duty from public.lab_duties where id = new.duty_id;
  if not found or (duty.kind = 'equipment' and new.assignment_role = 'primary')
    or (duty.kind = 'pipette' and (duty.category like '%미생물%'
      or (duty.area like '%미생물%' and duty.allowed_teams like '%미생물%'))) then
    return new;
  end if;
  select * into person from public.lab_people where id = new.person_id;
  required_level := case when duty.kind = 'pipette' and duty.category = '일반QC'
    then greatest(3,coalesce(duty.min_level,3)) else duty.min_level end;
  if required_level is not null and coalesce(person.level,0) < required_level then
    raise exception '이 업무는 Level % 이상만 배정할 수 있습니다',required_level;
  end if;
  return new;
end;
$$;
commit;
