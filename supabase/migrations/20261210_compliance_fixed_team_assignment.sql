-- A named Compliance team is sufficient for assigning its fixed/support duties.
-- Keep the existing assignment function, including later room SME and pipette fixes.
begin;
do $migration$
declare
  current_sql text;
  revised_sql text;
begin
  current_sql := pg_get_functiondef('public.lab_set_assignment(uuid,integer,text,uuid,text,date)'::regprocedure);
  revised_sql := replace(current_sql,
    'd.fixed_only and p.team = any(string_to_array(replace(d.allowed_teams,'' '',''''),'',''))',
    'd.allowed_teams <> '''' and p.team = any(string_to_array(replace(d.allowed_teams,'' '',''''),'',''))');
  if revised_sql = current_sql then
    if position('d.allowed_teams <> '''' and p.team = any(string_to_array' in current_sql) = 0 then
      raise exception '컴플라이언스팀 고정업무 배정 조건을 찾지 못했습니다. 현재 함수를 확인해 주세요';
    end if;
  else
    execute revised_sql;
  end if;
end;
$migration$;
commit;
