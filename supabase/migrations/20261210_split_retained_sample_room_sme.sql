-- 보관검체실을 시험검체보관실과 별도의 SME 연동 실로 분리합니다.
-- 현재 정·부 담당 배정은 변경하지 않습니다. 새 SME 저장 시에만 해당 실의 정 담당을 갱신합니다.
begin;

create or replace function public.lab_room_for_area(p_area text) returns text
language sql immutable set search_path = public as $$
  select case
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

do $migration$
declare
  original text;
  revised text;
begin
  original := pg_get_functiondef('public.lab_set_room_sme(integer,text,uuid,text,date)'::regprocedure);
  if position('retained_sample_storage' in original) = 0 then
    revised := replace(original,
      '''sample_storage'',',
      '''sample_storage'',''retained_sample_storage'',');
    if revised = original then
      raise exception '실별 SME 저장 함수의 허용 실 목록을 찾지 못했습니다';
    end if;
    original := revised;
    revised := replace(original,
      'when ''sample_storage'' then ''시험검체보관실''',
      'when ''sample_storage'' then ''시험검체보관실'' when ''retained_sample_storage'' then ''보관검체실''');
    if revised = original then
      raise exception '실별 SME 저장 함수의 실 이름 목록을 찾지 못했습니다';
    end if;
    execute revised;
  end if;
end;
$migration$;

insert into public.lab_room_smes
  (year, room_key, room_name, sme_name, responsibilities, person_id)
select year, 'retained_sample_storage', '보관검체실', '', '', null
from public.lab_years
where year >= 2027
on conflict (year, room_key) do nothing;

-- 보관검체실 장비만 새 항목에 연결합니다. 기존 담당자와 이력은 그대로 둡니다.
update public.lab_duties
set room_key = 'retained_sample_storage'
where kind = 'equipment'
  and btrim(area) = '보관검체실'
  and (room_key = 'sample_storage' or room_key is null);

commit;
