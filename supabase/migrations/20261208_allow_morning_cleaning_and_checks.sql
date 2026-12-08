-- 아침 청소·정리와 옛 '기기점검' 일일업무의 상호 배제 규칙만 제거합니다.
-- 시험자 업무량 권고는 앱에서 아침 시간대 3건 이상일 때 표시합니다.
-- 다른 자격·소속·Level 검증 및 기존 배정/이력은 유지합니다.
do $migration$
declare
  function_sql text;
  original_sql text;
  category_name text;
  error_message text;
  matched text[];
  first_pos integer;
  end_offset integer;
  old_block text;
begin
  select pg_get_functiondef('public.lab_set_assignment(uuid,integer,text,uuid,text,date)'::regprocedure)
    into function_sql;
  original_sql := function_sql;

  foreach category_name in array array['청소/정리', '기기점검'] loop
    error_message := case category_name
      when '청소/정리' then '아침 기기점검과 청소는 함께 배정할 수 없습니다'
      else '아침 청소와 기기점검은 함께 배정할 수 없습니다'
    end;
    select regexp_match(function_sql,
      'if[[:space:]]+d[.]category[[:space:]]*=[[:space:]]*''' || category_name ||
      '''[[:space:]]+and[[:space:]]+exists[[:space:]]*[(]', 'i') into matched;

    if matched is null then
      if position(error_message in function_sql) > 0 then
        raise exception '기존 아침업무 배정 규칙을 찾지 못했습니다: %', category_name;
      end if;
      continue;
    end if;

    first_pos := position(matched[1] in function_sql);
    end_offset := position('end if;' in lower(substr(function_sql, first_pos)));
    if first_pos = 0 or end_offset = 0 or end_offset > 1500 then
      raise exception '기존 아침업무 배정 규칙의 범위를 확인할 수 없습니다: %', category_name;
    end if;
    old_block := substr(function_sql, first_pos, end_offset + length('end if;') - 1);
    if position(error_message in old_block) = 0 then
      raise exception '예상한 배정 오류 문구와 일치하지 않습니다: %', category_name;
    end if;
    function_sql := left(function_sql, first_pos - 1)
      || substr(function_sql, first_pos + end_offset + length('end if;') - 1);
  end loop;

  if function_sql <> original_sql then
    execute function_sql;
  end if;
end;
$migration$;
