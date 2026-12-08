-- 업무별 최소 Level의 미정을 NULL로 저장합니다. 기존 값은 변경하지 않습니다.
alter table public.lab_duties alter column min_level drop not null;
alter table public.lab_duties alter column min_level drop default;

create or replace function public.lab_check_assignment_level()
returns trigger language plpgsql set search_path = public as $$
declare
  duty public.lab_duties%rowtype;
  person public.lab_people%rowtype;
  required_level integer;
begin
  select * into duty from public.lab_duties where id = new.duty_id;
  if not found or (duty.kind = 'equipment' and new.assignment_role = 'primary')
    or (duty.kind = 'pipette' and duty.category <> '일반QC') then
    return new;
  end if;
  select * into person from public.lab_people where id = new.person_id;
  required_level := greatest(coalesce(duty.min_level,1), case when duty.kind in ('equipment', 'pipette') then 3 else 1 end);
  if coalesce(person.level, 0) < required_level then
    raise exception '이 업무는 Level % 이상만 배정할 수 있습니다', required_level;
  end if;
  return new;
end;
$$;

drop trigger if exists lab_check_assignment_level on public.lab_assignments;
create trigger lab_check_assignment_level
before insert or update of person_id, duty_id, assignment_role on public.lab_assignments
for each row execute function public.lab_check_assignment_level();
