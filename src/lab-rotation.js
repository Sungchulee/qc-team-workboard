// Deterministic draft allocator. The server validates every proposed assignment before saving.
export function planLabYear({ people, duties, assignments, targetYear, mode = 'rotate' }) {
  const byId = new Map(people.map((p) => [p.id, p]))
  const dutyById = new Map(duties.map((d) => [d.id, d]))
  const prior = new Map(assignments.map((a) => [`${a.duty_id}:${a.assignment_role}:${a.slot}`, a.person_id]))
  const current = []
  const changes = []
  const gaps = []
  const roleOf = (d) => d.kind === 'equipment' ? 'deputy' : d.kind === 'group' ? 'member' : 'primary'
  const key = (d, role, slot) => `${d.id}:${role}:${slot}`
  const priorFor = (d, role, slot) => prior.get(key(d, role, slot)) || null
  const available = (p) => p && !p.is_hidden && p.employment === '재직'
  const isSME = (p) => p.job_role.includes('SME')
  const compliance = (p) => p.team.includes('컴플라이언스')
  const micro = (p) => p.team.includes('미생물')
  const microDuty = (d) => ['daily', 'equipment'].includes(d.kind) && d.area.includes('미생물')
    && d.allowed_teams.split(',').some((team) => team.includes('미생물'))
  const microPipette = (d) => d.kind === 'pipette' && (d.category.includes('미생물')
    || (d.area.includes('미생물') && d.allowed_teams.includes('미생물')))
  const meetsLevel = (p, d, role) => (d.kind === 'equipment' && role === 'primary')
    || microPipette(d)
    || ((d.kind !== 'pipette' || d.category !== '일반QC' || (Number(p.level) || 0) >= 3)
      && (d.min_level == null || (Number(p.level) || 0) >= Number(d.min_level)))
  const teamAllowed = (p, d, role) => {
    if (!d.allowed_teams) return true
    return d.allowed_teams.split(',').map((team) => team.trim()).some((team) =>
      ['QC 공통', 'QC 전체'].includes(team) || team === p.team
      || (team === '제품분석팀' && /^제품분석.*팀$/.test(p.team))
      || (['미생물시험팀', '미생물분석팀'].includes(team) && ['미생물시험팀', '미생물분석팀'].includes(p.team))
      || (team === '제품분석팀 SME' && /^제품분석.*팀$/.test(p.team) && isSME(p))
      || (team === '시험검체실 SME' && isSME(p)))
  }
  const sameDuty = (d, id) => current.some((a) => a.duty_id === d.id && a.person_id === id)
  const workload = (id) => current.reduce((n, a) => {
    const d = dutyById.get(a.duty_id)
    return n + (a.person_id === id && d && d.kind !== 'group' && !(d.kind === 'equipment' && a.assignment_role === 'primary')
      ? Number(d.slot_weights?.[String(a.slot)] ?? (d.code === 'FIX-SUP-비정규' && a.slot === 2 ? 0.2 : d.weight ?? 1)) : 0)
  }, 0)
  const pipetteCount = (id) => current.filter((a) => a.person_id === id && dutyById.get(a.duty_id)?.kind === 'pipette'
    && dutyById.get(a.duty_id)?.category === '일반QC').length
  const eligible = (p, d, role) => {
    if (!available(p) || p.job_role !== '시험자' || sameDuty(d, p.id) || !teamAllowed(p, d, role) || !meetsLevel(p, d, role)
      || (['daily', 'equipment'].includes(d.kind) && micro(p) !== microDuty(d))
      || (p.recommendation_excluded ?? p.job_role.includes('지원업무'))) return false
    if (d.kind === 'equipment') {
      if (role === 'primary') return false // Existing primary SME assignments are retained separately; never auto-select a new primary.
      if (microDuty(d)) return p.equipment_allowed
      if (!p.equipment_allowed || compliance(p) || micro(p) || isSME(p)) return false
      return true
    }
    if (d.kind === 'daily') {
      if (!p.daily_allowed) return false
      if (compliance(p)) return Boolean(d.allowed_teams.trim())
      return true
    }
    if (d.kind === 'group') return p.group_allowed && !compliance(p) && !micro(p) && !isSME(p)
      && !p.job_role.includes('팀장') && !current.some((a) => a.person_id === p.id && dutyById.get(a.duty_id)?.kind === 'group')
    if (d.kind === 'pipette') {
      if (microPipette(d)) return micro(p)
      if (d.category !== '일반QC') return p.equipment_allowed
      return p.equipment_allowed && (p.level || 0) >= 3 && !compliance(p) && !micro(p) && !isSME(p) && pipetteCount(p.id) < 2
    }
    return d.kind === 'fixed' && !compliance(p)
      && (p.daily_allowed || p.equipment_allowed || p.group_allowed)
  }
  const place = (d, role, slot, personId) => {
    if (personId) current.push({ duty_id: d.id, code: d.code, assignment_role: role, slot, person_id: personId })
    const oldId = priorFor(d, role, slot)
    if (oldId !== personId) changes.push({ duty: d, role, slot, from: oldId, to: personId })
    if (!personId) gaps.push({ duty: d, role, slot, from: oldId, reason: d.fixed_only || (d.kind === 'equipment' && role === 'primary')
      ? '고정·SME 담당은 관리자 지정 필요' : '적격 후보 없음' })
  }
  const slots = duties.filter((d) => d.active && d.kind !== 'group').flatMap((d) => {
    const entries = d.kind === 'equipment' ? [{ duty: d, role: 'primary', slot: 1 }] : []
    for (let slot = 1; slot <= d.slots; slot++) entries.push({ duty: d, role: roleOf(d), slot })
    return entries
  })
  // Changing-room access is not yet in the online personnel master; retain its known assignee.
  const fixed = (x) => x.duty.fixed_only || microDuty(x.duty)
    || (x.duty.kind === 'equipment' && x.role === 'deputy' && x.duty.allowed_teams.includes('컴플라이언스'))
    || (x.duty.kind === 'pipette' && x.duty.category !== '일반QC')
    || ['DY-001','DY-002'].includes(x.duty.code)
    || (x.duty.kind === 'equipment' && x.role === 'primary')
  if (mode === 'fill') {
    for (const x of slots) {
      const personId = priorFor(x.duty, x.role, x.slot)
      if (personId) current.push({ duty_id: x.duty.id, code: x.duty.code, assignment_role: x.role, slot: x.slot, person_id: personId })
      else if (fixed(x)) place(x.duty, x.role, x.slot, null)
    }
  } else {
    for (const x of slots.filter(fixed)) {
      const id = priorFor(x.duty, x.role, x.slot)
      const p = byId.get(id)
      // Primary equipment owners are outside the annual rotation. Carry the
      // exact prior assignment forward even when personnel attributes change;
      // administrators review and change primary owners separately.
      if (x.duty.kind === 'equipment' && x.role === 'primary') {
        place(x.duty, x.role, x.slot, id)
        continue
      }
      const keepExistingFixed = (x.duty.fixed_only || microDuty(x.duty)
        || (x.duty.kind === 'pipette' && x.duty.category !== '일반QC')
        || ['DY-001','DY-002'].includes(x.duty.code)
        || (x.duty.kind === 'equipment' && x.role === 'deputy' && x.duty.allowed_teams.includes('컴플라이언스')))
        && available(p) && meetsLevel(p, x.duty, x.role) && teamAllowed(p, x.duty, x.role)
      place(x.duty, x.role, x.slot, id && (keepExistingFixed || eligible(p, x.duty, x.role)) ? id : null)
    }
  }
  const flexible = slots.filter((x) => mode === 'fill' ? !priorFor(x.duty, x.role, x.slot) && !fixed(x) : !fixed(x))
    .sort((a, b) => {
      const priority = { equipment: 0, daily: 1, pipette: 2, fixed: 3 }
      const pa = priority[a.duty.kind], pb = priority[b.duty.kind]
      if (pa !== pb) return pa - pb
      const count = (x) => people.filter((p) => available(p) && eligible(p, x.duty, x.role)).length
      return count(a) - count(b) || a.duty.code.localeCompare(b.duty.code) || a.slot - b.slot
    })
  for (const x of flexible) {
    const oldId = priorFor(x.duty, x.role, x.slot)
    const pool = people.filter((p) => eligible(p, x.duty, x.role))
    if (!pool.length) { place(x.duty, x.role, x.slot, null); continue }
    pool.sort((a, b) => {
      const repeat = (p) => mode === 'rotate' && p.id === oldId ? 10000 : 0
      const load = (p) => workload(p.id) * 100
      const pipetteNew = (p) => x.duty.kind === 'pipette' ? -(Number((p.hire_date || p.join_month || '').slice(0, 4)) || 0) : 0
      return repeat(a) + load(a) + pipetteNew(a) - repeat(b) - load(b) - pipetteNew(b)
        || a.name.localeCompare(b.name, 'ko')
    })
    place(x.duty, x.role, x.slot, pool[0].id)
  }
  const groups = duties.filter((d) => d.active && d.kind === 'group').sort((a, b) => a.code.localeCompare(b.code))
  if (mode === 'fill') {
    for (const d of groups) for (const a of assignments.filter((a) => a.duty_id === d.id)) {
      current.push({ duty_id: d.id, code: d.code, assignment_role: 'member', slot: a.slot, person_id: a.person_id })
    }
  }
  const groupPeople = people.filter((p) => groups.length && eligible(p, groups[0], 'member')).sort((a, b) => a.name.localeCompare(b.name, 'ko'))
  for (const p of groupPeople) {
    const choices = groups.filter((d) => eligible(p, d, 'member') && current.filter((a) => a.duty_id === d.id).length < d.slots)
    choices.sort((a, b) => {
      const size = (d) => current.filter((x) => x.duty_id === d.id).length
      const priorGroup = (d) => assignments.some((x) => x.person_id === p.id && x.duty_id === d.id)
      return size(a) - size(b) || (mode === 'rotate' ? Number(priorGroup(a)) - Number(priorGroup(b)) : 0) || a.code.localeCompare(b.code)
    })
    const d = choices[0]
    if (!d) continue
    const used = new Set(current.filter((a) => a.duty_id === d.id).map((a) => a.slot))
    const slot = Array.from({ length: d.slots }, (_, i) => i + 1).find((n) => !used.has(n))
    place(d, 'member', slot, p.id)
  }
  // Group slots are capacity, not vacancies; the server records actual year-over-year roster changes.
  return { assignments: current, changes, gaps, repeatedEquipment: current.filter((a) => dutyById.get(a.duty_id)?.kind === 'equipment' && a.assignment_role === 'deputy' && priorFor(dutyById.get(a.duty_id), 'deputy', a.slot) === a.person_id).length }
}
