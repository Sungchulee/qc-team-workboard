-- 대상 소속은 기기 부 담당뿐 아니라 지정 고정업무를 포함한 모든 업무에 적용합니다.
-- 이미 배정된 사람은 변경하지 않고, 이후 새 배정·이관만 검사합니다.
create or replace function public.lab_check_assignment_team()
returns trigger language plpgsql set search_path = public as $$
declare
  duty public.lab_duties%rowtype;
  person public.lab_people%rowtype;
begin
  select * into duty from public.lab_duties where id = new.duty_id;
  if not found or duty.allowed_teams = '' or (duty.kind = 'equipment' and new.assignment_role = 'primary') then
    return new;
  end if;
  select * into person from public.lab_people where id = new.person_id;
  if not exists (
    select 1 from unnest(string_to_array(duty.allowed_teams, ',')) as allowed(team)
    where btrim(allowed.team) in ('QC 공통', 'QC 전체')
      or btrim(allowed.team) = person.team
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

-- 원본 엑셀에서 컴플라이언스팀이 담당하는 3층 사무실 청소만 명시적으로 제한합니다.
-- 다른 업무나 기존 담당 배정은 그대로 둡니다.
update public.lab_duties
set allowed_teams = '컴플라이언스팀'
where year = 2027 and code in ('DY-041', 'DY-042', 'DY-044')
  and allowed_teams = '';
