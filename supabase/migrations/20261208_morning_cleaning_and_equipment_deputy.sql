-- 아침업무는 청소·정리이며 모든 재직 시험자는 Level 1부터 참여할 수 있습니다.
-- 삭제·숨김 업무와 기존 배정 이력은 변경하지 않습니다.
create or replace function public.lab_normalize_morning_duty()
returns trigger language plpgsql set search_path = public as $$
begin
  if new.kind = 'daily' then
    new.category := '청소/정리';
    new.min_level := 1;
  end if;
  return new;
end;
$$;
drop trigger if exists lab_normalize_morning_duty on public.lab_duties;
create trigger lab_normalize_morning_duty before insert or update of kind, category, min_level
on public.lab_duties for each row execute function public.lab_normalize_morning_duty();

update public.lab_duties set category = '청소/정리', min_level = 1
where kind = 'daily' and active and (category <> '청소/정리' or min_level is distinct from 1);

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
  required_level := case when duty.kind = 'daily' then 1
    when duty.kind = 'pipette' and duty.category = '일반QC'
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

-- 삭제된 과거 일일점검 업무의 배정이 새로운 청소업무 배정을 막지 않도록 합니다.
do $cleanup$
declare old_sql text; new_sql text;
begin
  old_sql := pg_get_functiondef('public.lab_set_assignment(uuid,integer,text,uuid,text,date)'::regprocedure);
  new_sql := replace(old_sql, 'and x.category = ''기기점검'' and x.id <> d.id',
    'and x.active and x.category = ''기기점검'' and x.id <> d.id');
  new_sql := replace(new_sql, 'and x.category = ''청소/정리'' and x.id <> d.id',
    'and x.active and x.category = ''청소/정리'' and x.id <> d.id');
  if new_sql <> old_sql then execute new_sql; end if;
end;
$cleanup$;
