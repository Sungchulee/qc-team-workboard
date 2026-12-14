import './lab.css'
import { planLabYear } from './lab-rotation.js'
import { buildLabWorkbook } from './lab-xlsx.js'

const KINDS = { daily: '아침 청소·정리·검토', equipment: '기기 정·부', fixed: '고정·지원', pipette: '피펫', group: '조편성' }
const TYPES = Object.keys(KINDS)
const EQUIPMENT_MORNING = '기기 부 담당: 매일 아침 장비 주변 청소 및 점검'
const EQUIPMENT_FREQUENCY = '시험기기 인수인계 자료 및 시험기기 LIMS 관리 참고'
const GROUP_TASKS = [
  ['폐액 처리', '적어도 주 1회'],
  ['시약 폐기', '폐액 처리 시'],
  ['신규 입고 초자 세척', '필요 시'],
  ['생수통 교체', '필요 시'],
  ['택배 운반', '필요 시'],
  ['전개용매 제조', '매일'],
  ['폐기 문서 이관', '필요 시'],
]
const ROLES = ['부서장', '팀장', 'SME/중간관리자', '시험자']
const roleCategory = (role) => /부서장/.test(role) ? '부서장' : /팀장/.test(role) ? '팀장'
  : /SME|중간관리자|코디네이터/.test(role) ? 'SME/중간관리자' : '시험자'
const PERSON_TEAMS = ['제품분석1팀', '제품분석2팀', '제품분석3팀', '원자재분석팀', '컴플라이언스팀', '미생물분석팀', '품질관리부']
const DUTY_TEAMS = [['제품분석1팀', '제품분석1팀'], ['제품분석2팀', '제품분석2팀'],
  ['제품분석3팀', '제품분석3팀'], ['제품분석팀', '제품분석팀 (1·2·3팀)'],
  ['원자재분석팀', '원자재분석팀'], ['컴플라이언스팀', '컴플라이언스팀'],
  ['미생물분석팀', '미생물분석팀'], ['QC 전체', '품질관리부 (QC 전체)']]
const ROOM_SME_ROOMS = [
  ['hplc_gc', 'HPLC / GC'],
  ['chemistry', '이화학시험실'],
  ['general_equipment', '일반기기실'],
  ['sample_storage', '시험검체보관실'],
  ['retained_sample_storage', '보관검체실'],
  ['icp_weighing', 'ICP / 칭량실'],
  ['hood_washing_glassware', '후드 / 세척 / 초자실'],
  ['reagent_standard_storage', '시약·표준품 보관실'],
  ['stability_storage', '안정성 검체 보관실'],
  ['microbiology', '미생물시험실'],
]
const roomForArea = (area = '') => {
  if (/미생물/.test(area)) return 'microbiology'
  if (/안정성/.test(area)) return 'stability_storage'
  if (/시약|표준품/.test(area)) return 'reagent_standard_storage'
  if (/보관검체실/.test(area)) return 'retained_sample_storage'
  if (/검체\s*보관/.test(area)) return 'sample_storage'
  if (/HPLC|GC/.test(area)) return 'hplc_gc'
  if (/ICP|칭량/.test(area)) return 'icp_weighing'
  if (/일반기기/.test(area)) return 'general_equipment'
  if (/이화학/.test(area)) return 'chemistry'
  if (/후드|세척|초자/.test(area)) return 'hood_washing_glassware'
  return ''
}
const esc = (x) => String(x ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }

