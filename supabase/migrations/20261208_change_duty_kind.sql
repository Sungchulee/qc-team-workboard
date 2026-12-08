-- 담당자가 있는 업무의 유형 변경은 한 번의 트랜잭션으로 배정 해제와 이력을 남깁니다.
-- 기존 업무 ID는 변경하지 않고, 새 유형에 맞는 담당자는 관리자 화면에서 다시 지정합니다.
create or replace function public.lab_change_duty_kind(
  p_duty_id uuid, p_values jsonb, p_reason text, p_effective_date date
) returns public.lab_duties
language plpgsql security definer set search_path = public as $$
declare
  duty public.lab_duties%rowtype;
  new_kind text;
begin
  if not public.is_admin() then
    raise exception '관리자만 업무 유형을 변경할 수 있습니다';
  end if;
  select * into duty from public.lab_duties where id = p_duty_id for update;
  if not found then raise exception '업무를 찾지 못했습니다'; end if;
  new_kind := p_values->>'kind';
  if new_kind is null or new_kind not in ('daily','equipment','pipette','fixed','group')
    or new_kind = duty.kind then
    raise exception '변경할 업무 유형을 확인해 주세요';
  end if;
  if p_effective_date is null or extract(year from p_effective_date)::integer <> duty.year then
    raise exception '적용일은 해당 운영 연도여야 합니다';
  end if;
  if length(btrim(coalesce(p_reason,''))) < 2 then
    raise exception '유형 변경 사유를 2자 이상 입력해 주세요';
  end if;

  insert into public.lab_assignment_events
    (duty_id, assignment_role, slot, from_person_id, to_person_id,
     effective_date, reason, changed_by)
  select a.duty_id, a.assignment_role, a.slot, a.person_id, null,
    p_effective_date,
    format('업무유형 변경 (%s → %s): %s', duty.kind, new_kind, btrim(p_reason)),
    auth.uid()
  from public.lab_assignments a where a.duty_id = duty.id;
  delete from public.lab_assignments where duty_id = duty.id;

  update public.lab_duties set
    kind = new_kind,
    title = btrim(p_values->>'title'),
    area = btrim(coalesce(p_values->>'area','')),
    category = btrim(coalesce(p_values->>'category','')),
    frequency = btrim(coalesce(p_values->>'frequency','')),
    detail = btrim(coalesce(p_values->>'detail','')),
    slots = (p_values->>'slots')::integer,
    min_level = (p_values->>'min_level')::integer,
    weight = (p_values->>'weight')::numeric,
    allowed_teams = btrim(coalesce(p_values->>'allowed_teams','')),
    fixed_only = (p_values->>'fixed_only')::boolean,
    active = (p_values->>'active')::boolean
  where id = duty.id returning * into duty;
  return duty;
end;
$$;

revoke all on function public.lab_change_duty_kind(uuid,jsonb,text,date) from public, anon;
grant execute on function public.lab_change_duty_kind(uuid,jsonb,text,date) to authenticated;
