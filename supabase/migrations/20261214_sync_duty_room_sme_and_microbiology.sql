-- 기기 업무의 연동 실을 저장하면 해당 실 SME를 정 담당으로 바로 반영합니다.
-- 미생물시험실을 실별 SME에 추가합니다. 이 SQL 자체는 기존 정·부 담당을 바꾸지 않습니다.
begin;

create or replace function public.lab_room_for_area(p_area text) returns text
language sql immutable set search_path = public as $$
  select case
    when coalesce(p_area,'') ~ '미생물' then 'microbiology'
    when coalesce(p_area,'') ~ '안정성' then 'stability_storage'
    when coalesce(p_area,'') ~ '시약|표준품' then 'reagent_standard_storage'
    when coalesce(p_area,'') ~ '보관검체실' then 'retained_sample_storage'
    when coalesce(p_area,'') ~ '검체[[:space:]]*보관' then 'sample_storage'
    when coalesce(p_area,'') ~* 'HPLC|GC' then 'hplc_gc'
    when coalesce(p_area,'') ~* 'ICP|칭량' then 'icp_weighing'
    when coalesce(p_area,'') ~ '일반기기' then 'general_equipment'
    when coalesce(p_area,'') ~ '이화학' then 'chemistry'
    when coalesce(p_area,'') ~ '후드|세척|초자' then 'hood_washing_glassware'
    else null end
$$;

insert into public.lab_room_smes(year,room_key,room_name,sme_name,responsibilities,person_id)
select y.year, 'microbiology', '미생물시험실', coalesce(p.name,''), '', p.id
from public.lab_years y
left join public.lab_people p on p.name = '윤보경'
  and p.job_role ~ 'SME|중간관리자|코디네이터'
  and p.job_role !~ '부서장|팀장'
  and (select count(*) from public.lab_people q where q.name = '윤보경') = 1
where y.year >= 2027
on conflict (year,room_key) do nothing;

update public.lab_duties
set room_key = 'microbiology'
where kind = 'equipment' and area like '%미생물%'
  and allowed_teams like '%미생물%' and room_key is null;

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
  if p_room_key not in ('hplc_gc','chemistry','general_equipment','sample_storage','retained_sample_storage','microbiology',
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
  if p_room_key = 'microbiology' and person.team not like '%미생물%' then
    raise exception '미생물시험실 SME는 미생물분석팀에서 지정해 주세요'; end if;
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
    when 'stability_storage' then '안정성 검체 보관실'
    when 'retained_sample_storage' then '보관검체실'
    when 'microbiology' then '미생물시험실' end);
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

create or replace function public.lab_sync_duty_primary(
  p_duty_id uuid, p_effective_date date
) returns jsonb language plpgsql security definer set search_path = public as $$
declare
  duty public.lab_duties%rowtype;
  person public.lab_people%rowtype;
  sme_id uuid;
  old_id uuid;
begin
  if not public.is_admin() then raise exception '관리자만 정 담당을 반영할 수 있습니다'; end if;
  select * into duty from public.lab_duties
  where id = p_duty_id and kind = 'equipment' and active for update;
  if not found then raise exception '운영 중인 기기 업무를 찾지 못했습니다'; end if;
  if duty.room_key is null or duty.room_key = 'manual' then
    return jsonb_build_object('status','unlinked'); end if;
  if p_effective_date is null or extract(year from p_effective_date)::integer <> duty.year then
    raise exception '적용일은 운영 연도로 지정해 주세요'; end if;
  select r.person_id into sme_id from public.lab_room_smes r
  where r.year = duty.year and r.room_key = duty.room_key for share;
  if sme_id is null then return jsonb_build_object('status','no_sme'); end if;
  select * into person from public.lab_people where id = sme_id for share;
  if not found or person.employment <> '재직' or person.is_hidden
    or person.job_role !~ 'SME|중간관리자|코디네이터'
    or person.job_role ~ '부서장|팀장'
    or (duty.room_key = 'microbiology' and person.team not like '%미생물%') then
    raise exception '연동 실의 SME가 현재 정 담당 자격에 맞지 않습니다. 실별 SME를 확인해 주세요'; end if;
  if (person.start_date is not null and person.start_date > p_effective_date)
    or (person.end_date is not null and person.end_date < p_effective_date) then
    raise exception 'SME의 재직 기간과 적용일을 확인해 주세요'; end if;
  select a.person_id into old_id from public.lab_assignments a
  where a.duty_id = duty.id and a.assignment_role = 'primary' and a.slot = 1 for update;
  if old_id is not distinct from sme_id then
    return jsonb_build_object('status','unchanged','person_name',person.name); end if;
  if exists (select 1 from public.lab_assignments a where a.duty_id = duty.id
    and a.person_id = sme_id and (a.assignment_role <> 'primary' or a.slot <> 1)) then
    return jsonb_build_object('status','duplicate','person_name',person.name); end if;
  insert into public.lab_assignments(duty_id,slot,assignment_role,person_id)
  values (duty.id,1,'primary',sme_id)
  on conflict (duty_id,assignment_role,slot) do update
    set person_id = excluded.person_id, updated_at = now();
  insert into public.lab_assignment_events
    (duty_id,assignment_role,slot,from_person_id,to_person_id,effective_date,reason,changed_by)
  values (duty.id,'primary',1,old_id,sme_id,p_effective_date,
    '기기 업무 연동 실 변경에 따른 SME 정 담당 자동 반영',auth.uid());
  update public.lab_years set is_published = false, published_at = null
  where year = duty.year and is_published;
  return jsonb_build_object('status','updated','person_name',person.name);
end;
$$;
revoke all on function public.lab_sync_duty_primary(uuid,date) from public, anon;
grant execute on function public.lab_sync_duty_primary(uuid,date) to authenticated;

commit;
