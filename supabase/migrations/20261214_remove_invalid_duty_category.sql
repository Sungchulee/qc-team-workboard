-- 2027년 업무의 잘못 입력된 세부 분류를 제거합니다.
-- 해당 업무와 담당자 배정은 유지하고 세부 분류만 미지정으로 바꿉니다.
with changed as (
  update public.lab_duties
  set category = ''
  where year = 2027
    and btrim(category) = 'ㅇㅇㅇㅇㅇㅇㅇㅇㅇ'
  returning code, title
)
select code as "업무 ID", title as "업무명"
from changed
order by code;
