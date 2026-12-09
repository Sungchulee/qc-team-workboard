-- 2027 업무별 수정 가중치 및 기기 묶음 적용.
-- 먼저 모든 숫자 가중치를 반영한 뒤 같은 구역의 장비를 하나의 업무로 묶습니다.
-- 대표 업무의 정/부 담당자를 유지하며, 포함된 기존 업무·배정은 비활성 상태로 보존합니다.
-- 즉 저울 대표 업무의 부 담당자를 변경하면 해당 저울·분동 전체의 부 담당자가 함께 바뀝니다.

-- 첨부표의 `수정된 가중치`에서 숫자인 업무만 반영합니다.
-- `-`와 `폐기`는 가중치가 아니므로 변경하지 않습니다.
-- FIX-SUP-비정규는 순번별 값(0.3/0.2)이 달라 별도 처리합니다.
-- 2027년 업무 ID로만 일치시켜, 기존 이름·담당자·조건을 덮어쓰지 않습니다.
begin;
alter table public.lab_duties add column if not exists slot_weights jsonb not null default '{}'::jsonb;

create temporary table qflow_weight_import(code text primary key, weight numeric(7,2) not null) on commit drop;
insert into qflow_weight_import(code, weight) values
  ('DY-001', 0.30),
  ('DY-002', 0.30),
  ('DY-003', 0.50),
  ('DY-010', 0.50),
  ('DY-025', 2.00),
  ('DY-029', 1.00),
  ('DY-030', 0.50),
  ('DY-035', 1.00),
  ('DY-037', 0.50),
  ('DY-039', 0.50),
  ('DY-041', 0.50),
  ('DY-043', 0.50),
  ('DY-044', 0.50),
  ('DY-045', 0.50),
  ('DY-2027-002', 0.50),
  ('EQ-002', 0.20),
  ('EQ-003', 0.30),
  ('EQ-004', 0.30),
  ('EQ-005', 0.10),
  ('EQ-006', 2.00),
  ('EQ-008', 1.00),
  ('EQ-009', 1.00),
  ('EQ-010', 1.00),
  ('EQ-011', 1.00),
  ('EQ-012', 1.00),
  ('EQ-013', 0.20),
  ('EQ-014', 0.50),
  ('EQ-015', 0.20),
  ('EQ-016', 0.20),
  ('EQ-017', 0.20),
  ('EQ-018', 0.20),
  ('EQ-019', 0.20),
  ('EQ-020', 0.20),
  ('EQ-021', 0.20),
  ('EQ-022', 4.00),
  ('EQ-023', 4.00),
  ('EQ-024', 4.00),
  ('EQ-025', 4.00),
  ('EQ-026', 1.50),
  ('EQ-029', 0.20),
  ('EQ-031', 1.50),
  ('EQ-032', 1.50),
  ('EQ-033', 0.20),
  ('EQ-034', 0.20),
  ('EQ-035', 0.10),
  ('EQ-036', 0.50),
  ('EQ-037', 0.50),
  ('EQ-038', 0.50),
  ('EQ-039', 0.50),
  ('EQ-040', 0.20),
  ('EQ-041', 0.20),
  ('EQ-042', 0.50),
  ('EQ-044', 1.50),
  ('EQ-046', 2.50),
  ('EQ-048', 0.20),
  ('EQ-049', 0.20),
  ('EQ-050', 0.30),
  ('EQ-051', 0.30),
  ('EQ-052', 0.10),
  ('EQ-053', 0.10),
  ('EQ-054', 0.30),
  ('EQ-055', 0.30),
  ('EQ-056', 0.30),
  ('EQ-057', 0.30),
  ('EQ-058', 0.30),
  ('EQ-059', 0.10),
  ('EQ-060', 0.10),
  ('EQ-061', 0.30),
  ('EQ-062', 0.30),
  ('EQ-063', 0.20),
  ('EQ-064', 0.20),
  ('EQ-065', 2.00),
  ('EQ-066', 2.00),
  ('EQ-067', 0.10),
  ('EQ-068', 1.00),
  ('EQ-069', 0.30),
  ('EQ-070', 0.30),
  ('EQ-071', 0.10),
  ('EQ-072', 2.00),
  ('EQ-073', 2.00),
  ('EQ-074', 2.00),
  ('EQ-075', 2.00),
  ('EQ-076', 2.00),
  ('EQ-077', 2.00),
  ('EQ-078', 2.00),
  ('EQ-079', 2.00),
  ('EQ-080', 2.00),
  ('EQ-081', 2.00),
  ('EQ-082', 2.00),
  ('EQ-083', 2.00),
  ('EQ-084', 2.00),
  ('EQ-085', 2.00),
  ('EQ-086', 2.00),
  ('EQ-087', 2.00),
  ('EQ-088', 2.00),
  ('EQ-089', 2.00),
  ('EQ-090', 2.00),
  ('EQ-091', 2.00),
  ('EQ-092', 2.00),
  ('EQ-093', 2.00),
  ('EQ-094', 2.00),
  ('EQ-095', 2.00),
  ('EQ-096', 0.10),
  ('EQ-097', 0.10),
  ('EQ-098', 0.10),
  ('EQ-099', 0.10),
  ('EQ-100', 0.20),
  ('EQ-101', 1.00),
  ('EQ-102', 0.50),
  ('EQ-103', 0.10),
  ('EQ-104', 2.00),
  ('EQ-105', 2.00),
  ('EQ-106', 2.00),
  ('EQ-107', 2.00),
  ('EQ-108', 2.00),
  ('EQ-109', 2.00),
  ('EQ-110', 0.10),
  ('EQ-112', 0.30),
  ('EQ-113', 0.30),
  ('EQ-114', 0.30),
  ('EQ-115', 0.30),
  ('EQ-116', 0.30),
  ('EQ-117', 0.30),
  ('EQ-118', 0.30),
  ('EQ-119', 0.20),
  ('EQ-120', 0.30),
  ('EQ-121', 0.30),
  ('EQ-122', 0.30),
  ('EQ-123', 0.30),
  ('EQ-124', 0.30),
  ('EQ-125', 0.30),
  ('EQ-126', 0.30),
  ('EQ-127', 0.50),
  ('EQ-128', 0.10),
  ('EQ-129', 0.10),
  ('EQ-130', 0.20),
  ('EQ-131', 0.20),
  ('EQ-132', 0.20),
  ('EQ-133', 0.20),
  ('EQ-134', 0.20),
  ('EQ-135', 0.20),
  ('EQ-136', 0.20),
  ('EQ-145', 0.50),
  ('EQ-MIC-AC-3203', 0.30),
  ('EQ-MIC-AC-3204', 0.30),
  ('EQ-MIC-ASA-3201', 0.10),
  ('EQ-MIC-ASA-3202', 0.10),
  ('EQ-MIC-ASA-3203', 0.10),
  ('EQ-MIC-ASA-3204', 0.10),
  ('EQ-MIC-ASA-3205', 0.10),
  ('EQ-MIC-ASA-3206', 0.10),
  ('EQ-MIC-BN-3208', 0.50),
  ('EQ-MIC-BN-3211', 0.50),
  ('EQ-MIC-BSC-3201', 0.30),
  ('EQ-MIC-BSC-3202', 0.30),
  ('EQ-MIC-EN-3201', 0.30),
  ('EQ-MIC-HM-3202', 0.10),
  ('EQ-MIC-INC-3201', 0.30),
  ('EQ-MIC-INC-3202', 0.30),
  ('EQ-MIC-INC-3203', 0.30),
  ('EQ-MIC-INC-3206', 0.30),
  ('EQ-MIC-INC-3207', 0.30),
  ('EQ-MIC-MX-3210', 0.00),
  ('EQ-MIC-PAC-3202', 0.10),
  ('EQ-MIC-PAC-3203', 0.10),
  ('EQ-MIC-PAC-3204', 0.10),
  ('EQ-MIC-RF-3206', 0.30),
  ('EQ-MIC-TOC-3202', 0.50),
  ('EQ-MIC-VT-3214', 0.00),
  ('EQ-MIC-VT-3215', 0.00),
  ('EQ-MIC-VT-3216', 0.00),
  ('EQ-MIC-VT-3217', 0.00),
  ('EQ-MIC-VT-3218', 0.00),
  ('EQ-MIC-WB-3202', 0.10),
  ('FIX-2027-003', 0.50),
  ('FIX-2027-004', 0.50),
  ('FIX-2027-005', 0.30),
  ('FIX-2027-006', 0.30),
  ('FIX-ASSET-PROD', 0.30),
  ('FIX-ASSET-RAW', 0.30),
  ('FIX-CMP-라벨', 0.20),
  ('FIX-CONS-COM', 0.20),
  ('FIX-CONS-PROD', 0.20),
  ('FIX-CONS-RAW', 0.20),
  ('FIX-DOC-COPY-PROD', 0.50),
  ('FIX-DOC-COPY-RAW', 0.50),
  ('FIX-DOC-PROD', 0.30),
  ('FIX-DOC-RAW', 0.30),
  ('FIX-RAW-COA', 0.30),
  ('FIX-RAW-RED', 0.40),
  ('FIX-SME-EQ-REQ', 0.50),
  ('FIX-SME-검체', 0.20),
  ('FIX-SUP-교육', 4.00),
  ('FIX-SUP-구매', 0.30),
  ('FIX-SUP-사용용매', 0.80),
  ('FIX-SUP-서식', 2.00),
  ('FIX-SUP-외부', 1.00),
  ('FIX-SUP-용매', 0.20),
  ('FIX-SUP-폐액', 0.10),
  ('GROUP-1', 0.50),
  ('GROUP-2', 0.50),
  ('GROUP-3', 0.50),
  ('GROUP-4', 0.50),
  ('PIA-3216', 0.20),
  ('PIA-3217', 0.20),
  ('PIA-3218', 0.20),
  ('PIA-3219', 0.20),
  ('PIA-3220', 0.20),
  ('PIA-3221', 0.20),
  ('PIA-3222', 0.20),
  ('PIA-3223', 0.20),
  ('PIA-3224', 0.20),
  ('PIA-3228', 0.20),
  ('PIA-3233', 0.20),
  ('PIA-3234', 0.20),
  ('PIA-3235', 0.20),
  ('PIA-3236', 0.20),
  ('PIA-3237', 0.20),
  ('PIA-3238', 0.20),
  ('PIA-3239', 0.20),
  ('PIA-3240', 0.20),
  ('PIA-3241', 0.20),
  ('PIA-3244', 0.20),
  ('PIA-3245', 0.20),
  ('PIA-3246', 0.20),
  ('PIA-3247', 0.20),
  ('PIA-3248', 0.20),
  ('PIA-3250', 0.20),
  ('PIA-3251', 0.20),
  ('PIA-3252', 0.20),
  ('PIA-3253', 0.20),
  ('PIA-3254', 0.20),
  ('PIA-3255', 0.20),
  ('PIA-3256', 0.20),
  ('PIA-3257', 0.20),
  ('PIA-3258', 0.50),
  ('PIA-3259', 0.50);

