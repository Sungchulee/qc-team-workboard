-- 아침 시간대 업무의 현황 권고 기준을 관리자 체크값으로 관리합니다.
-- 기존 2027년 아침업무와 pH·수분·저울 업무만 초기 체크합니다.
-- 할로겐 수분측정기는 '수분'이라는 단어가 포함되어도 초기 체크하지 않습니다.
do $$
begin
  if not exists (select 1 from information_schema.columns
      where table_schema = 'public' and table_name = 'lab_duties' and column_name = 'morning_required') then
    alter table public.lab_duties
      add column morning_required boolean not null default false;
    update public.lab_duties
    set morning_required = true
    where year = 2027 and active
      and (kind = 'daily' or (kind = 'equipment' and (
        title ~* '^pH' or title like '수분%' or title like '저울%'
      )));
  end if;
end;
$$;

-- 일반 공개 화면에는 업무 ID와 체크 여부만 노출합니다.
create or replace view public.qflow_public_lab_morning with (security_barrier = true) as
  select id, morning_required from public.lab_duties where active = true;
revoke all on public.qflow_public_lab_morning from public, anon, authenticated;
grant select on public.qflow_public_lab_morning to anon, authenticated;

-- 다음 연도의 로테이션에서 전년 동일 업무의 체크값을 이어받습니다.
create or replace function public.lab_inherit_morning_required()
returns trigger language plpgsql set search_path = public as $$
declare inherited boolean;
begin
  if new.year > 2027 and not new.morning_required then
    select d.morning_required into inherited
    from public.lab_duties d where d.year = new.year - 1 and d.code = new.code;
    if found then new.morning_required := inherited; end if;
  end if;
  return new;
end;
$$;
drop trigger if exists lab_inherit_morning_required on public.lab_duties;
create trigger lab_inherit_morning_required before insert on public.lab_duties
  for each row execute function public.lab_inherit_morning_required();

select count(*) filter (where morning_required) as "체크된 운영 업무",
       count(*) filter (where kind = 'daily' and morning_required) as "아침업무 유형",
       count(*) filter (where kind = 'equipment' and morning_required) as "기기 업무"
from public.lab_duties where year = 2027 and active;
