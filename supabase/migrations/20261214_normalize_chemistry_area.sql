-- 2027년 이화학 시험실 구역명을 한 가지로 통일합니다.
-- 이전 구역 통합 SQL을 실행하지 않은 경우도 함께 처리합니다.
with changed as (
  update public.lab_duties
  set area = '2층 이화학 시험실'
  where year = 2027
    and area in ('2층 이화학시험실 전체', '2층 이화학실 전체')
  returning code, kind, area
)
select code as "업무 ID", kind as "업무 유형", area as "통일된 구역"
from changed
order by kind, code;