update public.lab_duties d
set weight = src.weight
from qflow_weight_import src
where d.year = 2027 and d.code = src.code and d.weight is distinct from src.weight;

do $$
declare missing_codes text;
begin
  select string_agg(src.code, ', ' order by src.code) into missing_codes
  from qflow_weight_import src left join public.lab_duties d on d.year = 2027 and d.code = src.code
  where d.id is null;
  if missing_codes is not null then raise notice '기존 업무 ID가 없어 건너뛴 항목: %', missing_codes; end if;
end $$;

-- 동일 ID의 1번/2번 담당 가중치가 서로 다른 항목.
update public.lab_duties set weight = 0.30, slot_weights = '{"1":0.3,"2":0.2}'::jsonb
where year = 2027 and code = 'FIX-SUP-비정규';

create temporary table qflow_equipment_bundles(lead_code text primary key, member_codes text[] not null, title text not null, total_weight numeric(7,2) not null) on commit drop;
insert into qflow_equipment_bundles(lead_code, member_codes, title, total_weight) values
  ('EQ-008', array['EQ-008','EQ-009','EQ-015','EQ-016'], '저울 (BN-3201, BN-3203) · 표준분동 (SWE-3203, SWE-3204)', 2.40),
  ('EQ-010', array['EQ-010','EQ-011','EQ-017','EQ-018'], '저울 (BN-3204, BN-3205) · 표준분동 (SWE-3205, SWE-3206)', 2.40),
  ('EQ-012', array['EQ-012','EQ-019','EQ-020','EQ-021'], '저울 (BN-3207) · 표준분동 (SWE-3207, SWE-3208, SWE-3209)', 1.60),
  ('EQ-101', array['EQ-101','EQ-102'], '저울 (BN-3206, BN-3209)', 1.50),
  ('EQ-105', array['EQ-105','EQ-106'], 'GC (GC-3202, GC-3203)', 4.00),
  ('EQ-107', array['EQ-107','EQ-108'], 'GC (GC-3204, GC-3205)', 4.00),
  ('EQ-109', array['EQ-109','EQ-104'], 'GC (GC-3206, GC-3207)', 4.00),
  ('EQ-072', array['EQ-072','EQ-073'], 'HPLC (HLC-3203, HLC-3204)', 4.00),
  ('EQ-074', array['EQ-074','EQ-075'], 'HPLC (HLC-3208, HLC-3210)', 4.00),
  ('EQ-076', array['EQ-076','EQ-077'], 'HPLC (HLC-3212, HLC-3213)', 4.00),
  ('EQ-078', array['EQ-078','EQ-079'], 'HPLC (HLC-3214, HLC-3215)', 4.00),
  ('EQ-080', array['EQ-080','EQ-081'], 'HPLC (HLC-3217, HLC-3218)', 4.00),
  ('EQ-082', array['EQ-082','EQ-083'], 'HPLC (HLC-3219, HLC-3220)', 4.00),
  ('EQ-084', array['EQ-084','EQ-085'], 'HPLC (HLC-3221, HLC-3222)', 4.00),
  ('EQ-086', array['EQ-086','EQ-087'], 'HPLC (HLC-3223, HLC-3224)', 4.00),
  ('EQ-088', array['EQ-088','EQ-089'], 'HPLC (HLC-3225, HLC-3226)', 4.00),
  ('EQ-090', array['EQ-090','EQ-091'], 'HPLC (HLC-3227, HLC-3228)', 4.00),
  ('EQ-092', array['EQ-092','EQ-093'], 'HPLC (HLC-3229, HLC-3230)', 4.00),
  ('EQ-048', array['EQ-048','EQ-049'], '석영셀 (CRM-3201, CRM-3202)', 0.40),
  ('EQ-MIC-VT-3214', array['EQ-MIC-VT-3214','EQ-MIC-VT-3215','EQ-MIC-VT-3216','EQ-MIC-VT-3217','EQ-MIC-VT-3218'], '볼텍스 믹서 (VT-3214 ~ VT-3218)', 0.00);