export function createLabManagement(supabase, currentProfile) {
  const state = { people: [], duties: [], assignments: [], events: [], years: [], roomSmes: [], roomSmesReady: true, smeSyncReady: false, slotWeightsReady: false, morningFlagReady: false, year: 2027, published: false, tab: 'overview', kind: 'all', search: '', personSearch: '', showInactiveDuties: false, showArchivedHistory: false, personId: '', personFilter: '시험자', selectedPersonIds: new Set(), loaded: false, error: '', notice: '', showHidden: false, proposal: null }
  const root = document.querySelector('#labTrack')
  const admin = currentProfile.role === 'admin'
  const guest = currentProfile.role === 'guest'
  const readableTable = (table) => guest ? `qflow_public_${table}` : table
  const peopleById = () => new Map(state.people.map((p) => [p.id, p]))
  const dutiesById = () => new Map(state.duties.map((d) => [d.id, d]))
  const name = (id) => peopleById().get(id)?.name || '미배정'
  const roleOf = (d) => d.kind === 'equipment' ? 'deputy' : d.kind === 'group' ? 'member' : 'primary'
  const groupTasks = (print = false) => `<div class="lab-group-tasks ${print ? 'lab-group-tasks-print' : ''}"><b>조편성 인원 공통 수행업무</b><div>${GROUP_TASKS.map(([task, frequency]) => `<span><strong>${esc(task)}</strong> · ${esc(frequency)}</span>`).join('')}</div></div>`
  const assigned = (d, role, slot = 1) => state.assignments.find((a) => a.duty_id === d.id && a.assignment_role === role && a.slot === slot)
  const dutyWeight = (d, role, slot = 1) => d?.kind === 'equipment' && role === 'primary' ? 0
    : Number(d?.slot_weights?.[String(slot)] ?? (d?.code === 'FIX-SUP-비정규' && slot === 2 ? 0.2 : d?.weight ?? 1))
  const slotWeightText = (d) => Object.entries(d.slot_weights || (d.code === 'FIX-SUP-비정규' ? { 1: 0.3, 2: 0.2 } : {}))
    .map(([slot, weight]) => `${slot}번 ${scoreText(Number(weight))}점`).join(' · ')
  const dutyFrequency = (d) => d.kind === 'equipment' ? EQUIPMENT_FREQUENCY : d.frequency
  const scoreText = (value) => Number(value.toFixed(2)).toLocaleString('ko-KR', { maximumFractionDigits: 2 })
  const dutyValues = (field) => [...new Set(state.duties.filter((d) => d.active).map((d) => d[field]?.trim()).filter(Boolean))]
    .sort((a, b) => a.localeCompare(b, 'ko-KR', { numeric: true }))
  const dutyOptions = (field, extra = []) => [...new Set([...extra, ...dutyValues(field)])]
    .sort((a, b) => a.localeCompare(b, 'ko-KR', { numeric: true }))
    .map((value) => `<option value="${esc(value)}">${esc(value)}</option>`).join('')
  const personMetrics = (id) => state.assignments.reduce((result, a) => {
    const d = state.duties.find((item) => item.id === a.duty_id && item.active)
    if (a.person_id === id && d) { result.count++; result.score += dutyWeight(d, a.assignment_role, a.slot) }
    return result
  }, { count: 0, score: 0 })
  const workload = (id) => state.assignments.reduce((score, a) => {
    const d = state.duties.find((item) => item.id === a.duty_id && item.active)
    return score + (a.person_id === id && d && d.kind !== 'group' && !(d.kind === 'equipment' && a.assignment_role === 'primary') ? dutyWeight(d, a.assignment_role, a.slot) : 0)
  }, 0)
  const isAvailable = (p) => p.employment === '재직' && !p.is_hidden
  const isSME = (p) => p.job_role.includes('SME')
  const isCompliance = (p) => p.team.includes('컴플라이언스')
  const complianceDeputy = (p, d, role) => d.kind === 'equipment' && role === 'deputy'
    && isCompliance(p) && isSME(p)
    && d.allowed_teams.split(',').some((team) => team.trim().includes('컴플라이언스'))
  const complianceFixed = (p, d, role) => d.kind === 'fixed' && role === 'primary'
    && isCompliance(p) && roleCategory(p.job_role) === 'SME/중간관리자'
    && d.allowed_teams.split(',').map((team) => team.trim()).includes(p.team)
  const isMicro = (p) => p.team.includes('미생물')
  const isMicroDuty = (d) => ['daily', 'equipment'].includes(d.kind) && d.area.includes('미생물')
    && d.allowed_teams.split(',').some((team) => team.includes('미생물'))
  const isMicroPipette = (d) => d.kind === 'pipette' && (d.category.includes('미생물')
    || (d.area.includes('미생물') && d.allowed_teams.includes('미생물')))
  const minimumLevel = (d) => d.min_level == null ? null : Number(d.min_level)
  const meetsLevel = (p, d, role) => (d.kind === 'equipment' && role === 'primary')
    || complianceFixed(p, d, role)
    || isMicroPipette(d)
    || ((d.kind !== 'pipette' || d.category !== '일반QC' || (Number(p.level) || 0) >= 3)
      && (minimumLevel(d) === null || (Number(p.level) || 0) >= minimumLevel(d)))
  const teamAllowed = (p, d, role) => {
    if (!d.allowed_teams) return true
    return d.allowed_teams.split(',').map((team) => team.trim()).some((team) =>
      ['QC 공통', 'QC 전체'].includes(team) || team === p.team
      || (team === '제품분석팀' && /^제품분석.*팀$/.test(p.team))
      || (['미생물시험팀', '미생물분석팀'].includes(team) && ['미생물시험팀', '미생물분석팀'].includes(p.team))
      || (team === '제품분석팀 SME' && /^제품분석.*팀$/.test(p.team) && isSME(p))
      || (team === '시험검체실 SME' && isSME(p)))
  }
  const isEligible = (p, d, role, slot = 1) => {
    if (!isAvailable(p) || !teamAllowed(p, d, role) || !meetsLevel(p, d, role)) return false
    if (['daily', 'equipment'].includes(d.kind) && isMicro(p) !== isMicroDuty(d)) return false
    if (state.assignments.some((a) => a.duty_id === d.id && a.person_id === p.id && (a.slot !== slot || a.assignment_role !== role))) return false
    if (d.kind === 'equipment' && role === 'primary') return roleCategory(p.job_role) === 'SME/중간관리자'
    if (roleCategory(p.job_role) !== '시험자' && !complianceDeputy(p, d, role)
      && !complianceFixed(p, d, role)) return false
    if (d.kind === 'equipment') {
      if (isMicroDuty(d)) return p.equipment_allowed
      return (p.equipment_allowed || complianceDeputy(p, d, role)) && !isMicro(p)
    }
    if (d.kind === 'daily') {
      if (!p.daily_allowed) return false
      if (isCompliance(p)) return Boolean(d.allowed_teams.trim())
      return true
    }
    if (d.kind === 'group') return p.group_allowed && !isCompliance(p) && !isMicro(p)
      && !state.assignments.some((a) => a.person_id === p.id && state.duties.some((x) => x.id === a.duty_id && x.kind === 'group' && x.id !== d.id))
    if (d.kind === 'pipette') {
      if (isMicroPipette(d)) return isMicro(p)
      if (d.category !== '일반QC') return p.equipment_allowed
      return p.equipment_allowed && p.level >= 3 && !isCompliance(p) && !isMicro(p)
        && state.assignments.filter((a) => a.person_id === p.id && a.duty_id !== d.id && state.duties.some((x) => x.id === a.duty_id && x.active && x.kind === 'pipette' && x.category === '일반QC')).length < 2
    }
    return !isCompliance(p) || (d.kind === 'fixed'
      && d.allowed_teams.split(',').map((team) => team.trim()).includes(p.team))
  }
  const pipetteExclusionReasons = (p, d, role, slot) => {
    const reasons = []
    if (!isAvailable(p)) reasons.push(p.is_hidden ? '숨김 인원' : `재직 상태: ${p.employment}`)
    if (roleCategory(p.job_role) !== '시험자') reasons.push(`역할: ${roleCategory(p.job_role)}`)
    if (!teamAllowed(p, d, role)) reasons.push('대상 소속 아님')
    if (!meetsLevel(p, d, role)) reasons.push(`Level ${p.level ?? '미정'} · 최소 Level ${Math.max(d.category === '일반QC' ? 3 : 0, minimumLevel(d) ?? 0)} 미달`)
    if (state.assignments.some((a) => a.duty_id === d.id && a.person_id === p.id
      && (a.slot !== slot || a.assignment_role !== role))) reasons.push('동일 업무에 이미 배정')
    if (isMicroPipette(d) && !isMicro(p)) reasons.push('미생물 전용 피펫')
    if (!isMicroPipette(d) && !p.equipment_allowed) reasons.push('기기 부 참여 허용 해제')
    if (d.category === '일반QC') {
      if (isMicro(p) || isCompliance(p)) reasons.push('일반QC 개인 피펫 대상 소속 아님')
      const count = state.assignments.filter((a) => a.person_id === p.id && a.duty_id !== d.id
        && state.duties.some((x) => x.id === a.duty_id && x.active && x.kind === 'pipette' && x.category === '일반QC')).length
      if (count >= 2) reasons.push(`일반QC 피펫 이미 ${count}건 · 최대 2건`)
    }
    return reasons.join(' · ') || '기타 배정 조건 확인'
  }
  const fixedExclusionReasons = (p, d, role, slot) => {
    const reasons = []
    if (!isAvailable(p)) reasons.push(p.is_hidden ? '숨김 인원' : `재직 상태: ${p.employment}`)
    if (!d.allowed_teams.split(',').map((team) => team.trim()).includes(p.team)) reasons.push('업무 수정에서 대상 소속에 컴플라이언스팀 지정 필요')
    if (roleCategory(p.job_role) !== 'SME/중간관리자') reasons.push(`역할: ${roleCategory(p.job_role)} · 이 업무는 컴플라이언스팀 SME/중간관리자만 예외 허용`)
    if (state.assignments.some((a) => a.duty_id === d.id && a.person_id === p.id
      && (a.slot !== slot || a.assignment_role !== role))) reasons.push('동일 업무에 이미 배정')
    return reasons.join(' · ') || '업무 소속·자격 조건 확인'
  }
  const candidates = (d, role, slot) => state.people.filter((p) => isEligible(p, d, role, slot)).sort((a, b) => {
    if (d.kind === 'pipette' && a.join_month !== b.join_month) return String(b.join_month || '').localeCompare(String(a.join_month || ''))
    if (d.kind === 'group') {
      const count = (id) => state.assignments.filter((x) => x.duty_id === d.id && x.person_id === id).length
      if (count(a.id) !== count(b.id)) return count(a.id) - count(b.id)
    }
    return workload(a.id) - workload(b.id) || a.name.localeCompare(b.name, 'ko')
  })
  const readAll = async (table, configure) => {
    const rows = []
    for (let offset = 0; ; offset += 1000) {
      let query = supabase.from(readableTable(table)).select('*').range(offset, offset + 999)
      if (configure) query = configure(query)
      const { data, error } = await query
      if (error) throw error
      rows.push(...data)
      if (data.length < 1000) return rows
    }
  }

  async function load() {
    root.innerHTML = '<div class="loading">시험실관리 자료를 불러오는 중입니다…</div>'
    try {
      const [people, duties, assignments, events, years, roomSmesResult, roomSmeSummaryReady, slotWeightsReady, smeDutyRoomReady, smePersonReady, morningFlagsResult] = await Promise.all([
        readAll('lab_people', (q) => q.order(guest ? 'name' : 'source_code')),
        readAll('lab_duties', (q) => q.eq('year', state.year).order('code')),
        readAll('lab_assignments', (q) => q.order('id')),
        readAll('lab_assignment_events', (q) => q.order('id')),
        readAll('lab_years', (q) => q.order('year')),
        readAll('lab_room_smes', (q) => q.eq('year', state.year).order('room_key'))
          .then((data) => ({ data, ready: true }), () => ({ data: [], ready: false })),
        supabase.from(readableTable('lab_room_smes')).select('responsibilities').limit(1)
          .then(({ error }) => !error, () => false),
        supabase.from(readableTable('lab_duties')).select('slot_weights').limit(1)
          .then(({ error }) => !error, () => false),
        supabase.from('lab_duties').select('room_key').limit(1)
          .then(({ error }) => !error, () => false),
        supabase.from('lab_room_smes').select('person_id').limit(1)
          .then(({ error }) => !error, () => false),
        guest ? readAll('lab_morning', (q) => q.order('id'))
          .then((data) => ({ data, ready: true }), () => ({ data: [], ready: false }))
          : supabase.from('lab_duties').select('morning_required').limit(1)
            .then(({ error }) => ({ data: [], ready: !error }), () => ({ data: [], ready: false })),
      ])
      state.people = people
      state.selectedPersonIds = new Set([...state.selectedPersonIds].filter((id) => people.some((p) => p.id === id && !p.is_hidden)))
      state.morningFlagReady = morningFlagsResult.ready
      const morningFlags = new Map(morningFlagsResult.data.map((d) => [d.id, d.morning_required]))
      state.duties = guest && state.morningFlagReady
        ? duties.map((d) => ({ ...d, morning_required: morningFlags.get(d.id) ?? false })) : duties
      if (!people.some((p) => p.id === state.personId)) state.personId = people[0]?.id || ''
      const ids = new Set(duties.map((d) => d.id))
      state.assignments = assignments.filter((a) => ids.has(a.duty_id))
      state.events = events.filter((e) => ids.has(e.duty_id)).reverse()
      state.years = years
      state.roomSmes = roomSmesResult.data
      state.roomSmesReady = roomSmesResult.ready && roomSmeSummaryReady
      state.smeSyncReady = admin && smeDutyRoomReady && smePersonReady
      state.slotWeightsReady = slotWeightsReady
      state.published = years.find((y) => y.year === state.year)?.is_published || false
      state.error = ''
      state.loaded = true
    } catch (error) {
      state.error = error.code === '42P01' || error.code === 'PGRST205'
        ? '시험실관리 데이터베이스가 아직 준비되지 않았습니다. 관리자에게 초기 설정을 요청해 주세요.'
        : `시험실관리 자료를 불러오지 못했습니다. ${error.code ? `오류 코드: ${esc(error.code)}` : '잠시 후 다시 시도해 주세요.'}`
    }
    render()
  }

  const controls = () => `<div class="lab-toolbar">
    <div><h1>시험실관리 · ${state.year} <span class="lab-publish-badge ${state.published ? 'published' : ''}">${state.published ? '게시 확정' : '배정안 검토 중'}</span></h1><p>연간 부업무 배정 · 중도 변경은 관리자 확정 후 이력에 기록</p></div>
    <div class="lab-year-actions"><label>운영 연도 <select id="labYear">${state.years.map((y) => `<option value="${y.year}" ${y.year === state.year ? 'selected' : ''}>${y.year}</option>`).join('')}</select></label>${admin ? `<button class="secondary" data-lab-publish>${state.published ? '검토 상태로 전환' : '게시 확정'}</button>` : ''}<button class="secondary" data-lab-refresh>새로고침</button></div>
  </div><nav class="lab-tabs">${[
    ['overview', '현황'], ['duties', '전체 배정표'], ['people', '인원마스터'], ['smes', '실별 SME'], ['history', '변경이력'], ['print', 'A3 출력']
  ].map(([key, label]) => `<button type="button" data-lab-tab="${key}" class="${state.tab === key ? 'active' : ''}">${label}</button>`).join('')}</nav>`
  function render() {
    if (state.error) {
      root.innerHTML = `<section class="lab-panel"><h1>시험실관리</h1><p class="error">${state.error}</p><button class="primary" data-lab-refresh>다시 시도</button></section>`
    } else {
      root.innerHTML = `<section class="lab-shell">${controls()}${state.notice ? `<p class="lab-save-notice" role="status">${esc(state.notice)}</p>` : ''}${state.tab === 'overview' ? overview()
        : state.tab === 'duties' ? dutiesView() : state.tab === 'people' ? peopleView()
          : state.tab === 'smes' ? roomSmeSection() : state.tab === 'history' ? historyView() : printView()}</section>${admin ? assignmentDialog() + dutyDialog() + optionDialog() + proposalDialog() : ''}`
    }
    root.querySelector('[data-lab-refresh]').onclick = () => { state.notice = ''; load() }
    root.querySelectorAll('[data-lab-tab]').forEach((b) => { b.onclick = () => { state.notice = ''; state.tab = b.dataset.labTab; render() } })
    bind()
  }
  const gapCount = () => state.duties.filter((d) => d.active && d.kind !== 'group').reduce((n, d) => n + Array.from({ length: d.slots }, (_, i) => assigned(d, roleOf(d), i + 1) ? 0 : 1).reduce((a, b) => a + b, 0), 0)
  const issueReason = (a) => {
    const d = dutiesById().get(a.duty_id), p = peopleById().get(a.person_id)
    if (!d?.active || !p) return ''
    if (!isAvailable(p)) return p.is_hidden ? '삭제·숨김 인원에게 배정됨' : `${p.employment} 인원에게 배정됨`
    if (!teamAllowed(p, d, a.assignment_role)) return '업무 대상 소속과 불일치'
    if (['daily', 'equipment'].includes(d.kind) && isMicro(p) !== isMicroDuty(d)) return '미생물실 전용·일반 QC 업무 구분 확인'
    if (!meetsLevel(p, d, a.assignment_role)) return `Level ${p.level ?? '미정'} · 최소 Level ${minimumLevel(d) ?? 3} 미달`
    if (d.kind === 'equipment' && a.assignment_role === 'deputy' && !p.equipment_allowed
      && !complianceDeputy(p, d, a.assignment_role)) return '기기 부 담당 참여 허용 확인'
    return ''
  }
  const issues = () => state.assignments.filter((a) => issueReason(a))
  const roomSmeRows = () => ROOM_SME_ROOMS.map(([room_key, room_name]) => {
    const stored = state.roomSmes.find((item) => item.room_key === room_key)
    return { room_key, room_name: stored?.room_name || room_name,
      sme_name: stored?.sme_name ?? '', person_id: stored?.person_id || '', responsibilities: stored?.responsibilities ?? '',
      installed: !['retained_sample_storage', 'microbiology'].includes(room_key) || Boolean(stored) }
  })
  function roomSmeSection() {
    const smePeople = state.people.filter((p) => isAvailable(p) && roleCategory(p.job_role) === 'SME/중간관리자')
      .sort((a, b) => a.name.localeCompare(b.name, 'ko'))
    return `<section class="lab-panel"><h2>실별 SME 지정 · ${state.year}</h2><p>SME를 저장하면 연동된 기기 정 담당도 갱신하고 변경이력에 기록합니다. 새 SME가 기존 부 담당이면 이전 정 담당과 정·부를 교체합니다. 대상 소속과 다른 장비는 배정 후 ‘인원 변동 확인’에 표시됩니다.${!state.smeSyncReady ? ' 이 기능을 사용하려면 실별 SME 자동 연동 SQL을 적용해 주세요.' : ''}</p><div class="lab-room-sme-grid">${roomSmeRows().map((row) => {
      const sameName = smePeople.filter((p) => p.name === row.sme_name)
      const matched = smePeople.find((p) => p.id === row.person_id) || (sameName.length === 1 ? sameName[0] : null)
      const linked = state.duties.filter((d) => d.active && d.kind === 'equipment' && d.room_key === row.room_key).length
      const options = row.room_key === 'microbiology' ? smePeople.filter((p) => isMicro(p)) : smePeople
      return `<form class="lab-room-sme-row" data-lab-room-sme="${esc(row.room_key)}"><b>${esc(row.room_name)}${state.smeSyncReady && row.installed ? ` · 연동 장비 ${linked}건` : ''}</b>${admin ? `<select name="person_id" aria-label="${esc(row.room_name)} SME" required ${state.smeSyncReady && row.installed ? '' : 'disabled'}><option value="">${row.sme_name ? `기존: ${esc(row.sme_name)} · 인원 확인 필요` : 'SME 선택'}</option>${options.map((p) => `<option value="${p.id}" ${matched?.id === p.id ? 'selected' : ''}>${esc(p.name)} · ${esc(p.team)}</option>`).join('')}</select><textarea name="responsibilities" aria-label="${esc(row.room_name)} 담당 업무 요약" maxlength="300" rows="2" placeholder="담당 업무를 간략히 입력" ${row.installed ? '' : 'disabled'}>${esc(row.responsibilities)}</textarea><button type="submit" class="secondary" ${state.smeSyncReady && row.installed ? '' : 'disabled'}>저장</button>${row.installed ? '' : '<small>실별 SME 연동 SQL 적용 후 설정할 수 있습니다.</small>'}` : `<span>${esc(row.sme_name || '미지정')}</span><span class="lab-room-sme-summary">${esc(row.responsibilities || '업무 요약 미작성')}</span>`}</form>`
    }).join('')}</div></section>`
  }
  async function saveRoomSme(event) {
    event.preventDefault()
    if (!admin || !state.smeSyncReady) return
    const form = event.currentTarget
    const room = roomSmeRows().find((item) => item.room_key === form.dataset.labRoomSme)
    if (!room || !room.installed) return
    const personId = form.elements.person_id.value
    const responsibilities = form.elements.responsibilities.value.trim()
    if (!personId) return alert('인원마스터에서 재직 중인 SME를 선택해 주세요.')
    const button = form.querySelector('[type="submit"]'); button.disabled = true
    const { data, error } = await supabase.rpc('lab_set_room_sme', { p_year: state.year,
      p_room_key: room.room_key, p_person_id: personId, p_responsibilities: responsibilities,
      p_effective_date: state.year === new Date().getFullYear() ? today() : `${state.year}-01-01` })
    button.disabled = false
    if (error) return alert(`실별 SME를 저장하지 못했습니다: ${error.message}`)
    state.notice = `${room.room_name} SME를 저장하고 기기 정 담당 ${data.updated}건을 갱신했습니다.${data.swapped ? ` 이 중 ${data.swapped}건은 기존 정·부 담당을 교체했습니다.` : ''}${data.mismatches?.length ? ` 대상 소속 불일치 ${data.mismatches.length}건을 인원 변동 확인에서 검토해 주세요.` : ''}${data.skipped?.length ? ` 중복 배정으로 제외된 장비 ${data.skipped.join(', ')}.` : ''}`
    await load()
  }
  function workloadAdvice() {
    const testers = state.people.filter((p) => isAvailable(p) && roleCategory(p.job_role) === '시험자'
      && /^(제품분석(?:[123])?팀|원자재분석팀)$/.test(p.team) && Number(p.level) >= 4
      && !(p.recommendation_excluded ?? p.job_role.includes('지원업무')))
    if (testers.length < 2) return { average: null, count: testers.length, high: [], low: [] }
    const average = testers.reduce((sum, p) => sum + personMetrics(p.id).score, 0) / testers.length
    if (average <= 0) return { average, count: testers.length, high: [], low: [] }
    const high = testers.filter((p) => personMetrics(p.id).score >= average * 1.1 - 1e-9)
    const low = testers.filter((p) => personMetrics(p.id).score <= average * 0.9 + 1e-9)
      .sort((a, b) => personMetrics(a.id).score - personMetrics(b.id).score || a.name.localeCompare(b.name, 'ko-KR'))
    return { average, count: testers.length, low,
      high: high.map((from) => {
        const score = personMetrics(from.id).score
        const moves = state.assignments.filter((a) => a.person_id === from.id).flatMap((a) => {
          const d = dutiesById().get(a.duty_id), weight = dutyWeight(d, a.assignment_role, a.slot)
          if (!d?.active || d.fixed_only || d.kind === 'fixed' || (d.kind === 'equipment' && a.assignment_role === 'primary') || weight <= 0) return []
          return low.filter((to) => {
            const recipientScore = personMetrics(to.id).score
            return score - recipientScore > weight
              && Math.abs(score - weight - average) + Math.abs(recipientScore + weight - average)
                < Math.abs(score - average) + Math.abs(recipientScore - average) - 1e-9
              && (!isMorningAssignment(a, d) || morningWork(to.id).length < 2)
              && isEligible(to, d, a.assignment_role, a.slot)
          }).map((to) => ({ a, d, to, weight,
            remainingGap: Math.abs(score - personMetrics(to.id).score - 2 * weight) }))
        }).sort((a, b) => personMetrics(a.to.id).score - personMetrics(b.to.id).score
          || a.remainingGap - b.remainingGap || a.d.title.localeCompare(b.d.title, 'ko-KR'))
        return { from, score, move: moves[0] || null }
      }).sort((a, b) => b.score - a.score || a.from.name.localeCompare(b.from.name, 'ko-KR')) }
  }
  const isDailyEquipmentCheck = (d) => d.kind === 'equipment'
    && !/할로겐\s*수분\s*측정기/i.test(d.title)
    && (/일일\s*점검/.test(`${d.title} ${d.detail || ''}`)
      || /^(?:pH\b|수분(?:\s|[(（]|$)|저울(?:\s|[(（]|$))/i.test(d.title.trim()))
  const isMorningDuty = (d) => state.morningFlagReady ? Boolean(d.morning_required)
    : d.kind === 'daily' || isDailyEquipmentCheck(d)
  const isMorningAssignment = (a, d) => isMorningDuty(d)
    && (d.kind !== 'equipment' || a.assignment_role === 'deputy')
  const morningWork = (personId) => state.assignments.filter((a) => a.person_id === personId)
    .map((a) => ({ a, d: dutiesById().get(a.duty_id) }))
    .filter(({ a, d }) => d?.active && isMorningAssignment(a, d))
  const morningTesters = () => state.people.filter((p) => isAvailable(p) && roleCategory(p.job_role) === '시험자' && !isMicro(p)
    && !(p.recommendation_excluded ?? p.job_role.includes('지원업무')))
  function morningAdvice() {
    const eligibleTesters = morningTesters()
    return eligibleTesters.map((from) => {
      const duties = morningWork(from.id)
      if (duties.length < 3) return null
      const pool = eligibleTesters.filter((to) => to.id !== from.id && isMicro(to) === isMicro(from)
        && morningWork(to.id).length < 2)
      const moves = duties.filter(({ d }) => !d.fixed_only).flatMap(({ a, d }) => pool
        .filter((to) => isEligible(to, d, a.assignment_role, a.slot))
        .map((to) => ({ a, d, to })))
        .sort((a, b) => morningWork(a.to.id).length - morningWork(b.to.id).length
          || personMetrics(a.to.id).score - personMetrics(b.to.id).score
          || a.d.title.localeCompare(b.d.title, 'ko-KR'))
      return { from, duties, move: moves[0] || null }
    }).filter(Boolean).sort((a, b) => b.duties.length - a.duties.length || a.from.name.localeCompare(b.from.name, 'ko-KR'))
  }
  function morningGapAdvice() {
    const testers = morningTesters()
    const morningCounts = new Map(testers.map((p) => [p.id, morningWork(p.id).length]))
    const used = new Set()
    return testers.filter((p) => morningCounts.get(p.id) === 0)
      .sort((a, b) => personMetrics(a.id).score - personMetrics(b.id).score || a.name.localeCompare(b.name, 'ko-KR'))
      .map((to) => {
        const candidates = []
        for (const d of state.duties.filter((d) => d.active && !d.fixed_only && isMorningDuty(d))) {
          const role = roleOf(d)
          for (let slot = 1; slot <= d.slots; slot++) {
            const a = assigned(d, role, slot)
            const key = `${d.id}:${role}:${slot}`
            if (used.has(key) || !isEligible(to, d, role, slot)) continue
            if (!a) candidates.push({ d, slot, role, key, priority: 1 })
            else if (morningCounts.get(a.person_id) >= 2) candidates.push({ d, slot, role, key,
              from: peopleById().get(a.person_id), priority: morningCounts.get(a.person_id) >= 3 ? 0 : 2 })
          }
        }
        candidates.sort((a, b) => a.priority - b.priority
          || (b.from ? morningCounts.get(b.from.id) : 0) - (a.from ? morningCounts.get(a.from.id) : 0)
          || dutyWeight(a.d, a.role, a.slot) - dutyWeight(b.d, b.role, b.slot)
          || a.d.title.localeCompare(b.d.title, 'ko-KR'))
        const move = candidates[0] || null
        if (move) {
          used.add(move.key)
          if (move.from) morningCounts.set(move.from.id, morningCounts.get(move.from.id) - 1)
        }
        return { to, move }
      })
  }
  function pipetteAdvice() {
    const testers = state.people.filter((p) => isAvailable(p) && roleCategory(p.job_role) === '시험자' && !isMicro(p)
      && !(p.recommendation_excluded ?? p.job_role.includes('지원업무')))
    const owned = (id) => state.assignments.filter((a) => a.person_id === id)
      .map((a) => ({ a, d: dutiesById().get(a.duty_id) }))
      .filter(({ d }) => d?.active && d.kind === 'pipette')
    return testers.map((from) => {
      const duties = owned(from.id)
      if (duties.length < 3) return null
      const moves = duties.filter(({ d }) => !d.fixed_only).flatMap(({ a, d }) => testers
        .filter((to) => to.id !== from.id && owned(to.id).length < 2 && isEligible(to, d, a.assignment_role, a.slot))
        .map((to) => ({ a, d, to })))
        .sort((a, b) => owned(a.to.id).length - owned(b.to.id).length
          || personMetrics(a.to.id).score - personMetrics(b.to.id).score
          || a.d.title.localeCompare(b.d.title, 'ko-KR'))
      return { from, duties, move: moves[0] || null }
    }).filter(Boolean).sort((a, b) => b.duties.length - a.duties.length || a.from.name.localeCompare(b.from.name, 'ko-KR'))
  }
  const isPairedHplc = (d) => d?.active && d.kind === 'equipment' && /^HPLC\b/i.test(d.title)
    && new Set([...d.title.matchAll(/\bHLC\s*[-‐‑–_]\s*\d{3,5}\b/gi)].map(([number]) => number.toUpperCase().replace(/\s|[‐‑–_]/g, '-'))).size >= 2
  const isScaleDuty = (d) => d?.active && d.kind === 'equipment' && /^저울(?:\s|[(（]|$)/.test(d.title)
  const isPhMoistureDuty = (d) => d?.active && d.kind === 'equipment'
    && (/^pH\b/i.test(d.title) || /^수분(?:\s|[(（]|$)/.test(d.title))
  function equipmentOverlapAdvice(matches, checkMorning = false) {
    const testers = state.people.filter((p) => isAvailable(p) && roleCategory(p.job_role) === '시험자' && !isMicro(p)
      && !(p.recommendation_excluded ?? p.job_role.includes('지원업무')))
    const owned = (id) => state.assignments.filter((a) => a.person_id === id && a.assignment_role === 'deputy')
      .map((a) => ({ a, d: dutiesById().get(a.duty_id) })).filter(({ d }) => matches(d))
    return testers.map((from) => {
      const duties = owned(from.id)
      if (duties.length < 2) return null
      const moves = duties.filter(({ d }) => !d.fixed_only).flatMap(({ a, d }) => testers
        .filter((to) => to.id !== from.id && owned(to.id).length === 0
          && (!checkMorning || morningWork(to.id).length < 2)
          && isEligible(to, d, a.assignment_role, a.slot))
        .map((to) => ({ a, d, to })))
        .sort((a, b) => personMetrics(a.to.id).score - personMetrics(b.to.id).score
          || a.d.title.localeCompare(b.d.title, 'ko-KR'))
      return { from, duties, move: moves[0] || null }
    }).filter(Boolean).sort((a, b) => b.duties.length - a.duties.length || a.from.name.localeCompare(b.from.name, 'ko-KR'))
  }
  const overlapRows = (items, label, empty) => items.length ? items.map(({ from, duties, move }) =>
    `<div class="lab-line"><span><b>${esc(from.name)} · ${esc(label)} ${duties.length}건</b><br>${duties.map(({ d }) => esc(d.title)).join(' · ')}${move ? `<br>이관 권고: ${esc(move.d.title)} → ${esc(move.to.name)} (현재 ${esc(label)} 0건 · ${scoreText(personMetrics(move.to.id).score)}점)` : '<br>현재 적격한 이관 후보 없음 · 수동 검토 필요'}</span>${admin && move ? `<button class="secondary" data-lab-open="${move.d.id}" data-lab-slot="${move.a.slot}" data-lab-role="${move.a.assignment_role}" data-lab-target="${move.to.id}">이관 검토</button>` : ''}</div>`
  ).join('') : `<p>${esc(empty)}</p>`
  function overview() {
    const assignedPeople = new Set(state.assignments.map((a) => a.person_id)).size
    const groupDutyIds = new Set(state.duties.filter((d) => d.active && d.kind === 'group').map((d) => d.id))
    const groupedPeople = new Set(state.assignments.filter((a) => groupDutyIds.has(a.duty_id) && a.assignment_role === 'member').map((a) => a.person_id))
    const ungroupedTesters = state.people.filter((p) => isAvailable(p) && roleCategory(p.job_role) === '시험자'
      && !isMicro(p) && !isCompliance(p) && !groupedPeople.has(p.id))
      .sort((a, b) => a.name.localeCompare(b.name, 'ko-KR'))
    const counts = TYPES.map((kind) => `<button class="lab-stat" data-lab-kind="${kind}"><small>${KINDS[kind]}</small><strong>${state.duties.filter((d) => d.kind === kind && d.active).length}</strong><span>업무 보기 →</span></button>`).join('')
    const gap = state.duties.filter((d) => d.active && d.kind !== 'group' && Array.from({ length: d.slots }, (_, i) => !assigned(d, roleOf(d), i + 1)).some(Boolean)).slice(0, 12)
    const advice = workloadAdvice()
    const morning = morningAdvice()
    const morningGaps = morningGapAdvice()
    const pipettes = pipetteAdvice()
    const hplcs = equipmentOverlapAdvice(isPairedHplc)
    const scales = equipmentOverlapAdvice(isScaleDuty, true)
    const phMoisture = equipmentOverlapAdvice(isPhMoistureDuty, true)
    const morningRows = morning.length ? morning.map(({ from, duties, move }) => {
      const daily = duties.filter(({ d }) => d.kind === 'daily')
      const equipment = duties.filter(({ d }) => d.kind === 'equipment')
      const other = duties.filter(({ d }) => !['daily', 'equipment'].includes(d.kind))
      return `<div class="lab-line"><span><b>${esc(from.name)} · 아침 시간대 ${duties.length}건 중복</b><br>${daily.length ? `아침업무 ${daily.length}건: ${daily.map(({ d }) => esc(d.title)).join(' · ')}` : ''}${daily.length && equipment.length ? '<br>' : ''}${equipment.length ? `장비 업무 ${equipment.length}건: ${equipment.map(({ d }) => esc(d.title)).join(' · ')}` : ''}${other.length ? `<br>기타 체크 업무 ${other.length}건: ${other.map(({ d }) => esc(d.title)).join(' · ')}` : ''}${move ? `<br>이관 권고: ${esc(move.d.title)} → ${esc(move.to.name)} (${scoreText(personMetrics(move.to.id).score)}점)` : '<br>현재 적격한 이관 후보 없음 · 수동 검토 필요'}</span>${admin && move ? `<button class="secondary" data-lab-open="${move.d.id}" data-lab-slot="${move.a.slot}" data-lab-role="${move.a.assignment_role}" data-lab-target="${move.to.id}">이관 검토</button>` : ''}</div>`
    }).join('') : '<p>아침 시간대 중복 배정이 없습니다.</p>'
    const morningGapRows = morningGaps.length ? morningGaps.map(({ to, move }) =>
      `<div class="lab-line"><span><b>${esc(to.name)} · 아침 시간대 업무 0건</b> (${scoreText(personMetrics(to.id).score)}점)${move ? `<br>${move.from ? `이관 권고: ${esc(move.from.name)} → ${esc(to.name)}` : `빈자리 배정 권고: ${esc(to.name)}`} · ${esc(move.d.title)} (${esc(move.d.area || '구역 미지정')})` : '<br>현재 적격한 빈자리·이관 후보 없음 · 수동 검토 필요'}</span>${admin && move ? `<button class="secondary" data-lab-open="${move.d.id}" data-lab-slot="${move.slot}" data-lab-role="${move.role}" data-lab-target="${to.id}">배정 검토</button>` : ''}</div>`
    ).join('') : '<p>아침 시간대 업무가 없는 시험자가 없습니다.</p>'
    const pipetteRows = pipettes.length ? pipettes.map(({ from, duties, move }) =>
      `<div class="lab-line"><span><b>${esc(from.name)} · 피펫 업무 ${duties.length}건</b><br>${duties.map(({ d }) => esc(d.title)).join(' · ')}${move ? `<br>이관 권고: ${esc(move.d.title)} → ${esc(move.to.name)} (현재 피펫 ${state.assignments.filter((a) => a.person_id === move.to.id && dutiesById().get(a.duty_id)?.kind === 'pipette').length}건)` : '<br>현재 적격한 이관 후보 없음 · 수동 검토 필요'}</span>${admin && move ? `<button class="secondary" data-lab-open="${move.d.id}" data-lab-slot="${move.a.slot}" data-lab-role="${move.a.assignment_role}" data-lab-target="${move.to.id}">이관 검토</button>` : ''}</div>`
    ).join('') : '<p>피펫 업무 3건 이상인 시험자가 없습니다.</p>'
    const hplcRows = overlapRows(hplcs, 'HPLC 묶음', 'HPLC 묶음을 2건 이상 맡은 시험자가 없습니다.')
    const scaleRows = overlapRows(scales, '저울 업무', '저울 업무를 2건 이상 맡은 시험자가 없습니다.')
    const phMoistureRows = overlapRows(phMoisture, 'pH·수분 업무', 'pH·수분 업무를 합쳐 2건 이상 맡은 시험자가 없습니다.')
    const recommendationGroups = [
      { key: 'morning', title: '아침 시간대', count: morning.length + morningGaps.length,
        summary: `중복 ${morning.length}명 · 업무 0건 ${morningGaps.length}명`,
        content: `<div class="lab-advice-subsection"><h3>아침 시간대 3건 이상</h3>${morningRows}</div><div class="lab-advice-subsection"><h3>아침 시간대 업무 0건</h3>${morningGapRows}</div>` },
      { key: 'equipment', title: '기기·피펫 중복', count: pipettes.length + hplcs.length + scales.length + phMoisture.length,
        summary: `피펫 ${pipettes.length}명 · HPLC ${hplcs.length}명 · 저울 ${scales.length}명 · pH·수분 ${phMoisture.length}명`,
        content: `<div class="lab-advice-subsection"><h3>피펫 3건 이상</h3>${pipetteRows}</div><div class="lab-advice-subsection"><h3>HPLC 묶음 2건 이상</h3>${hplcRows}</div><div class="lab-advice-subsection"><h3>저울 업무 2건 이상</h3>${scaleRows}</div><div class="lab-advice-subsection"><h3>pH·수분 합계 2건 이상</h3>${phMoistureRows}</div>` },
      { key: 'weight', title: '가중치 균형', count: advice.high.length + advice.low.length,
        summary: `평균 초과 ${advice.high.length}명 · 평균 미달 ${advice.low.length}명`,
        content: `<h3>가중치 이관 권고</h3><p>비교 대상 ${advice.count}명 · 평균 ${advice.average === null ? '계산 불가' : `${scoreText(advice.average)}점`} · 기준 ${advice.average === null ? '대상 부족' : `${scoreText(advice.average * 0.9)}~${scoreText(advice.average * 1.1)}점`}</p>${advice.high.length ? advice.high.map(({ from, score, move }) => `<div class="lab-line"><span><b>${esc(from.name)} · ${scoreText(score)}점 · 평균보다 높음</b> (평균 ${scoreText(advice.average)}점)${move ? `<br>${esc(move.d.area || '구역 미지정')} · ${esc(move.d.title)} (${scoreText(move.weight)}점) → ${esc(move.to.name)} · ${scoreText(personMetrics(move.to.id).score)}점 <small>이관 후 ${esc(from.name)} ${scoreText(score - move.weight)}점 / ${esc(move.to.name)} ${scoreText(personMetrics(move.to.id).score + move.weight)}점</small>` : '<br>낮은 점수의 적격 이관 후보 없음 · 수동 검토 필요'}</span>${admin && move ? `<button class="secondary" data-lab-open="${move.d.id}" data-lab-slot="${move.a.slot}" data-lab-role="${move.a.assignment_role}" data-lab-target="${move.to.id}">이관 검토</button>` : ''}</div>`).join('') : '<p>평균보다 10% 이상 높은 시험자가 없습니다.</p>'}<h4>평균보다 10% 이상 낮은 시험자</h4>${advice.low.length ? advice.low.map((p) => `<div class="lab-line"><span><b>${esc(p.name)} · ${scoreText(personMetrics(p.id).score)}점</b> (평균 ${scoreText(advice.average)}점) · 이관 대상 검토</span></div>`).join('') : '<p>평균보다 10% 이상 낮은 시험자가 없습니다.</p>'}` }
    ]
    const openGroup = recommendationGroups.find((group) => group.count > 0)?.key
    const recommendationCount = recommendationGroups.reduce((sum, group) => sum + group.count, 0)
    const advicePanel = `<section class="lab-panel lab-advice-panel">
      <div class="lab-advice-heading"><div><h2>시험자 업무량 배정 권고</h2><p>권고 항목을 확인하고 필요할 때 이관을 확정해 주세요.</p></div><strong>${recommendationCount}건 검토</strong></div>
      <div class="lab-advice-groups">${recommendationGroups.map((group) => `<details class="lab-advice-group" ${group.key === openGroup ? 'open' : ''}><summary><span><b>${group.title}</b><small>${group.summary}</small></span><strong class="${group.count ? 'has-issues' : ''}">${group.count}건</strong></summary><div class="lab-advice-content">${group.content}</div></details>`).join('')}</div>
      <details class="lab-advice-rules"><summary>권고 기준 보기</summary><ul>
        <li>일반 QC 재직 시험자만 비교하며 미생물팀과 일반 추천 제외 인원은 제외합니다.</li>
        <li>‘아침 시간대 업무’로 체크한 배정을 합쳐 3건부터 권고하고, 체크된 업무가 0건인 시험자도 표시합니다.</li>
        <li>피펫은 3건부터, 두 대 묶음 HPLC와 저울 및 pH·수분은 각각 2건부터 권고합니다. 단독 HPLC 한 대는 중복 판단에서 제외합니다.</li>
        <li>가중치는 제품분석팀·원자재분석팀의 Level 4 이상 시험자를 비교하여 평균의 ±10%를 벗어나면 표시합니다. 이관 후보는 낮은 점수 순서와 소속·Level·참여 자격·아침 시간대 최대 2건을 함께 확인합니다.</li>
      </ul></details>
      <p class="lab-muted">권고는 자동 배정이 아닙니다. 관리자 확인 후 이관을 확정해 주세요.</p>
    </section>`
    return `<div class="lab-metrics"><div class="lab-stat"><small>등록 인원</small><strong>${state.people.length}</strong><span>업무 보유 ${assignedPeople}명</span></div><div class="lab-stat"><small>미배정 자리</small><strong>${gapCount()}</strong><span>초안 확인 필요</span></div><div class="lab-stat"><small>자격·재직 확인</small><strong>${issues().length}</strong><span>재배정 검토</span></div><div class="lab-stat"><small>조 미편성 시험자</small><strong>${ungroupedTesters.length}</strong><span>일반 QC 재직 시험자 기준</span></div></div>
      <div class="lab-kind-grid">${counts}</div><section class="lab-panel"><div class="lab-section-head"><h2>조 미편성 시험자 · ${ungroupedTesters.length}명</h2><button class="secondary" data-lab-kind="group">조편성 배정표 보기</button></div><p>재직 중인 일반 QC 시험자에게 활성 조 업무가 배정되어 있는지 확인합니다. 미생물팀과 컴플라이언스팀은 제외합니다.</p>${ungroupedTesters.length ? ungroupedTesters.map((p) => `<div class="lab-line"><span><b>${esc(p.name)}</b> · ${esc(p.team)} · ${p.group_allowed ? '조 배정 필요' : '조별 참여 허용 미체크 · 인원마스터 확인'}</span></div>`).join('') : '<p>조 미편성 시험자가 없습니다.</p>'}</section>${advicePanel}${admin ? `<div class="lab-panel lab-annual-actions"><div><h2>연간 배정 도구</h2><p>추천안을 먼저 확인하고 관리자 확정 후 저장합니다. 기기 부 담당은 전년과 다른 장비를 우선 배정합니다.</p></div><div><button class="secondary" data-lab-propose="fill">${state.year} 빈자리 자동 채우기</button>${!state.years.some((y) => y.year === state.year + 1) ? `<button class="primary" data-lab-propose="rotate">${state.year + 1} 전체 로테이션 미리보기</button>` : ''}</div></div>` : ''}<div class="lab-columns"><div class="lab-panel"><h2>검토할 빈자리</h2><p>엑셀 초안의 추천은 확정 배정이 아닙니다. 필요 인원과 적격성을 확인해 주세요.</p>${gap.length ? gap.map((d) => `<div class="lab-line"><span>${esc(d.code)} · ${esc(d.title)}</span>${admin ? `<button class="secondary" data-lab-open="${d.id}" data-lab-slot="${Array.from({ length: d.slots }, (_, i) => i + 1).find((i) => !assigned(d, roleOf(d), i))}">배정</button>` : ''}</div>`).join('') : '<p>빈자리가 없습니다.</p>'}</div>
      <div class="lab-panel"><h2>인원 변동 확인</h2><p>배정이 아직 남은 삭제·휴직 인원과 소속·자격 불일치를 표시합니다. 담당자 이관 또는 업무 수정을 할 수 있습니다. 해당 업무를 이관하면 목록에서 사라집니다.</p>${issues().slice(0, 12).map((a) => { const d = dutiesById().get(a.duty_id); return `<div class="lab-line"><span>${esc(name(a.person_id))} · ${esc(d.code)} ${esc(d.title)}<small> · ${esc(issueReason(a))}</small></span>${admin ? `<button class="secondary" data-lab-edit-duty="${d.id}">업무 수정</button><button class="secondary" data-lab-open="${d.id}" data-lab-slot="${a.slot}" data-lab-role="${a.assignment_role}">이관</button>` : ''}</div>` }).join('') || '<p>확인이 필요한 담당자가 없습니다.</p>'}</div></div>`
  }
  function dutyRow(d) {
    const role = roleOf(d)
    const cell = (r, slot) => { const a = assigned(d, r, slot); const p = a && peopleById().get(a.person_id)
      return `<span class="lab-assignee ${p && !isAvailable(p) ? 'lab-invalid' : ''}">${p ? esc(p.name) : '<em>미배정</em>'}</span>${admin ? `<button class="lab-edit" data-lab-open="${d.id}" data-lab-slot="${slot}" data-lab-role="${r}">${a ? '변경' : '배정'}</button>` : ''}` }
    return `<tr class="${d.active ? '' : 'lab-disabled'}"><td>${esc(d.code)}</td><td>${esc(d.area)}</td><td><b>${esc(d.title)}</b><small>${d.kind === 'equipment' ? `가중치 정 0점 · 부 ${scoreText(dutyWeight(d, 'deputy'))}점` : `가중치 ${scoreText(dutyWeight(d))}점`}${slotWeightText(d) ? ` · 자리별 ${esc(slotWeightText(d))}` : ''} · ${d.kind === 'equipment' ? '부 담당 최소 Level' : '최소 Level'} ${d.min_level ?? '미정'} · ${esc(d.category)}${d.detail ? ` · ${esc(d.detail)}` : ''}${d.kind === 'equipment' ? ` · ${esc(EQUIPMENT_MORNING)}` : ''}</small>${state.morningFlagReady ? admin && d.active ? `<label class="lab-morning-check"><input type="checkbox" data-lab-morning-toggle="${d.id}" ${d.morning_required ? 'checked' : ''} /> 아침 시간대 업무</label>` : d.morning_required ? '<small>✓ 아침 시간대 업무</small>' : '' : ''}</td>
      <td>${esc(dutyFrequency(d))}${admin ? `<button class="lab-edit" data-lab-edit-duty="${d.id}">업무 수정</button><button class="lab-edit" data-lab-copy-duty="${d.id}">복사해 등록</button>` : ''}</td><td>${d.kind === 'equipment' ? `<div class="lab-assignment">정 ${cell('primary', 1)}</div>` : ''}
      ${Array.from({ length: d.slots }, (_, i) => `<div class="lab-assignment">${d.kind === 'equipment' ? '부 ' : d.slots > 1 ? `${i + 1} ` : ''}${cell(role, i + 1)}</div>`).join('')}</td></tr>`
  }
  const filteredDuties = () => state.duties.filter((d) => (state.showInactiveDuties || d.active)
    && (state.kind === 'all' || d.kind === state.kind)
    && `${d.code} ${d.title} ${d.area} ${d.category} ${d.detail} ${state.assignments.filter((a) => a.duty_id === d.id).map((a) => name(a.person_id)).join(' ')}`.toLowerCase().includes(state.search.toLowerCase()))
  function dutiesView() {
    const filtered = filteredDuties()
    return `<section class="lab-panel"><div class="lab-filters"><label>업무 유형 <select id="labKind"><option value="all">전체</option>${TYPES.map((k) => `<option value="${k}" ${state.kind === k ? 'selected' : ''}>${KINDS[k]}</option>`).join('')}</select></label><label>검색 <input id="labSearch" value="${esc(state.search)}" placeholder="업무명·관리번호·구역" /></label><span id="labDutyCount">${filtered.length}건</span>${admin ? `<label class="lab-check"><input id="labShowInactiveDuties" type="checkbox" ${state.showInactiveDuties ? 'checked' : ''} /> 삭제된 업무 표시</label><button class="secondary" data-lab-manage-options>드롭다운 항목 관리</button><button class="primary" data-lab-add-duty>+ 부업무 등록</button>` : ''}</div>
      <p class="lab-muted">아침업무는 청소·정리·검토를 포함합니다. ‘아침 시간대 업무’를 체크하면 현황의 0건·중복 권고에 반영됩니다.${admin && !state.morningFlagReady ? ' 이 체크 기능은 Supabase 아침업무 설정 SQL을 적용하면 나타납니다.' : ''} 기기 부 담당은 매일 아침 해당 장비 주변 청소와 점검을 수행합니다.</p><div class="lab-table-scroll"><table class="lab-table"><thead><tr><th>ID</th><th>구역</th><th>업무 · 조건</th><th>주기</th><th>담당자</th></tr></thead><tbody id="labDutyRows">${filtered.map(dutyRow).join('') || '<tr><td colspan="5">검색 결과가 없습니다.</td></tr>'}</tbody></table></div></section>`
  }
  function updateDutyRows() {
    const rows = filteredDuties()
    root.querySelector('#labDutyCount').textContent = `${rows.length}건`
    const tbody = root.querySelector('#labDutyRows')
    tbody.innerHTML = rows.map(dutyRow).join('') || '<tr><td colspan="5">검색 결과가 없습니다.</td></tr>'
    tbody.querySelectorAll('[data-lab-open]').forEach((button) => { button.onclick = () => openAssignment(button) })
    tbody.querySelectorAll('[data-lab-edit-duty]').forEach((button) => { button.onclick = () => openDuty(state.duties.find((d) => d.id === button.dataset.labEditDuty)) })
    tbody.querySelectorAll('[data-lab-copy-duty]').forEach((button) => { button.onclick = () => openDuty(state.duties.find((d) => d.id === button.dataset.labCopyDuty), true) })
  }
  function personDetail(p) {
    const items = state.assignments.filter((a) => a.person_id === p.id).map((a) => ({ a, d: dutiesById().get(a.duty_id) })).filter((x) => x.d && x.d.active)
    const metrics = personMetrics(p.id)
    return `<div class="lab-person-detail"><h3>${esc(p.name)} <small>${esc(p.team)} · ${esc(roleCategory(p.job_role))} · Level ${p.level ?? '—'} · ${esc(p.employment)} · ${metrics.count}건 · ${scoreText(metrics.score)}점</small></h3>
      ${TYPES.map((kind) => { const selected = items.filter((x) => x.d.kind === kind); return `<div><b>${KINDS[kind]} (${selected.length}건 · ${scoreText(selected.reduce((n, x) => n + dutyWeight(x.d, x.a.assignment_role, x.a.slot), 0))}점)</b><ul>${selected.map(({ d, a }) => `<li>${esc(d.title)} <small>담당구역: ${esc(d.area || '미지정')} · ${esc(d.code)} · ${scoreText(dutyWeight(d, a.assignment_role, a.slot))}점${a.assignment_role === 'deputy' ? ' · 부' : a.assignment_role === 'primary' && kind === 'equipment' ? ' · 정' : ''}</small>${admin ? ` <button class="lab-edit" data-lab-open="${d.id}" data-lab-slot="${a.slot}" data-lab-role="${a.assignment_role}">이관</button>` : ''}</li>`).join('') || '<li class="lab-muted">해당 업무 없음</li>'}</ul>${kind === 'group' && selected.length ? groupTasks() : ''}</div>` }).join('')}</div>`
  }
  function suggestions(p) {
    const excluded = (person) => person.recommendation_excluded ?? person.job_role.includes('지원업무')
    if (!isAvailable(p) || excluded(p)) return []
    return state.assignments.map((a) => ({ a, d: dutiesById().get(a.duty_id), from: peopleById().get(a.person_id) }))
      .filter(({ a, d, from }) => d && from && from.id !== p.id && !excluded(from) && d.active && !d.fixed_only && d.kind !== 'fixed'
        && !(d.kind === 'equipment' && a.assignment_role === 'primary')
        && (d.kind === 'group' || workload(from.id) > workload(p.id))
        && isEligible(p, d, a.assignment_role, a.slot))
      .sort((x, y) => workload(y.from.id) - workload(x.from.id) || x.d.code.localeCompare(y.d.code))
  }
  function peopleView() {
    const all = state.people.filter((x) => state.showHidden || !x.is_hidden)
    const visible = all.filter((x) => state.personFilter === 'all' || (state.personFilter === 'managers'
      ? roleCategory(x.job_role) !== '시험자' : roleCategory(x.job_role) === state.personFilter))
      .sort((a, b) => personMetrics(b.id).score - personMetrics(a.id).score
        || personMetrics(b.id).count - personMetrics(a.id).count || a.name.localeCompare(b.name, 'ko'))
    const matches = (x) => `${x.name} ${x.team}`.toLocaleLowerCase('ko-KR').includes(state.personSearch.toLocaleLowerCase('ko-KR').trim())
    const matching = visible.filter(matches)
    const p = matching.find((item) => item.id === state.personId) || matching[0]
    state.personId = p?.id || ''
    const selectedVisible = matching.filter((x) => !x.is_hidden)
    const allVisibleSelected = selectedVisible.length > 0 && selectedVisible.every((x) => state.selectedPersonIds.has(x.id))
    const recommended = admin && p ? suggestions(p) : []
    const recommendedByKind = TYPES.map((kind) => ({ kind, total: recommended.filter(({ d }) => d.kind === kind).length,
      items: recommended.filter(({ d }) => d.kind === kind).slice(0, 10) })).filter(({ total }) => total)
    const shownCount = recommendedByKind.reduce((count, { items }) => count + items.length, 0)
    const recommendationHelp = !p || !admin ? '' : p.employment !== '재직'
      ? `현재 상태가 ${esc(p.employment)}입니다. 재직 인원만 추천·배정할 수 있습니다. 위 상태를 재직으로 변경하고 인원 정보를 저장해 주세요.`
      : p.is_hidden ? '숨김 인원은 추천·배정할 수 없습니다.'
        : (p.recommendation_excluded ?? p.job_role.includes('지원업무')) ? '이 인원은 일반 이관·로테이션 추천에서 제외되어 있습니다.'
          : recommended.length ? '참여 허용·Level·소속 조건을 확인한 후보입니다. 이관 검토를 눌러 변경 사유를 입력하고 확정하면 실제 업무가 이동합니다.'
            : '추천 가능한 업무가 없습니다. 참여 허용, Level, 소속을 확인하거나 전체 배정표에서 직접 배정해 주세요.'
    return `<div class="lab-columns lab-person-layout"><section class="lab-panel"><div class="lab-section-head"><h2>인원마스터</h2>${admin ? '<button class="primary" data-lab-add-person>+ 인원 추가</button>' : ''}</div><p>일일·기기 부·조별 참여 허용과 Level을 관리합니다. 휴직은 상태에서 변경하고, 퇴사는 인원 삭제를 사용하세요. 담당 업무는 배정표에서 이관을 확정해 주세요.</p>
      <div class="lab-person-filters"><label>역할별 보기 <select id="labRoleFilter">${[['시험자','시험자'],['SME/중간관리자','SME/중간관리자'],['팀장','팀장'],['부서장','부서장'],['managers','관리자 전체'],['all','전체']].map(([key, label]) => `<option value="${key}" ${state.personFilter === key ? 'selected' : ''}>${label} (${key === 'all' ? all.length : all.filter((x) => key === 'managers' ? roleCategory(x.job_role) !== '시험자' : roleCategory(x.job_role) === key).length})</option>`).join('')}</select></label><label>인원 검색 <input id="labPersonSearch" type="search" value="${esc(state.personSearch)}" placeholder="이름·소속" /></label><span id="labPersonCount">${matching.length}명</span></div>
      <label class="lab-check"><input id="labShowHidden" type="checkbox" ${state.showHidden ? 'checked' : ''} /> 삭제·숨김 인원 표시</label>
      ${admin ? `<div class="lab-bulk-actions"><label class="lab-check"><input id="labSelectAllPeople" type="checkbox" ${allVisibleSelected ? 'checked' : ''} ${selectedVisible.length ? '' : 'disabled'} /> 현재 목록 전체 선택</label><button type="button" class="danger" data-lab-delete-selected ${state.selectedPersonIds.size ? '' : 'disabled'}>선택 삭제 (${state.selectedPersonIds.size})</button></div>` : ''}
      <div class="lab-people-list">${visible.map((x) => { const m = personMetrics(x.id); return `<div class="lab-person-row ${matches(x) ? '' : 'hidden'}" data-person-search="${esc(`${x.name} ${x.team}`.toLocaleLowerCase('ko-KR'))}">${admin ? `<input type="checkbox" data-lab-select-person="${x.id}" aria-label="${esc(x.name)} 선택" ${state.selectedPersonIds.has(x.id) ? 'checked' : ''} ${x.is_hidden ? 'disabled' : ''} />` : ''}<button type="button" class="lab-person-choice ${p?.id === x.id ? 'active' : ''}" data-lab-person="${x.id}"><b>${esc(x.name)}</b><span>${esc(x.team)} · ${x.is_hidden ? '삭제됨' : esc(x.employment)}</span><em>${m.count}건 · ${scoreText(m.score)}점</em></button></div>` }).join('')}<p id="labPersonEmpty" class="${matching.length ? 'hidden' : ''}">검색 결과가 없습니다.</p></div></section>
      <section class="lab-panel">${p ? `<div class="lab-section-head"><h2>${esc(p.name)} · 배정 현황</h2><span>${personMetrics(p.id).count}건 · ${scoreText(personMetrics(p.id).score)}점</span></div>
      ${admin ? `<form id="labPersonForm" class="lab-person-form"><label>이름<input name="name" maxlength="60" required value="${esc(p.name)}" /></label><label>소속<select name="team" required><option value="">소속 선택</option>${[...new Set([...PERSON_TEAMS,...state.people.map((x) => x.team).filter(Boolean)])].map((team) => `<option value="${esc(team)}" ${p.team === team ? 'selected' : ''}>${esc(team)}</option>`).join('')}</select></label><label>역할<select name="job_role" required>${ROLES.map((role) => `<option value="${role}" ${roleCategory(p.job_role) === role ? 'selected' : ''}>${role}</option>`).join('')}</select></label><label>Level<select name="level">${['','1','2','3','4'].map((v) => `<option value="${v}" ${String(p.level ?? '') === v ? 'selected' : ''}>${v || '미정'}</option>`).join('')}</select></label>
      <label>상태<select name="employment">${['재직','휴직'].map((v) => `<option ${p.employment === v ? 'selected' : ''}>${v}</option>`).join('')}</select></label><label>입사일<input name="hire_date" type="date" value="${esc(p.hire_date)}" /><small>신규 등록일이 기본값 · 실제 입사일로 수정 가능</small></label>
      <label>입사연월 (기존 자료)<input name="join_month" pattern="[0-9]{4}-[0-9]{2}" placeholder="YYYY-MM" value="${esc(p.join_month)}" /></label>
      <label class="lab-check"><input name="daily_allowed" type="checkbox" ${p.daily_allowed ? 'checked' : ''} />일일 참여 허용</label><label class="lab-check"><input name="equipment_allowed" type="checkbox" ${p.equipment_allowed ? 'checked' : ''} />기기 부 참여 허용</label><label class="lab-check"><input name="group_allowed" type="checkbox" ${p.group_allowed ? 'checked' : ''} />조별 참여 허용</label>
      <label class="lab-check"><input name="recommendation_excluded" type="checkbox" ${p.recommendation_excluded ?? p.job_role.includes('지원업무') ? 'checked' : ''} />일반 이관·로테이션 추천에서 제외</label>
      <label class="lab-wide">메모<textarea name="notes">${esc(p.notes)}</textarea></label><div class="lab-person-buttons"><button class="primary" type="submit">인원 정보 저장</button><button class="danger" type="button" data-lab-delete-person="${p.id}">${p.is_hidden ? '인원 복원' : '인원 삭제'}</button></div></form>` : ''}
      ${personDetail(p)}${admin ? `<div class="lab-recommendations"><h3>신규 인원 업무 추천 · ${shownCount}건 표시${recommended.length > shownCount ? ` / 전체 후보 ${recommended.length}건` : ''}</h3><p>${recommendationHelp}${recommended.length ? ' 업무 종류별 최대 10건씩 표시합니다.' : ''}</p>${recommended.length ? `<div class="lab-recommendation-list">${recommendedByKind.map(({ kind, total, items }) => `<h4>${KINDS[kind]} · ${items.length}건${total > items.length ? ` / 전체 ${total}건` : ''}</h4>${items.map(({ a, d, from }) => `<div class="lab-line"><span>${esc(from.name)} → ${esc(p.name)} · ${esc(d.title)}</span><button class="secondary" data-lab-open="${d.id}" data-lab-slot="${a.slot}" data-lab-role="${a.assignment_role}" data-lab-target="${p.id}">이관 검토</button></div>`).join('')}`).join('')}</div>` : ''}</div>` : ''}` : '<p>이 구분에 표시할 인원이 없습니다.</p>'}</section></div>`
  }
  function historyView() {
    const resetAt = state.years.find((y) => y.year === state.year)?.history_reset_at
    const cutoff = resetAt ? Date.parse(resetAt) : -Infinity
    const archived = state.events.filter((e) => Date.parse(e.changed_at) <= cutoff)
    const current = state.events.filter((e) => Date.parse(e.changed_at) > cutoff)
    const shown = state.showArchivedHistory ? state.events : current
    return `<section class="lab-panel"><div class="lab-section-head"><h2>${state.year}년 변경이력</h2>${admin ? `<button class="secondary" data-lab-reset-history ${current.length ? '' : 'disabled'}>변경이력 초기화</button>` : ''}</div><p>2027년 초기 배정은 이력에 넣지 않았습니다. 이후 변경은 원담당자, 새 담당자, 적용일, 사유를 함께 표시합니다. 초기화해도 원본 기록은 보관됩니다.</p>${resetAt ? `<p class="lab-muted">${esc(new Date(resetAt).toLocaleString('ko-KR'))}까지의 이력 ${archived.length}건을 보관 중입니다. <button type="button" class="lab-edit" data-lab-archived-history>${state.showArchivedHistory ? '현재 이력만 보기' : '초기화 이전 이력 보기'}</button></p>` : ''}<div class="lab-table-scroll"><table class="lab-table"><thead><tr><th>기록 시각</th><th>적용일</th><th>업무</th><th>원담당 → 새담당</th><th>변경 사유</th></tr></thead><tbody>${shown.map((e) => { const d = dutiesById().get(e.duty_id); return `<tr><td>${esc(new Date(e.changed_at).toLocaleString('ko-KR'))}</td><td>${esc(e.effective_date)}</td><td>${esc(d?.code)} · ${esc(d?.title)}</td><td><b>${esc(name(e.from_person_id))} → ${esc(name(e.to_person_id))}</b></td><td>${esc(e.reason)}</td></tr>` }).join('') || '<tr><td colspan="5">표시할 변경이력이 없습니다.</td></tr>'}</tbody></table></div></section>`
  }
  async function resetHistory() {
    if (!admin) return
    const resetAt = state.years.find((y) => y.year === state.year)?.history_reset_at
    const current = state.events.filter((e) => !resetAt || Date.parse(e.changed_at) > Date.parse(resetAt))
    if (!current.length) return
    if (!confirm(`${state.year}년 변경이력 ${current.length}건을 현재 목록에서 초기화하시겠습니까? 원본은 보관되며 '초기화 이전 이력 보기'에서 확인할 수 있습니다.`)) return
    const latest = current.reduce((time, e) => Date.parse(e.changed_at) > Date.parse(time) ? e.changed_at : time, current[0].changed_at)
    const button = root.querySelector('[data-lab-reset-history]'); button.disabled = true
    const { error } = await supabase.from('lab_years').update({ history_reset_at: latest }).eq('year', state.year).select('history_reset_at').single()
    if (error) { button.disabled = false; return alert(`변경이력을 초기화하지 못했습니다: ${error.message}${['42703','PGRST204'].includes(error.code) ? '\nSupabase에 변경이력 초기화 SQL을 먼저 적용해 주세요.' : ''}`) }
    state.showArchivedHistory = false
    await load()
  }
  const page = (heading, rows) => `<section class="lab-print-page lab-duty-print-page ${rows.some((d) => d.kind === 'equipment') ? 'lab-print-equipment' : ''}"><h2>Q-Flow · ${state.year} ${esc(heading)}${state.published ? '' : ' · 검토용'}</h2><p>연간 시험실관리 부업무 · 출력일 ${esc(today())}${rows.some((d) => d.kind === 'equipment') ? ` · ${esc(EQUIPMENT_MORNING)}` : ''}</p><table><thead><tr><th>ID</th><th>구역</th><th>업무</th><th>담당</th><th>주기</th></tr></thead><tbody>${rows.map((d) => d.kindHeader ? `<tr class="lab-print-kind"><td colspan="5">${esc(d.kindHeader)}</td></tr>` : d.groupTaskHeader ? `<tr class="lab-print-group-tasks"><td colspan="5">${groupTasks(true)}</td></tr>` : d.areaHeader ? `<tr class="lab-print-area"><td colspan="5">${esc(d.areaHeader)}${d.continued ? ' (계속)' : ''}</td></tr>` : `<tr><td>${esc(d.code)}</td><td>${esc(d.area)}</td><td>${esc(d.title)}</td><td>${d.kind === 'equipment' ? `정 ${esc(name(assigned(d, 'primary')?.person_id))} / 부 ` : ''}${Array.from({ length: d.slots }, (_, i) => esc(name(assigned(d, roleOf(d), i + 1)?.person_id))).join(' · ')}</td><td>${esc(dutyFrequency(d))}</td></tr>`).join('')}</tbody></table><footer>Q-Flow · ${state.published ? '게시 확정 배정' : '초안 · 게시 전 담당자 및 자격 확인'}</footer></section>`
  const sortedPrintDuties = () => {
    const areaOf = (d) => d.area?.trim() || '구역 미지정'
    const instrumentNumber = (d) => d.title.match(/\b([A-Z]{1,8})\s*[-‐‑–_]\s*(\d{3,5})\b/i)
    return state.duties.filter((d) => d.active).sort((a, b) => {
      const kindOrder = TYPES.indexOf(a.kind) - TYPES.indexOf(b.kind)
      const areaOrder = areaOf(a).localeCompare(areaOf(b), 'ko-KR', { numeric: true })
      if (kindOrder || areaOrder) return kindOrder || areaOrder
      if (a.kind === 'equipment') {
        const x = instrumentNumber(a), y = instrumentNumber(b)
        if (x && y) {
          const prefix = x[1].localeCompare(y[1], 'en', { sensitivity: 'base' })
          if (prefix) return prefix
          const number = Number(x[2]) - Number(y[2])
          if (number) return number
        } else if (x || y) return x ? -1 : 1
      }
      return a.title.localeCompare(b.title, 'ko-KR', { numeric: true }) || a.code.localeCompare(b.code)
    })
  }
  function exportWorkbook() {
    const items = sortedPrintDuties()
    const status = `${state.published ? '게시 확정 배정' : '검토용 · 게시 전 담당자 및 자격 확인'} · 출력일 ${today()}`
    const dutyRows = []
    let lastKind = '', lastArea = ''
    for (const d of items) {
      const area = d.area?.trim() || '구역 미지정'
      if (d.kind !== lastKind) { dutyRows.push({ cells: [KINDS[d.kind] || d.kind], style: 4, height: 25, merge: true }); lastKind = d.kind; lastArea = '' }
      if (area !== lastArea) { dutyRows.push({ cells: [area], style: 5, height: 23, merge: true }); lastArea = area }
      const assignees = Array.from({ length: d.slots }, (_, i) => `${d.slots > 1 ? `${i + 1}. ` : ''}${name(assigned(d, roleOf(d), i + 1)?.person_id)}`).join(' · ')
      const weight = slotWeightText(d) || `${scoreText(dutyWeight(d, roleOf(d)))}점${d.kind === 'equipment' ? ' (부)' : ''}`
      dutyRows.push({ cells: [d.code, area, d.title, d.kind === 'equipment' ? name(assigned(d, 'primary')?.person_id) : '', assignees, dutyFrequency(d), weight, `${d.kind === 'equipment' ? `${EQUIPMENT_MORNING}\n` : ''}${d.detail || ''}${d.min_level == null ? '' : `\n최소 Level ${d.min_level}`}`.trim()], height: Math.min(94, Math.max(27, 17 * Math.ceil(Math.max(d.title.length / 32, assignees.length / 25, (d.detail || '').length / 42)))) })
    }
    const personRows = []
    for (const p of state.people.filter(isAvailable).sort((a, b) => a.name.localeCompare(b.name, 'ko-KR') || String(a.source_code || '').localeCompare(String(b.source_code || '')))) {
      const own = state.assignments.filter((a) => a.person_id === p.id).map((a) => ({ a, d: state.duties.find((d) => d.id === a.duty_id && d.active) })).filter(({ d }) => d)
        .sort((a, b) => TYPES.indexOf(a.d.kind) - TYPES.indexOf(b.d.kind) || (a.d.area || '').localeCompare(b.d.area || '', 'ko-KR', { numeric: true }) || a.d.title.localeCompare(b.d.title, 'ko-KR', { numeric: true }))
      if (!own.length) continue
      for (const { a, d } of own) personRows.push({ cells: [p.name, p.team, KINDS[d.kind], d.area || '구역 미지정', d.title, d.kind === 'equipment' ? a.assignment_role === 'primary' ? '정' : '부' : d.slots > 1 ? `${a.slot}번` : '담당', dutyFrequency(d), Number(dutyWeight(d, a.assignment_role, a.slot).toFixed(2))], height: Math.min(65, Math.max(25, 17 * Math.ceil(Math.max(d.title.length / 35, dutyFrequency(d).length / 27)))) })
    }
    const smeRows = roomSmeRows().map((row) => ({ cells: [row.room_name, row.sme_name || '미지정', row.responsibilities || '미작성'], height: Math.min(260, Math.max(27, 16 * Math.ceil((row.responsibilities || '').length / 70) + 15)) }))
    const sheet = (name, description, columns, rows, filter = false) => ({ name, year: state.year, status, description, columns, rows, filter })
    const sheets = [
      sheet('전체 배정표', `업무유형 → 구역 → 장비관리번호 → 업무명순 · ${EQUIPMENT_MORNING} · 조편성 공통업무는 별도 시트`, [['ID', 16], ['구역', 25], ['업무·장비번호', 47], ['정 담당', 16], ['부·담당자', 34], ['주기', 34], ['1인 가중치', 19], ['업무 내용·조건', 48]], dutyRows),
      sheet('인원별 업무', '재직 중 배정 업무가 있는 인원 · 이름 가나다순 · 조편성 공통업무는 별도 시트', [['이름', 15], ['소속', 22], ['업무 유형', 20], ['담당구역', 27], ['업무·장비번호', 52], ['역할', 12], ['주기', 35], ['가중치(점)', 14]], personRows),
      sheet('실별 SME', '실별 SME 정 담당과 수행 업무 · 기기 정 담당 변경은 사이트의 별도 배정 규칙에 따름', [['담당 실·구역', 33], ['SME 정 담당', 20], ['수행 업무', 110]], smeRows),
      sheet('조 공통업무', '조편성 인원 모두 수행하는 업무 · 조별 담당자는 전체 배정표 또는 인원별 업무에서 확인', [['업무 내용', 52], ['주기', 32]], GROUP_TASKS.map(([task, frequency]) => ({ cells: [task, frequency], height: 24 }))),
    ]
    // Open the person list first; some Excel previewers do not render later tabs reliably.
    const data = buildLabWorkbook([sheets[1], sheets[0], sheets[2], sheets[3]])
    const url = URL.createObjectURL(new Blob([data], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }))
    const link = document.createElement('a')
    link.href = url
    link.download = `Q-Flow_${state.year}_시험실관리_통합배정표.xlsx`
    document.body.append(link)
    link.click()
    link.remove()
    setTimeout(() => URL.revokeObjectURL(url), 60000)
  }
  function printPersonCards() {
    return state.people.filter(isAvailable)
      .sort((a, b) => a.name.localeCompare(b.name, 'ko-KR') || String(a.source_code || '').localeCompare(String(b.source_code || '')))
      .flatMap((p) => {
        const items = state.assignments.filter((a) => a.person_id === p.id).map((a) => ({ a, d: dutiesById().get(a.duty_id) })).filter(({ d }) => d?.active)
          .sort((a, b) => TYPES.indexOf(a.d.kind) - TYPES.indexOf(b.d.kind) || a.d.code.localeCompare(b.d.code))
        if (!items.length) return []
        const total = Math.ceil(items.length / 12)
        return Array.from({ length: total }, (_, i) => ({ groupAssigned: items.some(({ d }) => d.kind === 'group'), html: `<div class="lab-print-person"><h3>${esc(p.name)} ${total > 1 ? `(${i + 1}/${total})` : ''}<small>${esc(p.team)} · ${esc(p.employment)} · ${items.length}건 · ${scoreText(items.reduce((sum, x) => sum + dutyWeight(x.d, x.a.assignment_role, x.a.slot), 0))}점</small></h3>
          <ul>${items.slice(i * 12, i * 12 + 12).map(({ a, d }) => `<li><b>${esc(KINDS[d.kind])}${d.kind === 'equipment' ? a.assignment_role === 'primary' ? ' 정' : ' 부' : ''}</b> ${esc(d.title)} <small>· ${esc(d.area || '구역 미지정')}</small></li>`).join('')}</ul></div>` }))
      })
  }
  function printView() {
    const smeRows = roomSmeRows()
    const smePrintPage = state.roomSmesReady && smeRows.some((row) => row.sme_name || row.responsibilities)
      ? `<section class="lab-print-page lab-sme-print-page"><h2>Q-Flow · ${state.year} 실별 SME 정 담당 및 수행 업무${state.published ? '' : ' · 검토용'}</h2><p>연간 시험실관리 · 출력일 ${esc(today())} · 연동 실의 기기 정 담당에 반영</p><table><thead><tr><th>담당 실·구역</th><th>SME 정 담당</th><th>담당 업무 요약</th></tr></thead><tbody>${smeRows.map((row) => `<tr><td>${esc(row.room_name)}</td><td>${esc(row.sme_name || '미지정')}</td><td>${esc(row.responsibilities || '미작성')}</td></tr>`).join('')}</tbody></table><footer>Q-Flow · ${state.published ? '게시 확정 배정' : '초안 · 게시 전 확인'}</footer></section>` : ''
    const areaOf = (d) => d.area?.trim() || '구역 미지정'
    const items = sortedPrintDuties()
    const maxDutyPages = smePrintPage ? 4 : 5
    const groups = []
    for (const d of items) {
      const area = areaOf(d)
      const last = groups.at(-1)
      if (last?.kind === d.kind && last.area === area) last.duties.push(d)
      else groups.push({ kind: d.kind, area, duties: [d] })
    }
    // Keep each area together; split only an area that cannot fit on one A3 sheet.
    const printGroups = groups.flatMap((group) => {
      const chunks = []
      for (let i = 0; i < group.duties.length; i += 80) {
        chunks.push({ ...group, duties: group.duties.slice(i, i + 80), continued: i > 0 })
      }
      return chunks
    })
    const packGroups = (limit) => {
      const result = []
      let rows = [], lastKind = ''
      for (const group of printGroups) {
        const extra = group.duties.length + 1 + (lastKind === group.kind ? 0 : group.kind === 'group' ? 2 : 1)
        if (rows.length && rows.length + extra > limit) {
          result.push(rows); rows = []; lastKind = ''
        }
        if (lastKind !== group.kind) {
          rows.push({ kindHeader: KINDS[group.kind] || group.kind })
          if (group.kind === 'group') rows.push({ groupTaskHeader: true })
        }
        rows.push({ areaHeader: group.area, continued: group.continued }, ...group.duties)
        lastKind = group.kind
      }
      if (rows.length) result.push(rows)
      return result
    }
    let low = Math.max(1, ...printGroups.map((g) => g.duties.length + (g.kind === 'group' ? 3 : 2)))
    let high = Math.max(low, items.length + printGroups.length * 2)
    while (low < high) {
      const middle = Math.floor((low + high) / 2)
      if (packGroups(middle).length <= maxDutyPages) high = middle
      else low = middle + 1
    }
    const pages = packGroups(low)
    const dutyPages = pages.map((rows, i) => page(`전체 배정표 (${i + 1}/${pages.length})`, rows)).join('')
    const cards = printPersonCards()
    const personPages = Array.from({ length: Math.ceil(cards.length / 12) }, (_, i) => { const selected = cards.slice(i * 12, i * 12 + 12); return `<section class="lab-print-page lab-person-print-page"><h2>Q-Flow · ${state.year} 인원별 담당업무 (${i + 1}/${Math.ceil(cards.length / 12)})${state.published ? '' : ' · 검토용'}</h2><p>연간 시험실관리 부업무 · 출력일 ${esc(today())} · ${esc(EQUIPMENT_MORNING)} · 아침업무: 청소·정리·검토 (최소 Level은 업무별 설정)</p>${selected.some((card) => card.groupAssigned) ? groupTasks(true) : ''}<div class="lab-print-people">${selected.map((card) => card.html).join('')}</div></section>` }).join('')
    return `<section class="lab-panel lab-print-controls"><h2>A3 게시용 출력</h2><p>전체 배정표는 업무유형 → 구역 → 장비관리번호 → 업무명순으로 A3 세로 최대 5장(실별 SME 표 포함)에 인쇄합니다. 인원별 목록은 재직 중이고 배정 업무가 있는 인원만 한 장에 최대 12칸으로 A3 가로 인쇄합니다. 엑셀은 한 파일에 인원별 업무·전체 배정표·실별 SME·조 공통업무 4개 시트가 포함됩니다. 파일을 열면 인원별 업무가 첫 시트에 바로 표시되고, 전체 배정표는 두 번째 시트에 있습니다. 각 시트는 A3 가로 인쇄로 설정됩니다.</p><button class="primary" data-lab-print="duties">전체 배정표 인쇄</button><button class="secondary" data-lab-print="smes" ${smePrintPage ? '' : 'disabled'}>실별 SME 표 인쇄 (1장)</button><button class="secondary" data-lab-print="people" ${cards.length ? '' : 'disabled'}>인원별 업무 인쇄 (약 ${Math.ceil(cards.length / 12)}장)</button><button class="secondary" data-lab-xlsx>전체 엑셀 다운로드 (.xlsx)</button></section><div id="labPrintDuties" class="lab-print-only">${dutyPages}${smePrintPage}</div><div id="labPrintSmes" class="lab-print-only">${smePrintPage}</div><div id="labPrintPeople" class="lab-print-only">${personPages}</div>`
  }
  function assignmentDialog() {
    return `<dialog id="labAssignDialog" class="lab-dialog"><form id="labAssignForm" class="form" novalidate><h2>업무 담당 변경</h2><p id="labAssignTitle"></p><p id="labAssignFrom"></p><input name="duty_id" type="hidden" /><input name="role" type="hidden" /><input name="slot" type="hidden" />
      <label>새 담당자<select name="person_id"></select></label><details id="labCandidateExclusions" hidden><summary>후보에서 제외된 인원·사유 보기</summary><label>이름 검색<input id="labExcludedSearch" type="search" placeholder="예: 조연정" /></label><div id="labExcludedRows" class="lab-excluded-rows"></div></details><label>적용일<input name="effective_date" type="date" required value="${state.year}-01-01" /></label><label>변경 사유<input name="reason" maxlength="300" required minlength="2" placeholder="예: 휴직에 따른 인수인계" /></label>
      <p class="lab-muted">새 담당자를 확인하고 변경 사유(2자 이상)를 입력한 뒤 변경 확정을 눌러 주세요. 확정 시 담당 변경 이력이 남습니다.</p><p id="labAssignError" class="error" role="alert" hidden></p><div class="modal-actions"><button type="button" class="secondary" data-lab-cancel>취소</button><button class="primary" type="submit">변경 확정</button></div></form></dialog>`
  }
  function dutyDialog() {
    return `<dialog id="labDutyDialog" class="lab-dialog"><form id="labDutyForm" class="form"><h2 id="labDutyHeading">부업무 등록</h2>
      <input name="id" type="hidden" /><label>업무 ID<input name="code" maxlength="60" required readonly /><small>업무 유형과 운영 연도로 자동 부여됩니다. 등록 후에는 변경되지 않습니다.</small></label>
      <label>업무 유형<select name="kind">${TYPES.map((k) => `<option value="${k}">${KINDS[k]}</option>`).join('')}</select><small>유형을 바꿔도 기존 업무 ID는 유지됩니다. 배정된 담당자는 해제한 뒤 새 유형으로 다시 지정합니다.</small></label>
      <p id="labEquipmentRoleNote" class="lab-muted" hidden>기기 정 담당은 지정 소속의 SME/중간관리자, 부 담당은 시험자에서 선택합니다. 컴플라이언스팀을 대상으로 지정하면 해당 팀의 SME/중간관리자도 부 담당 후보에 포함됩니다.</p>
      <label>업무명<input name="title" maxlength="200" required /></label><label>구역<select name="area"><option value="">구역 선택 (미지정)</option>${dutyOptions('area')}<option value="__new__">+ 새 구역 입력</option></select></label>
      <label id="labDutyAreaOtherField" hidden>새 구역 이름<input name="area_other" maxlength="100" placeholder="예: 2층 이화학시험실" /></label>
      ${state.smeSyncReady ? `<label id="labDutyRoomField" hidden>기기 정 담당 연동 실<select name="room_key"><option value="">연동 실 선택</option>${ROOM_SME_ROOMS.map(([key, label]) => `<option value="${esc(key)}">${esc(label)}</option>`).join('')}<option value="manual">연동 안 함 · 직접 배정</option></select><small>실제 비치 실을 선택해 주세요. 업무 저장 또는 실 SME 변경 시 해당 SME를 정 담당으로 반영합니다. 정 담당을 직접 관리하려면 ‘연동 안 함’을 선택해 주세요.</small></label>` : ''}
      <label>세부 분류<select name="category"><option value="">분류 선택 (미지정)</option>${dutyOptions('category', ['청소/정리'])}<option value="__new__">+ 새 분류 입력</option></select><small>아침업무 유형은 청소·정리·검토를 포함하며 세부 분류는 청소/정리로 유지됩니다.</small></label>
      <label id="labDutyCategoryOtherField" hidden>새 세부 분류<input name="category_other" maxlength="80" placeholder="예: 일반QC" /></label>
      <label>수행 주기<select name="frequency"><option value="">주기 선택 (미지정)</option>${dutyOptions('frequency', [EQUIPMENT_FREQUENCY])}<option value="__new__">+ 새 주기 입력</option></select><small>기기 정·부 업무는 시험기기 인수인계 자료 및 시험기기 LIMS 관리 참고로 통일됩니다.</small></label>
      <label id="labDutyFrequencyOtherField" hidden>새 수행 주기<input name="frequency_other" maxlength="500" placeholder="예: 매일 아침 / 월 1회" /></label>
      ${state.morningFlagReady ? '<label class="lab-check"><input name="morning_required" type="checkbox" /> 아침 시간대 업무 <small>현황의 아침 시간대 0건·중복 권고에 반영됩니다. 기기 정 담당은 이 권고에서 제외됩니다.</small></label>' : ''}
      <label>가중치 (점)<input name="weight" type="number" min="0" max="100" step="0.01" required value="1" /><small>기존 업무는 기본 1점이며, 변경하면 담당자 합계에 즉시 반영됩니다.</small></label>
      ${state.slotWeightsReady ? '<label>순번별 가중치 (선택)<input name="slot_weights" placeholder="예: 1:0.3, 2:0.2" /><small>담당 순번별 점수가 다른 경우만 입력합니다. 빈칸은 위 기본 가중치를 적용합니다.</small></label>' : ''}
      <label>필요 인원<input name="slots" type="number" min="1" max="30" required value="1" /></label>
      <div class="lab-level-field"><span>업무 최소 Level</span><div class="lab-level-options"><label><input type="radio" name="min_level" value="" checked />미정</label>${[1,2,3,4].map((level) => `<label><input type="radio" name="min_level" value="${level}" />Level ${level}</label>`).join('')}</div><small id="labMinLevelHelp">새 업무는 미정이 기본값입니다. 업무별로 선택하고 언제든 수정할 수 있습니다.</small></div>
      <div class="lab-team-picker"><span>대상 소속 (여러 팀 선택 가능)</span><details><summary>소속 선택</summary><div>${DUTY_TEAMS.map(([value, label]) => `<label><input type="checkbox" name="allowed_teams" value="${esc(value)}" />${esc(label)}</label>`).join('')}<div id="labLegacyTeams"></div></div></details><small>미생물실 아침·일일/기기 업무는 구역에 ‘미생물’을 입력하고 미생물분석팀만 선택해 주세요. 일반 QC 아침·일일/기기 업무는 미생물팀을 배정할 수 없습니다.</small></div>
      <label>상세 내용<textarea name="detail" maxlength="2000"></textarea></label>
      <label class="lab-check"><input name="fixed_only" type="checkbox" /> 지정 고정업무 (일반 자동 추천 제외)</label>
      <label class="lab-check"><input name="active" type="checkbox" checked /> 운영 중</label>
      <div id="labTypeChangeFields" hidden><p id="labTypeChangeSummary"></p><label>유형 변경 적용일<input name="type_change_date" type="date" /></label><label>유형 변경 사유<input name="type_change_reason" maxlength="300" placeholder="예: 업무 분류 재정비" /></label></div>
      <p class="lab-muted">복사 등록 시 업무 조건만 가져오며 담당자는 새로 배정합니다. 등록 후 업무 ID는 변경할 수 없습니다.</p>
      <div class="modal-actions"><button type="button" class="danger" data-lab-delete-duty hidden>업무 삭제</button><button type="button" class="secondary" data-lab-duty-cancel>취소</button><button type="submit" class="primary">업무 저장</button></div></form></dialog>`
  }
  const OPTION_FIELDS = { area: '구역', category: '세부 분류', frequency: '수행 주기' }
  const protectedOption = (field, value) => (field === 'category' && value === '청소/정리')
    || (field === 'frequency' && value === EQUIPMENT_FREQUENCY)
  function optionDialog() {
    return `<dialog id="labOptionDialog" class="lab-dialog lab-option-dialog"><h2>드롭다운 항목 관리 · ${state.year}</h2><p class="lab-muted">운영 중인 업무만 표시합니다. 항목을 삭제하면 연결된 운영 업무의 해당 값만 미지정으로 바뀌고 담당자 배정은 유지됩니다.</p><label>관리할 항목 <select id="labOptionField">${Object.entries(OPTION_FIELDS).map(([field, label]) => `<option value="${field}">${label}</option>`).join('')}</select></label><div id="labOptionRows" class="lab-option-rows"></div><div class="modal-actions"><button type="button" class="secondary" data-lab-option-close>닫기</button></div></dialog>`
  }
  function updateOptionRows() {
    const dialog = root.querySelector('#labOptionDialog')
    const field = dialog.querySelector('#labOptionField').value
    dialog.querySelector('#labOptionRows').innerHTML = dutyValues(field).map((value) => {
      const duties = state.duties.filter((d) => d.active && d[field]?.trim() === value)
        .sort((a, b) => a.title.localeCompare(b.title, 'ko-KR', { numeric: true }))
      const locked = protectedOption(field, value)
      return `<div class="lab-option-entry"><div class="lab-line"><span><b>${esc(value)}</b><small>사용 중 ${duties.length}건${locked ? ' · 자동 적용 항목' : ''}</small></span>${locked ? '' : `<button type="button" class="danger" data-lab-remove-option="${esc(value)}">삭제</button>`}</div><details><summary>사용 업무 ${duties.length}건 보기</summary><ul>${duties.map((d) => `<li><b>${esc(d.code)}</b> · ${esc(d.title)} <small>${esc(KINDS[d.kind] || d.kind)}</small></li>`).join('')}</ul></details></div>`
    }).join('') || '<p class="lab-muted">등록된 항목이 없습니다.</p>'
    dialog.querySelectorAll('[data-lab-remove-option]').forEach((button) => {
      button.onclick = () => removeOption(field, button.dataset.labRemoveOption, button)
    })
  }
  async function removeOption(field, value, button) {
    if (!admin || !OPTION_FIELDS[field] || protectedOption(field, value)) return
    const matching = state.duties.filter((d) => d.active && d[field]?.trim() === value)
    if (!matching.length) return
    if (!confirm(`${state.year}년 ${OPTION_FIELDS[field]} ‘${value}’ 항목을 삭제하시겠습니까?\n사용 중인 업무 ${matching.length}건의 ${OPTION_FIELDS[field]} 값이 미지정으로 바뀝니다. 담당자 배정은 유지되며, 게시 확정 상태라면 검토 상태로 전환됩니다.`)) return
    button.disabled = true
    const { data, error } = await supabase.from('lab_duties').update({ [field]: '' })
      .eq('year', state.year).in('id', matching.map((d) => d.id)).select('id')
    if (error) { button.disabled = false; return alert(`항목을 삭제하지 못했습니다: ${error.message}`) }
    if (!data?.length) { button.disabled = false; return alert('변경된 업무가 없습니다. 새로고침 후 다시 확인해 주세요.') }
    state.notice = `${OPTION_FIELDS[field]} ‘${value}’ 항목을 삭제했습니다. 업무 ${data.length}건을 미지정으로 변경했습니다.`
    await load()
  }
  function proposalDialog() {
    return `<dialog id="labProposalDialog" class="lab-dialog lab-proposal-dialog"><div class="form"><h2 id="labProposalTitle"></h2><div id="labProposalSummary"></div><div id="labProposalRows" class="lab-proposal-list"></div><div class="modal-actions"><button type="button" class="secondary" data-lab-proposal-cancel>닫기</button><button type="button" class="primary" data-lab-proposal-save>추천안 확정</button></div></div></dialog>`
  }
  function openProposal(mode) {
    const targetYear = mode === 'rotate' ? state.year + 1 : state.year
    const plan = planLabYear({ people: state.people, duties: state.duties, assignments: state.assignments, targetYear, mode })
    const existing = new Set(state.assignments.map((a) => `${a.duty_id}:${a.assignment_role}:${a.slot}`))
    const additions = mode === 'fill' ? plan.assignments.filter((a) => !existing.has(`${a.duty_id}:${a.assignment_role}:${a.slot}`))
      : plan.assignments.filter((a) => !(a.assignment_role === 'primary'
        && state.duties.some((d) => d.id === a.duty_id && d.kind === 'equipment')))
    state.proposal = { mode, targetYear, plan, additions }
    const dialog = root.querySelector('#labProposalDialog')
    dialog.querySelector('#labProposalTitle').textContent = mode === 'rotate' ? `${targetYear}년 전체 로테이션 미리보기` : `${targetYear}년 빈자리 자동 채우기`
    dialog.querySelector('#labProposalSummary').innerHTML = `<p>추천 배정 ${additions.length}건 · 인수인계 변경 ${plan.changes.length}건 · 수동 검토 ${plan.gaps.length}자리${mode === 'rotate' ? ` · 같은 기기 유지 ${plan.repeatedEquipment}건` : ''}</p><p>전년 배정과 재직·Level·참여 허용을 기준으로 계산했습니다. 전문 고정업무와 자격 후보가 없는 자리는 관리자 검토 대상으로 남습니다.${mode === 'rotate' ? ' 기기 정 담당은 로테이션에서 제외하고 전년 담당자를 그대로 이어받습니다. 정 담당 변경은 별도로 지정해 주세요.' : ''}</p>`
    const rows = mode === 'fill' ? plan.changes.filter((c) => c.to) : plan.changes
    dialog.querySelector('#labProposalRows').innerHTML = `<h3>변경 제안</h3>${rows.map((c) => `<div class="lab-line"><span>${esc(c.duty.code)} · ${esc(c.duty.title)} ${c.role === 'deputy' ? '(부)' : c.role === 'primary' && c.duty.kind === 'equipment' ? '(정)' : ''}</span><b>${esc(name(c.from))} → ${esc(name(c.to))}</b></div>`).join('') || '<p>새로 배정할 빈자리가 없습니다.</p>'}
      <h3>수동 검토 자리 (${plan.gaps.length})</h3>${plan.gaps.map((g) => `<div class="lab-line"><span>${esc(g.duty.code)} · ${esc(g.duty.title)}</span><small>${esc(g.reason)}</small></div>`).join('') || '<p>추가 검토 자리가 없습니다.</p>'}`
    dialog.querySelector('[data-lab-proposal-save]').disabled = !additions.length
    dialog.querySelector('[data-lab-proposal-save]').textContent = mode === 'rotate' ? `${targetYear}년 초안 생성` : `빈자리 ${additions.length}건 확정`
    dialog.showModal()
  }
  async function saveProposal() {
    const p = state.proposal
    if (!p || !p.additions.length) return
    const button = root.querySelector('[data-lab-proposal-save]'); button.disabled = true
    const items = p.additions.map((a) => ({ code: a.code, role: a.assignment_role, slot: a.slot, person_id: a.person_id }))
    const { error } = p.mode === 'rotate'
      ? await supabase.rpc('lab_create_annual_plan', { p_from_year: state.year, p_to_year: p.targetYear, p_items: items })
      : await supabase.rpc('lab_fill_unassigned', { p_year: state.year, p_items: items, p_effective_date: `${state.year}-01-01` })
    button.disabled = false
    if (error) return alert(`추천안을 저장하지 못했습니다: ${error.message}${error.code === 'PGRST202' ? '\n연간 로테이션 SQL 설치가 필요합니다.' : ''}`)
    root.querySelector('#labProposalDialog').close()
    if (p.mode === 'rotate') state.year = p.targetYear
    state.proposal = null
    await load()
  }
  const codePrefix = { daily: 'DY', equipment: 'EQ', fixed: 'FIX', pipette: 'PIP', group: 'GRP' }
  function nextDutyCode(kind, extraCodes = []) {
    const stem = `${codePrefix[kind] || 'DUTY'}-${state.year}-`
    const taken = [...state.duties.map((d) => d.code), ...extraCodes]
    const numbers = taken.filter((code) => code.startsWith(stem) && /^\d+$/.test(code.slice(stem.length)))
      .map((code) => Number(code.slice(stem.length)))
    return `${stem}${String(Math.max(0, ...numbers) + 1).padStart(3, '0')}`
  }
  function openDuty(d = null, copy = false) {
    if (copy && !d) return
    const dialog = root.querySelector('#labDutyDialog'), form = dialog.querySelector('form')
    form.reset()
    form.elements.id.value = copy ? '' : d?.id || ''
    form.dataset.copyFrom = copy ? d.id : ''
    form.dataset.originalKind = copy ? '' : d?.kind || ''
    form.dataset.otherFrequency = d?.kind === 'equipment' ? '' : d?.frequency || ''
    form.dataset.otherCategory = d?.kind === 'daily' ? '' : d?.category || ''
    dialog.querySelector('#labDutyHeading').textContent = copy ? `${d.title} · 복사 등록` : d ? '부업무 수정' : '부업무 등록'
    for (const key of ['code','kind','title','slots','min_level','weight','detail']) {
      if (d) form.elements[key].value = d[key] ?? ''
    }
    setDutySelect(form, 'category', d?.category || '')
    setDutySelect(form, 'frequency', d?.frequency || '')
    const area = d?.area || ''
    form.elements.area.value = area
    if (area && form.elements.area.value !== area) {
      form.elements.area.value = '__new__'
      form.elements.area_other.value = area
    }
    syncAreaField(form)
    if (state.slotWeightsReady) form.elements.slot_weights.value = Object.entries(d?.slot_weights || {}).map(([slot, weight]) => `${slot}:${weight}`).join(', ')
    if (state.smeSyncReady) form.elements.room_key.value = d?.room_key || roomForArea(d?.area || '')
    if (!d || copy) form.elements.code.value = nextDutyCode(form.elements.kind.value)
    const selectedTeams = new Set((d?.allowed_teams || '').split(',').map((team) => team.trim()))
    const standard = new Set(DUTY_TEAMS.map(([value]) => value))
    dialog.querySelector('#labLegacyTeams').innerHTML = [...selectedTeams].filter((team) => team && !standard.has(team))
      .map((team) => `<label><input type="checkbox" name="allowed_teams" value="${esc(team)}" checked />기존 설정: ${esc(team)}</label>`).join('')
    form.querySelectorAll('[name="allowed_teams"]').forEach((input) => { input.checked = selectedTeams.has(input.value) })
    form.elements.fixed_only.checked = Boolean(d?.fixed_only)
    form.elements.active.checked = copy ? true : d ? d.active : true
    if (state.morningFlagReady) {
      form.elements.morning_required.checked = d ? Boolean(d.morning_required) : form.elements.kind.value === 'daily'
      form.dataset.morningTouched = copy ? 'true' : ''
    }
    dialog.querySelector('[data-lab-delete-duty]').hidden = copy || !d?.active
    form.elements.kind.disabled = false
    form.elements.type_change_date.value = state.year === new Date().getFullYear() ? today() : `${state.year}-01-01`
    syncDailyFields(form)
    dialog.showModal()
    if (copy) { form.elements.title.focus(); form.elements.title.select() }
  }
  const selectedDutyValue = (form, field) => form.elements[field].value === '__new__'
    ? form.elements[`${field}_other`].value.trim() : form.elements[field].value
  const selectedArea = (form) => selectedDutyValue(form, 'area')
  function syncDutySelect(form, field) {
    const custom = form.elements[field].value === '__new__'
    form.querySelector(`#labDuty${field === 'category' ? 'Category' : 'Frequency'}OtherField`).hidden = !custom
    form.elements[`${field}_other`].required = custom && !form.elements[field].disabled
  }
  function setDutySelect(form, field, value) {
    form.elements[field].value = value
    if (value && form.elements[field].value !== value) {
      form.elements[field].value = '__new__'
      form.elements[`${field}_other`].value = value
    } else form.elements[`${field}_other`].value = ''
    syncDutySelect(form, field)
  }
  function syncAreaField(form) {
    const custom = form.elements.area.value === '__new__'
    form.querySelector('#labDutyAreaOtherField').hidden = !custom
    form.elements.area_other.required = custom
    if (custom) form.elements.area_other.focus()
    if (state.smeSyncReady && form.elements.kind.value === 'equipment' && !form.elements.room_key.value) {
      form.elements.room_key.value = roomForArea(selectedArea(form))
    }
  }
  function syncDailyFields(form) {
    const daily = form.elements.kind.value === 'daily'
    const equipment = form.elements.kind.value === 'equipment'
    if (state.morningFlagReady && !form.elements.id.value && !form.dataset.morningTouched)
      form.elements.morning_required.checked = daily
    form.querySelector('#labEquipmentRoleNote').hidden = !equipment
    if (state.smeSyncReady) {
      form.querySelector('#labDutyRoomField').hidden = !equipment
      if (equipment && !form.elements.room_key.value) form.elements.room_key.value = roomForArea(selectedArea(form))
    }
    form.querySelector('#labMinLevelHelp').textContent = equipment
      ? '기기 정 담당은 Level 제한 없이 지정 소속의 SME/중간관리자 중에서 선택합니다. 이 최소 Level은 부 담당에게만 적용됩니다.'
      : '새 업무는 미정이 기본값입니다. 업무별로 선택하고 언제든 수정할 수 있습니다.'
    if (daily) {
      if (selectedDutyValue(form, 'category') !== '청소/정리') form.dataset.otherCategory = selectedDutyValue(form, 'category')
      setDutySelect(form, 'category', '청소/정리')
    } else if (form.elements.category.disabled) setDutySelect(form, 'category', form.dataset.otherCategory || '')
    form.elements.category.disabled = daily
    syncDutySelect(form, 'category')
    if (equipment) {
      if (selectedDutyValue(form, 'frequency') !== EQUIPMENT_FREQUENCY) form.dataset.otherFrequency = selectedDutyValue(form, 'frequency')
      setDutySelect(form, 'frequency', EQUIPMENT_FREQUENCY)
    } else if (form.elements.frequency.disabled) {
      setDutySelect(form, 'frequency', form.dataset.otherFrequency || '')
    }
    form.elements.frequency.disabled = equipment
    syncDutySelect(form, 'frequency')
    const assignedCount = form.elements.id.value
      ? state.assignments.filter((a) => a.duty_id === form.elements.id.value).length : 0
    const changingAssigned = assignedCount > 0 && form.dataset.originalKind !== form.elements.kind.value
    const section = form.querySelector('#labTypeChangeFields')
    section.hidden = !changingAssigned
    section.querySelector('#labTypeChangeSummary').textContent = changingAssigned
      ? `현재 담당 ${assignedCount}명(자리)의 배정을 해제하고, 새 업무유형에서 담당자를 다시 지정해야 합니다.` : ''
    form.elements.type_change_date.required = changingAssigned
    form.elements.type_change_reason.required = changingAssigned
  }
  async function saveDuty(event) {
    event.preventDefault()
    const form = event.currentTarget, data = new FormData(form), id = data.get('id')
    const payload = Object.fromEntries(['title','detail'].map((k) => [k, String(data.get(k) || '').trim()]))
    payload.area = selectedArea(form)
    if (form.elements.area.value === '__new__' && !payload.area) return alert('새 구역 이름을 입력해 주세요.')
    payload.category = selectedDutyValue(form, 'category')
    payload.frequency = selectedDutyValue(form, 'frequency')
    if (form.elements.category.value === '__new__' && !payload.category) return alert('새 세부 분류를 입력해 주세요.')
    if (form.elements.frequency.value === '__new__' && !payload.frequency) return alert('새 수행 주기를 입력해 주세요.')
    payload.allowed_teams = data.getAll('allowed_teams').map((team) => String(team).trim()).join(',')
    payload.slots = Number(data.get('slots'))
    payload.weight = Number(data.get('weight'))
    if (!Number.isFinite(payload.weight) || payload.weight < 0 || payload.weight > 100) return alert('가중치는 0~100점 사이로 입력해 주세요.')
    if (state.slotWeightsReady) {
      const overrides = {}
      for (const entry of String(data.get('slot_weights') || '').split(',').map((x) => x.trim()).filter(Boolean)) {
        const match = entry.match(/^(\d+)\s*:\s*(\d+(?:\.\d{1,2})?)$/)
        if (!match || Number(match[1]) < 1 || Number(match[1]) > Number(data.get('slots')) || Number(match[2]) > 100 || overrides[match[1]] != null)
          return alert('순번별 가중치는 1:0.3, 2:0.2 형식으로 입력하고, 필요 인원 범위와 0~100점을 확인해 주세요.')
        overrides[match[1]] = Number(match[2])
      }
      payload.slot_weights = overrides
    }
    const selectedKind = data.get('kind')
    if (selectedKind === 'equipment') payload.frequency = EQUIPMENT_FREQUENCY
    if (!id && form.dataset.copyFrom && payload.title === state.duties.find((d) => d.id === form.dataset.copyFrom)?.title) {
      return alert('복사한 업무는 새 업무명으로 바꿔 주세요.')
    }
    const selectedLevel = data.get('min_level') ? Number(data.get('min_level')) : null
    payload.min_level = selectedLevel
    if (selectedKind === 'daily') payload.category = '청소/정리'
    if (['daily', 'equipment'].includes(selectedKind)) {
      const microArea = payload.area.includes('미생물')
      const teams = payload.allowed_teams.split(',').filter(Boolean)
      const microOnly = teams.length > 0 && teams.every((team) => team.includes('미생물'))
      if (microArea !== microOnly) return alert('미생물실 업무는 구역에 ‘미생물’을 입력하고 대상 소속을 미생물분석팀만 선택해 주세요. 일반 QC 업무에는 미생물팀을 선택할 수 없습니다.')
    }
    payload.fixed_only = data.get('fixed_only') === 'on'
    payload.active = data.get('active') === 'on'
    if (state.morningFlagReady) payload.morning_required = form.elements.morning_required.checked
    payload.kind = selectedKind
    if (state.smeSyncReady) {
      payload.room_key = selectedKind === 'equipment' ? (String(data.get('room_key') || '') || null) : null
      if (selectedKind === 'equipment' && !payload.room_key) return alert('기기 정 담당을 연동할 실을 선택하거나 ‘연동 안 함’을 선택해 주세요.')
    }
    if (!id) { payload.year = state.year; payload.code = nextDutyCode(selectedKind) }
    const changingKind = Boolean(id && state.duties.find((d) => d.id === id)?.kind !== selectedKind)
    const assignedPeople = id ? state.assignments.filter((a) => a.duty_id === id) : []
    if (id && !changingKind && assignedPeople.some((a) => a.slot > payload.slots)) return alert('이미 배정된 순번보다 필요 인원을 줄일 수 없습니다.')
    if (changingKind && assignedPeople.length) {
      const effectiveDate = String(data.get('type_change_date') || '')
      const reason = String(data.get('type_change_reason') || '').trim()
      if (!reason || effectiveDate.slice(0, 4) !== String(state.year)) return alert('변경 사유와 해당 운영 연도의 적용일을 확인해 주세요.')
      if (!confirm(`업무유형을 변경하고 현재 담당 ${assignedPeople.length}자리의 배정을 해제하시겠습니까? 담당자를 새 유형에 맞게 다시 지정해야 합니다.\n담당자: ${assignedPeople.map((a) => name(a.person_id)).join(', ')}`)) return
    }
    const button = form.querySelector('[type="submit"]'); button.disabled = true
    let result = changingKind && assignedPeople.length
      ? await supabase.rpc('lab_change_duty_kind', { p_duty_id: id, p_values: payload,
          p_reason: String(data.get('type_change_reason') || '').trim(), p_effective_date: data.get('type_change_date') })
      : id ? await supabase.from('lab_duties').update(payload).eq('id', id).select('id,min_level').single()
        : await supabase.from('lab_duties').insert(payload).select('id,min_level').single()
    if (!id && result.error?.code === '23505') {
      const { data: current, error: listError } = await supabase.from('lab_duties').select('code').eq('year', state.year)
      if (!listError) {
        payload.code = nextDutyCode(selectedKind, (current || []).map((d) => d.code))
        form.elements.code.value = payload.code
        result = await supabase.from('lab_duties').insert(payload).select('id,min_level').single()
      }
    }
    button.disabled = false
    const { data: savedDuty, error } = result
    if (error) return alert(`업무를 저장하지 못했습니다: ${error.message}${error.code === 'PGRST202' && changingKind ? '\n담당자가 있는 업무의 유형 변경 SQL을 Supabase에 먼저 적용해 주세요.' : ''}`)
    if (savedDuty.min_level !== selectedLevel) {
      await load()
      return alert(`선택한 최소 Level이 저장 과정에서 ${savedDuty.min_level ?? '미정'}으로 변경되었습니다. Supabase의 이전 아침업무 고정 규칙이 남아 있습니다. SQL Editor에서 최신 아침업무 Level 수정 SQL을 실행해 주세요.`)
    }
    if (state.smeSyncReady && selectedKind === 'equipment' && payload.active && payload.room_key !== 'manual') {
      const { data: sync, error: syncError } = await supabase.rpc('lab_sync_duty_primary', {
        p_duty_id: savedDuty.id,
        p_effective_date: state.year === new Date().getFullYear() ? today() : `${state.year}-01-01`,
      })
      if (syncError) {
        root.querySelector('#labDutyDialog').close()
        await load()
        return alert(`업무 조건은 저장했지만 정 담당 자동 반영에 실패했습니다: ${syncError.message}${syncError.code === 'PGRST202' ? '\nSupabase에 실별 SME 연동 보완 SQL을 적용해 주세요.' : ''}`)
      }
      state.notice = sync.status === 'updated' ? `${payload.title}: 정 담당을 ${sync.person_name} SME로 반영했습니다.`
        : sync.status === 'swapped' ? `${payload.title}: 정 담당을 ${sync.person_name} SME로 반영하고 이전 정 담당을 부 담당으로 옮겼습니다.`
        : sync.status === 'no_sme' ? `${payload.title}: 업무는 저장했습니다. 연동 실의 SME를 지정하면 정 담당을 반영할 수 있습니다.`
          : sync.status === 'duplicate' ? `${payload.title}: 업무는 저장했습니다. SME가 이미 부 담당이므로 중복 배정을 먼저 확인해 주세요.`
            : ''
    }
    root.querySelector('#labDutyDialog').close()
    await load()
  }
  async function deleteDuty() {
    const dialog = root.querySelector('#labDutyDialog')
    const d = state.duties.find((item) => item.id === dialog.querySelector('[name="id"]').value)
    if (!d?.active) return
    if (!confirm(`${d.code} · ${d.title} 업무를 삭제하시겠습니까? 기존 배정·변경 이력은 보존하며, 삭제된 업무 표시에서 복원할 수 있습니다.`)) return
    const button = dialog.querySelector('[data-lab-delete-duty]'); button.disabled = true
    const { error } = await supabase.from('lab_duties').update({ active: false }).eq('id', d.id)
    button.disabled = false
    if (error) return alert(`업무를 삭제하지 못했습니다: ${error.message}`)
    dialog.close()
    await load()
  }
  async function toggleMorningDuty(input) {
    if (!admin || !state.morningFlagReady) return
    const duty = state.duties.find((d) => d.id === input.dataset.labMorningToggle && d.active)
    if (!duty) return
    const requested = input.checked
    const scrollTop = root.querySelector('.lab-table-scroll')?.scrollTop || 0
    input.disabled = true
    const { data, error } = await supabase.from('lab_duties').update({ morning_required: requested })
      .eq('id', duty.id).select('morning_required').single()
    if (error || data?.morning_required !== requested) {
      input.checked = Boolean(duty.morning_required)
      input.disabled = false
      return alert(`아침 시간대 설정을 저장하지 못했습니다: ${error?.message || '저장 결과를 확인할 수 없습니다.'}`)
    }
    state.notice = `${duty.title}: 아침 시간대 업무 ${requested ? '체크' : '해제'}를 저장했습니다.`
    await load()
    const table = root.querySelector('.lab-table-scroll')
    if (table) table.scrollTop = scrollTop
  }
  function openAssignment(button) {
    if (!admin) return
    const d = state.duties.find((x) => x.id === button.dataset.labOpen)
    if (!d) return
    const slot = Number(button.dataset.labSlot || 1), role = button.dataset.labRole || roleOf(d)
    const a = assigned(d, role, slot)
    const dialog = root.querySelector('#labAssignDialog'), form = dialog.querySelector('form')
    form.elements.reason.value = ''
    dialog.querySelector('#labAssignError').hidden = true
    form.elements.duty_id.value = d.id; form.elements.slot.value = slot; form.elements.role.value = role
    dialog.querySelector('#labAssignTitle').textContent = `${d.code} · ${d.title} (${role === 'deputy' ? '부' : role === 'primary' && d.kind === 'equipment' ? '정' : slot + '번'})`
    const target = button.dataset.labTarget || a?.person_id || ''
    const options = candidates(d, role, slot)
    const eligibleIds = new Set(options.map((p) => p.id))
    const currentIneligible = a && !eligibleIds.has(a.person_id)
    const roleLabel = (d.kind === 'equipment' && role === 'deputy' || d.kind === 'fixed')
      && d.allowed_teams.split(',').some((team) => team.trim() === '컴플라이언스팀')
      ? '시험자 + 컴플라이언스팀 SME/중간관리자' : d.kind === 'equipment' && role === 'primary' ? 'SME/중간관리자 (Level 제한 없음)' : '시험자'
    dialog.querySelector('#labAssignFrom').textContent = `배정 대상: ${roleLabel} · 현재 담당: ${name(a?.person_id)}${currentIneligible ? ' · 현재 설정의 자격 조건에 맞지 않아 후보에서 제외됨' : ''}`
    form.elements.person_id.innerHTML = `${target && !eligibleIds.has(target) ? '<option value="__select__" disabled>적격한 새 담당자를 선택해 주세요</option>' : ''}<option value="">미배정으로 변경</option>${options.map((p) => `<option value="${p.id}">${esc(p.name)} · ${esc(p.team)}${d.kind === 'equipment' && role === 'deputy' ? ` · Level ${p.level ?? '미정'}` : ''} · ${personMetrics(p.id).count}건 · ${scoreText(personMetrics(p.id).score)}점</option>`).join('')}`
    const exclusionDetails = dialog.querySelector('#labCandidateExclusions')
    exclusionDetails.hidden = !['pipette', 'fixed'].includes(d.kind)
    exclusionDetails.open = false
    if (['pipette', 'fixed'].includes(d.kind)) {
      const excluded = state.people.filter((p) => !eligibleIds.has(p.id)
        && (d.kind === 'pipette' || isCompliance(p)))
        .sort((x, y) => x.name.localeCompare(y.name, 'ko'))
      exclusionDetails.querySelector('summary').textContent = `후보에서 제외된 인원 ${excluded.length}명 · 사유 보기`
      exclusionDetails.querySelector('#labExcludedRows').innerHTML = excluded.map((p) =>
        `<div class="lab-excluded-row" data-name="${esc(p.name.toLocaleLowerCase('ko-KR'))}"><b>${esc(p.name)}</b> · ${esc(p.team)}<small>${esc(d.kind === 'fixed' ? fixedExclusionReasons(p, d, role, slot) : pipetteExclusionReasons(p, d, role, slot))}</small></div>`).join('')
      const search = exclusionDetails.querySelector('#labExcludedSearch')
      search.value = ''
      search.oninput = () => exclusionDetails.querySelectorAll('.lab-excluded-row').forEach((row) => {
        row.hidden = !row.dataset.name.includes(search.value.toLocaleLowerCase('ko-KR').trim())
      })
    }
    form.elements.person_id.value = target && !eligibleIds.has(target) ? '__select__' : target
    form.elements.effective_date.value = state.year === new Date().getFullYear() ? today() : `${state.year}-01-01`
    dialog.showModal()
  }
  async function saveAssignment(event) {
    event.preventDefault()
    const form = event.currentTarget, data = new FormData(form)
    const errorField = root.querySelector('#labAssignError')
    const fail = (message, field) => { errorField.textContent = message; errorField.hidden = false; field?.focus() }
    const personId = form.elements.person_id.value
    const reason = String(data.get('reason') || '').trim()
    const effectiveDate = String(data.get('effective_date') || '')
    if (personId === '__select__') return fail('자격 조건에 맞는 새 담당자를 선택해 주세요.', form.elements.person_id)
    const duty = dutiesById().get(data.get('duty_id'))
    if (!duty) return fail('업무 정보를 다시 불러온 뒤 이관해 주세요.')
    if (assigned(duty, data.get('role'), Number(data.get('slot')))?.person_id === personId) return fail('현재 담당자와 같습니다. 변경할 담당자를 선택해 주세요.', form.elements.person_id)
    if (reason.length < 2) return fail('변경 사유를 2자 이상 입력한 뒤 변경 확정을 눌러 주세요.', form.elements.reason)
    if (!effectiveDate || Number(effectiveDate.slice(0, 4)) !== state.year) return fail('적용일은 해당 운영 연도로 지정해 주세요.', form.elements.effective_date)
    errorField.hidden = true
    const button = form.querySelector('[type="submit"]'); button.disabled = true
    const { error } = await supabase.rpc('lab_set_assignment', {
      p_duty_id: data.get('duty_id'), p_slot: Number(data.get('slot')), p_role: data.get('role'),
      p_person_id: personId || null, p_reason: reason, p_effective_date: effectiveDate
    })
    button.disabled = false
    if (error) return fail(`배정을 저장하지 못했습니다: ${error.message}`)
    root.querySelector('#labAssignDialog').close()
    state.notice = `${duty.title}: ${personId ? name(personId) : '미배정'}으로 담당 변경을 저장했습니다.`
    await load()
    if ((assigned(duty, data.get('role'), Number(data.get('slot')))?.person_id || '') !== personId) {
      state.notice = ''
      render()
      alert('저장 요청은 완료됐지만 배정표에 변경이 반영되지 않았습니다. 관리자에게 이 업무의 배정 이력을 확인해 달라고 요청해 주세요.')
    }
  }
  async function savePerson(event) {
    event.preventDefault()
    const form = event.currentTarget, data = new FormData(form)
    const previousRole = roleCategory(state.people.find((p) => p.id === state.personId)?.job_role)
    const payload = Object.fromEntries(['name','team','job_role','employment','join_month','hire_date','notes'].map((k) => [k, String(data.get(k) || '').trim()]))
    payload.level = data.get('level') ? Number(data.get('level')) : null
    for (const key of ['daily_allowed','equipment_allowed','group_allowed']) payload[key] = data.get(key) === 'on'
    payload.recommendation_excluded = data.get('recommendation_excluded') === 'on'
    if (payload.hire_date) payload.join_month = payload.hire_date.slice(0, 7)
    for (const key of ['join_month','hire_date']) if (!payload[key]) payload[key] = null
    if (payload.join_month && !/^\d{4}-(0[1-9]|1[0-2])$/.test(payload.join_month)) return alert('입사연월은 YYYY-MM으로 입력해 주세요.')
    const button = form.querySelector('[type="submit"]'); button.disabled = true
    const { error } = await supabase.from('lab_people').update(payload).eq('id', state.personId)
    button.disabled = false
    if (error) return alert(`인원 정보를 저장하지 못했습니다: ${error.message}`)
    if (previousRole !== payload.job_role) state.personFilter = payload.job_role
    await load()
  }
  async function addPerson() {
    const personName = prompt('추가할 인원의 이름을 입력해 주세요.')?.trim()
    if (!personName) return
    const { data, error } = await supabase.from('lab_people').insert({ name: personName, employment: '재직', job_role: '시험자', hire_date: today(), join_month: today().slice(0, 7) }).select('id').single()
    if (error) return alert(`인원을 추가하지 못했습니다: ${error.message}`)
    state.personId = data.id
    state.personFilter = '시험자'
    await load()
  }
  async function deleteSelectedPeople() {
    const selected = state.people.filter((p) => state.selectedPersonIds.has(p.id) && !p.is_hidden)
    if (!selected.length) return
    if (!confirm(`${selected.length}명을 인원 목록에서 삭제하시겠습니까? 배정·변경 이력은 보존하며, 해당 인원이 맡던 업무는 인원 변동 확인에 남습니다.`)) return
    const button = root.querySelector('[data-lab-delete-selected]'); button.disabled = true
    const { error } = await supabase.from('lab_people').update({ is_hidden: true }).in('id', selected.map((p) => p.id))
    if (error) { button.disabled = false; return alert(`선택 인원을 삭제하지 못했습니다: ${error.message}`) }
    state.selectedPersonIds.clear()
    state.personId = ''
    await load()
  }
  async function deletePerson() {
    const p = state.people.find((x) => x.id === state.personId)
    if (!p) return
    if (p.is_hidden) {
      const { error } = await supabase.from('lab_people').update({ is_hidden: false, employment: '재직' }).eq('id', p.id)
      if (error) return alert(`인원을 복원하지 못했습니다: ${error.message}`)
    } else {
      if (!confirm(`${p.name} 님을 인원 목록에서 삭제하시겠습니까? 배정·이력이 있으면 기록을 보존하고 목록에서 숨깁니다.`)) return
      const { error } = await supabase.from('lab_people').delete().eq('id', p.id)
      if (error?.code === '23503') {
        const result = await supabase.from('lab_people').update({ is_hidden: true }).eq('id', p.id)
        if (result.error) return alert(`인원을 숨기지 못했습니다: ${result.error.message}`)
      } else if (error) return alert(`인원을 삭제하지 못했습니다: ${error.message}`)
    }
    state.personId = ''
    await load()
  }
  async function togglePublished() {
    const action = state.published ? '검토 상태로 되돌립니다' : `게시를 확정합니다. 현재 미배정 ${gapCount()}자리, 자격·재직 확인 ${issues().length}건입니다`
    if (!confirm(`${action}. 계속하시겠습니까?`)) return
    const { error } = await supabase.from('lab_years').update({
      is_published: !state.published, published_at: state.published ? null : new Date().toISOString()
    }).eq('year', state.year)
    if (error) return alert(`게시 상태를 바꾸지 못했습니다: ${error.message}`)
    await load()
  }
  function bind() {
    root.querySelectorAll('[data-lab-room-sme]').forEach((form) => { form.onsubmit = saveRoomSme })
    root.querySelector('#labYear')?.addEventListener('change', (e) => { state.notice = ''; state.year = Number(e.target.value); state.proposal = null; state.showArchivedHistory = false; load() })
    root.querySelector('[data-lab-reset-history]')?.addEventListener('click', resetHistory)
    root.querySelector('[data-lab-archived-history]')?.addEventListener('click', () => { state.showArchivedHistory = !state.showArchivedHistory; render() })
    root.querySelectorAll('[data-lab-propose]').forEach((b) => { b.onclick = () => openProposal(b.dataset.labPropose) })
    root.querySelector('[data-lab-proposal-save]')?.addEventListener('click', saveProposal)
    root.querySelector('[data-lab-proposal-cancel]')?.addEventListener('click', () => root.querySelector('#labProposalDialog').close())
    root.querySelectorAll('[data-lab-kind]').forEach((b) => { b.onclick = () => { state.notice = ''; state.kind = b.dataset.labKind; state.tab = 'duties'; render() } })
    root.querySelectorAll('[data-lab-open]').forEach((b) => { b.onclick = () => openAssignment(b) })
    root.querySelectorAll('[data-lab-person]').forEach((b) => { b.onclick = () => { state.personId = b.dataset.labPerson; render() } })
    root.querySelector('#labRoleFilter')?.addEventListener('change', (event) => {
      state.personFilter = event.target.value
      state.personId = ''
      state.selectedPersonIds.clear()
      render()
    })
    const personSearch = root.querySelector('#labPersonSearch')
    if (personSearch) {
      let composing = false
      const update = () => {
        state.personSearch = personSearch.value
        const query = state.personSearch.toLocaleLowerCase('ko-KR').trim()
        const rows = [...root.querySelectorAll('.lab-person-row')]
        rows.forEach((row) => row.classList.toggle('hidden', !row.dataset.personSearch.includes(query)))
        const count = rows.filter((row) => !row.classList.contains('hidden')).length
        root.querySelector('#labPersonCount').textContent = `${count}명`
        root.querySelector('#labPersonEmpty').classList.toggle('hidden', count > 0)
        const available = [...root.querySelectorAll('.lab-person-row:not(.hidden) [data-lab-select-person]:not(:disabled)')]
        const selectAll = root.querySelector('#labSelectAllPeople')
        if (selectAll) {
          selectAll.disabled = !available.length
          selectAll.checked = available.length > 0 && available.every((box) => box.checked)
        }
      }
      personSearch.addEventListener('compositionstart', () => { composing = true })
      personSearch.addEventListener('compositionend', () => { composing = false; update() })
      personSearch.addEventListener('input', (event) => { if (!composing && !event.isComposing) update() })
    }
    root.querySelectorAll('[data-lab-select-person]').forEach((box) => { box.onchange = () => {
      if (box.checked) state.selectedPersonIds.add(box.dataset.labSelectPerson)
      else state.selectedPersonIds.delete(box.dataset.labSelectPerson)
      const button = root.querySelector('[data-lab-delete-selected]')
      button.disabled = !state.selectedPersonIds.size
      button.textContent = `선택 삭제 (${state.selectedPersonIds.size})`
      root.querySelector('#labSelectAllPeople').checked = [...root.querySelectorAll('.lab-person-row:not(.hidden) [data-lab-select-person]:not(:disabled)')].every((item) => item.checked)
    } })
    root.querySelector('#labSelectAllPeople')?.addEventListener('change', (event) => {
      root.querySelectorAll('.lab-person-row:not(.hidden) [data-lab-select-person]:not(:disabled)').forEach((box) => {
        box.checked = event.target.checked
        if (box.checked) state.selectedPersonIds.add(box.dataset.labSelectPerson)
        else state.selectedPersonIds.delete(box.dataset.labSelectPerson)
      })
      const button = root.querySelector('[data-lab-delete-selected]')
      button.disabled = !state.selectedPersonIds.size
      button.textContent = `선택 삭제 (${state.selectedPersonIds.size})`
    })
    root.querySelector('[data-lab-delete-selected]')?.addEventListener('click', deleteSelectedPeople)
    const kind = root.querySelector('#labKind'), search = root.querySelector('#labSearch')
    if (kind) kind.onchange = () => { state.kind = kind.value; updateDutyRows() }
    if (search) {
      let composing = false
      search.addEventListener('compositionstart', () => { composing = true })
      search.addEventListener('compositionend', () => { composing = false; state.search = search.value; updateDutyRows() })
      search.addEventListener('input', (event) => {
        state.search = search.value
        if (!composing && !event.isComposing) updateDutyRows()
      })
    }
    root.querySelector('#labShowInactiveDuties')?.addEventListener('change', (event) => { state.showInactiveDuties = event.target.checked; updateDutyRows() })
    root.querySelector('#labDutyRows')?.addEventListener('change', (event) => {
      if (event.target.matches('[data-lab-morning-toggle]')) toggleMorningDuty(event.target)
    })
    root.querySelector('[data-lab-add-person]')?.addEventListener('click', addPerson)
    root.querySelector('[data-lab-delete-person]')?.addEventListener('click', deletePerson)
    root.querySelector('#labShowHidden')?.addEventListener('change', (e) => { state.showHidden = e.target.checked; render() })
    root.querySelector('[data-lab-publish]')?.addEventListener('click', togglePublished)
    root.querySelector('#labPersonForm')?.addEventListener('submit', savePerson)
    root.querySelector('#labAssignForm')?.addEventListener('submit', saveAssignment)
    root.querySelector('[data-lab-cancel]')?.addEventListener('click', () => root.querySelector('#labAssignDialog').close())
    root.querySelector('[data-lab-add-duty]')?.addEventListener('click', () => openDuty())
    root.querySelector('[data-lab-manage-options]')?.addEventListener('click', () => {
      const dialog = root.querySelector('#labOptionDialog')
      dialog.querySelector('#labOptionField').value = 'area'
      updateOptionRows()
      dialog.showModal()
    })
    root.querySelector('#labOptionField')?.addEventListener('change', updateOptionRows)
    root.querySelector('[data-lab-option-close]')?.addEventListener('click', () => root.querySelector('#labOptionDialog').close())
    root.querySelectorAll('[data-lab-edit-duty]').forEach((b) => { b.onclick = () => openDuty(state.duties.find((d) => d.id === b.dataset.labEditDuty)) })
    root.querySelectorAll('[data-lab-copy-duty]').forEach((b) => { b.onclick = () => openDuty(state.duties.find((d) => d.id === b.dataset.labCopyDuty), true) })
    root.querySelector('#labDutyForm')?.addEventListener('submit', saveDuty)
    root.querySelector('#labDutyForm [name="morning_required"]')?.addEventListener('change', (event) => {
      event.currentTarget.form.dataset.morningTouched = 'true'
    })
    root.querySelector('#labDutyForm [name="kind"]')?.addEventListener('change', (event) => {
      const form = event.currentTarget.form
      if (!form.elements.id.value) form.elements.code.value = nextDutyCode(event.currentTarget.value)
      syncDailyFields(form)
    })
    root.querySelector('#labDutyForm [name="area"]')?.addEventListener('change', (event) => syncAreaField(event.currentTarget.form))
    for (const field of ['category', 'frequency']) root.querySelector(`#labDutyForm [name="${field}"]`)
      ?.addEventListener('change', (event) => syncDutySelect(event.currentTarget.form, field))
    root.querySelector('#labDutyForm [name="area_other"]')?.addEventListener('input', (event) => {
      const form = event.currentTarget.form
      if (state.smeSyncReady && form.elements.kind.value === 'equipment' && !form.elements.room_key.value)
        form.elements.room_key.value = roomForArea(selectedArea(form))
    })
    root.querySelector('[data-lab-delete-duty]')?.addEventListener('click', deleteDuty)
    root.querySelector('[data-lab-duty-cancel]')?.addEventListener('click', () => root.querySelector('#labDutyDialog').close())
    root.querySelectorAll('[data-lab-print]').forEach((b) => { b.onclick = () => {
      root.dataset.print = b.dataset.labPrint
      window.addEventListener('afterprint', () => { root.dataset.print = '' }, { once: true })
      window.print()
    } })
    root.querySelector('[data-lab-xlsx]')?.addEventListener('click', () => {
      try { exportWorkbook() } catch (error) { alert(`엑셀 파일을 만들지 못했습니다: ${error.message}`) }
    })
  }

  return { show: async () => { state.notice = ''; if (!state.loaded) await load(); else render() } }
}
