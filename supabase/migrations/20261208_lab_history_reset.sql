-- 운영 연도별 변경이력의 화면 초기화 시점입니다. 원본 이벤트는 삭제하지 않습니다.
alter table public.lab_years add column if not exists history_reset_at timestamptz;