-- 누락 ID, 구역·업무유형 불일치, 동일 장비의 중복 묶음을 모두 먼저 검사합니다.
do $$
declare issue text;
begin
  select code into issue from (select unnest(member_codes) code from qflow_equipment_bundles) x
  group by code having count(*) > 1 limit 1;
  if issue is not null then raise exception '중복으로 묶인 업무 ID: %', issue; end if;
  select x.code into issue from (select unnest(member_codes) code from qflow_equipment_bundles) x
  left join public.lab_duties d on d.year=2027 and d.code=x.code
  where d.id is null or d.kind <> 'equipment' limit 1;
  if issue is not null then raise exception '없는 업무 또는 기기 정·부 외 유형: %', issue; end if;
  select b.lead_code into issue from qflow_equipment_bundles b
  join public.lab_duties d on d.year=2027 and d.code=b.lead_code
  where not d.active limit 1;
  if issue is not null then raise exception '대표 업무가 비활성 상태: %', issue; end if;
  select b.lead_code into issue from qflow_equipment_bundles b
  join public.lab_duties d on d.year=2027 and d.code=any(b.member_codes)
  group by b.lead_code having count(distinct btrim(d.area)) > 1 limit 1;
  if issue is not null then raise exception '서로 다른 구역의 업무는 한 묶음으로 만들 수 없습니다: %', issue; end if;
  select b.lead_code into issue from qflow_equipment_bundles b
  join public.lab_duties d on d.year=2027 and d.code=any(b.member_codes)
  left join public.lab_assignments a on a.duty_id=d.id and a.assignment_role='primary'
  group by b.lead_code having count(distinct a.person_id) > 1 limit 1;
  if issue is not null then raise exception '기기 정 담당자가 서로 달라 수동 확인이 필요합니다: %', issue; end if;
