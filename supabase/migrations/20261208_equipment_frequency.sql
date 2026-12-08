-- 기기 정·부 업무의 수행 주기를 모든 연도에서 통일합니다.
-- 이후 새 기기 업무나 수정된 업무에도 같은 문구를 적용합니다.
create or replace function public.lab_normalize_equipment_frequency()
returns trigger language plpgsql set search_path = public as $$
begin
  if new.kind = 'equipment' then
    new.frequency := '시험기기 인수인계 자료 및 시험기기 LIMS 관리 참고';
  end if;
  return new;
end;
$$;

drop trigger if exists lab_normalize_equipment_frequency on public.lab_duties;
create trigger lab_normalize_equipment_frequency before insert or update of kind, frequency
  on public.lab_duties for each row execute function public.lab_normalize_equipment_frequency();

update public.lab_duties
set frequency = '시험기기 인수인계 자료 및 시험기기 LIMS 관리 참고'
where kind = 'equipment'
  and frequency is distinct from '시험기기 인수인계 자료 및 시험기기 LIMS 관리 참고';
