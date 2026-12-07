-- 인원별 일반 이관 및 연간 자동 로테이션 추천 제외 설정.
-- 기존 업무 배정과 이력은 그대로 둡니다.
alter table public.lab_people
  add column if not exists recommendation_excluded boolean not null default false;

-- 지원업무 전담 인원을 기본적으로 추천에서 제외합니다.
update public.lab_people
set recommendation_excluded = true
where job_role like '%지원업무%';

-- 더 이상 사용하지 않는 배정 기간은 비워 숨은 자격 제한을 해제합니다.
update public.lab_people
set start_date = null, end_date = null
where start_date is not null or end_date is not null;