end $$;

-- 원본 관리번호 오기 수정: GC-3201 → GC-3207. 원본 업무는 통합 후 비활성 보존됩니다.
update public.lab_duties
set title = replace(title, 'GC-3201', 'GC-3207')
where year=2027 and code='EQ-104' and title like '%GC-3201%';

-- 각 장비의 개별 점수 합계를 묶음 업무의 부 담당 점수로 기록합니다. 정 담당은 기존대로 0점.
update public.lab_duties lead
set title=b.title, weight=b.total_weight,
    min_level=(select max(member.min_level) from public.lab_duties member
               where member.year=2027 and member.code=any(b.member_codes))
from qflow_equipment_bundles b
where lead.year=2027 and lead.code=b.lead_code;

-- 중복 업무는 제거하지 않고 보관합니다. 대표 업무만 운영 중으로 남습니다.
update public.lab_duties child
set active=false,
    detail=case when child.detail like '%통합 업무 ID:%' then child.detail
                else concat_ws(E'\n', nullif(child.detail,''), '통합 업무 ID: ' || b.lead_code) end
from qflow_equipment_bundles b
where child.year=2027 and child.code=any(b.member_codes) and child.code<>b.lead_code;


-- 다음 연도 복사 시 순번별 가중치도 복사합니다.
create or replace function public.lab_create_annual_plan(p_from_year integer, p_to_year integer, p_items jsonb)
returns integer language plpgsql security definer set search_path = public as $$
declare
  item record;
  d public.lab_duties%rowtype;
  added integer := 0;
