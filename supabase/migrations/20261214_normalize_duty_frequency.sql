-- 2027년 업무의 수행 주기 표기만 통일합니다.
-- 담당자, 업무 ID, 가중치, 세부 내용은 변경하지 않습니다.
-- 이미 통일한 업무에는 다시 적용되지 않습니다.
with replacements (old_frequency, new_frequency) as (
  values
    ('1년 (신규 입사자 생기면 추가)', '1년'),
    ('6개월 교정', '6개월'),
    ('교육 발생 시(일과)', '수시'),
    ('교육 발생 시 (일과)', '수시'),
    ('매달(결재)', '매달'),
    ('매달(회계)', '매달'),
    ('수시(일과)', '수시'),
    ('연간(회계)', '1년'),
    ('요청 시(일과)', '수시'),
    ('요청 시', '수시'),
    ('월 1회', '매달'),
    ('일과시간', '수시')
), changed as (
  update public.lab_duties as d
  set frequency = r.new_frequency
  from replacements as r
  where d.year = 2027
    and d.frequency = r.old_frequency
  returning d.code, d.kind, d.frequency
)
select code as "업무 ID", kind as "업무 유형", frequency as "통일된 수행 주기"
from changed
order by kind, code;
