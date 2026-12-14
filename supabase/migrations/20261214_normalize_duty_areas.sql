-- 2027년 업무 구역의 중복 표기만 통일합니다.
-- 담당자, 업무 ID, 가중치, 대상 소속, 실별 SME 연동은 변경하지 않습니다.
-- 여러 번 실행해도 이미 통일한 업무는 다시 변경하지 않습니다.
with replacements (old_area, new_area) as (
  values
    ('2층 이화학실 전체', '2층 이화학시험실 전체'),
    ('2층 일반기기 분석실', '2층 일반기기실'),
    ('3층(공간확인) 사무실', '3층 사무실'),
    ('미생물팀', '미생물시험실'),
    ('QC', 'QC 공통'),
    ('ICP실', '2층 ICP')
), changed as (
  update public.lab_duties as d
  set area = r.new_area
  from replacements as r
  where d.year = 2027
    and d.area = r.old_area
  returning d.code, d.kind, d.area
)
select code as "업무 ID", kind as "업무 유형", area as "통합된 구역"
from changed
order by kind, code;