begin
  if not public.is_admin() then raise exception '관리자만 연간 계획을 생성할 수 있습니다'; end if;
  if p_from_year < 2027 or p_to_year <> p_from_year + 1 then
    raise exception '직전 연도의 계획에서 다음 연도 계획만 생성할 수 있습니다'; end if;
  if not exists (select 1 from public.lab_years where year = p_from_year)
    or exists (select 1 from public.lab_years where year = p_to_year) then
    raise exception '기준 연도가 없거나 다음 연도 계획이 이미 있습니다'; end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) < 1 or jsonb_array_length(p_items) > 1500 then
    raise exception '연간 배정 목록 형식 또는 건수를 확인해 주세요'; end if;
  if exists (select 1 from jsonb_to_recordset(p_items) as x(code text, role text, slot integer, person_id uuid)
    group by code, role, slot having count(*) > 1) then
    raise exception '연간 배정 목록에 중복된 업무 순번이 있습니다'; end if;

  insert into public.lab_years(year) values (p_to_year);
  insert into public.lab_duties(year,code,kind,category,area,title,frequency,detail,slots,min_level,weight,slot_weights,allowed_teams,fixed_only,active)
  select p_to_year,code,kind,category,area,title,frequency,detail,slots,min_level,weight,slot_weights,allowed_teams,fixed_only,active
  from public.lab_duties where year = p_from_year;

  -- Preserve already designated primary equipment owners, including legacy non-SME roles.
  -- This never selects a different primary owner automatically.
  insert into public.lab_assignments(duty_id,slot,assignment_role,person_id)
  select nd.id, oa.slot, oa.assignment_role, oa.person_id
  from public.lab_duties od
  join public.lab_duties nd on nd.year = p_to_year and nd.code = od.code and nd.active
  join public.lab_assignments oa on oa.duty_id = od.id and oa.assignment_role = 'primary'
  join public.lab_people p on p.id = oa.person_id
  where od.year = p_from_year and od.kind = 'equipment' and position('SME' in p.job_role) = 0
    and p.employment = '재직' and not p.is_hidden
    and (p.start_date is null or p.start_date <= make_date(p_to_year,1,1))
    and (p.end_date is null or p.end_date >= make_date(p_to_year,1,1))
  on conflict (duty_id,assignment_role,slot) do nothing;

  for item in select * from jsonb_to_recordset(p_items) as x(code text, role text, slot integer, person_id uuid) loop
    select * into d from public.lab_duties where year = p_to_year and code = item.code and active;
    if not found or item.person_id is null then raise exception '업무 또는 담당자가 잘못되었습니다'; end if;
    perform public.lab_set_assignment(d.id, item.slot, item.role, item.person_id,
      p_to_year::text || ' 연간 전체 로테이션', make_date(p_to_year,1,1));
    added := added + 1;
  end loop;

  -- Replace the temporary null->person creation logs with one previous-year->new-year handover row.
  delete from public.lab_assignment_events e using public.lab_duties d
  where e.duty_id = d.id and d.year = p_to_year
    and e.reason = p_to_year::text || ' 연간 전체 로테이션';

  insert into public.lab_assignment_events(duty_id,assignment_role,slot,from_person_id,to_person_id,effective_date,reason,changed_by)
  select nd.id, coalesce(oa.assignment_role,na.assignment_role), coalesce(oa.slot,na.slot),
    oa.person_id, na.person_id, make_date(p_to_year,1,1),
    p_to_year::text || ' 연간 전체 로테이션', auth.uid()
  from public.lab_duties od
  join public.lab_duties nd on nd.year = p_to_year and nd.code = od.code
  join public.lab_assignments oa on oa.duty_id = od.id
  left join public.lab_assignments na on na.duty_id = nd.id
    and na.assignment_role = oa.assignment_role and na.slot = oa.slot
  where od.year = p_from_year and od.active and nd.active
    and oa.person_id is distinct from na.person_id;

  -- Entries present only in the new year are added separately (the full join above is keyed by old slots).
  insert into public.lab_assignment_events(duty_id,assignment_role,slot,from_person_id,to_person_id,effective_date,reason,changed_by)
  select nd.id, na.assignment_role, na.slot, null, na.person_id,
    make_date(p_to_year,1,1), p_to_year::text || ' 연간 전체 로테이션', auth.uid()
  from public.lab_duties nd
  join public.lab_assignments na on na.duty_id = nd.id
  left join public.lab_duties od on od.year = p_from_year and od.code = nd.code
  left join public.lab_assignments oa on oa.duty_id = od.id
    and oa.assignment_role = na.assignment_role and oa.slot = na.slot
  where nd.year = p_to_year and nd.active and oa.id is null;
  return added;
end;
$$;

revoke all on function public.lab_create_annual_plan(integer,integer,jsonb) from public, anon;
grant execute on function public.lab_create_annual_plan(integer,integer,jsonb) to authenticated;


commit;

-- 적용 결과: 각 묶음 업무 한 줄과 부 담당·합산 점수를 확인합니다.
select d.code, d.area, d.title, d.weight as 부_담당_가중치, p.name as 부_담당
from public.lab_duties d
left join public.lab_assignments a on a.duty_id=d.id and a.assignment_role='deputy' and a.slot=1
left join public.lab_people p on p.id=a.person_id
where d.year=2027 and d.code in ('EQ-008','EQ-010','EQ-012','EQ-101','EQ-105','EQ-107','EQ-109','EQ-072','EQ-074','EQ-076','EQ-078','EQ-080','EQ-082','EQ-084','EQ-086','EQ-088','EQ-090','EQ-092','EQ-048','EQ-MIC-VT-3214')
order by d.code;
