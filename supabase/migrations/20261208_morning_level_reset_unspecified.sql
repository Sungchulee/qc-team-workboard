-- 운영 중인 모든 아침 청소·정리 업무의 최소 Level을 미정(NULL)으로 바꿉니다.
-- 이후에는 각 업무에서 Level 1~4 또는 미정으로 자유롭게 수정할 수 있습니다.
-- 삭제된 업무와 기존 담당 배정은 변경하지 않습니다.

alter table public.lab_duties alter column min_level drop not null;
alter table public.lab_duties alter column min_level drop default;
alter table public.lab_duties add column if not exists weight numeric(7,2) not null default 1 check (weight between 0 and 100);

create or replace function public.lab_normalize_morning_duty()
returns trigger language plpgsql set search_path = public as $$
begin
  if new.kind = 'daily' then new.category := '청소/정리'; end if;
  return new;
end;
$$;

drop trigger if exists lab_normalize_morning_duty on public.lab_duties;
create trigger lab_normalize_morning_duty before insert or update of kind, category, min_level
on public.lab_duties for each row execute function public.lab_normalize_morning_duty();

update public.lab_duties set min_level = null, category = '청소/정리'
where kind = 'daily' and active and (min_level is not null or category <> '청소/정리');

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
  required_level := case when duty.kind = 'pipette' and duty.category = '일반QC'
    then greatest(3,coalesce(duty.min_level,3)) else duty.min_level end;
  if required_level is not null and coalesce(person.level, 0) < required_level then
    raise exception '이 업무는 Level % 이상만 배정할 수 있습니다', required_level;
  end if;
  return new;
end;
$$;

drop trigger if exists lab_check_assignment_level on public.lab_assignments;
create trigger lab_check_assignment_level before insert or update of person_id, duty_id, assignment_role
on public.lab_assignments for each row execute function public.lab_check_assignment_level();
