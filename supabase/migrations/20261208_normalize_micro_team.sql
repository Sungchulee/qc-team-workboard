-- 소속 명칭을 인원마스터 선택지와 일치시킵니다.
-- 인원 및 업무의 기존 배정과 변경 이력은 바꾸지 않습니다.
update public.lab_people
set team = '미생물분석팀'
where team = '미생물시험팀';

update public.lab_duties
set allowed_teams = replace(allowed_teams, '미생물시험팀', '미생물분석팀')
where allowed_teams like '%미생물시험팀%';
