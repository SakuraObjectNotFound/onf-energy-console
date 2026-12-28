<!--
  SPDX-FileCopyrightText: 2026 object not found
  SPDX-License-Identifier: MIT
-->

<script setup lang="ts">
import { computed, ref, watch, onMounted, onUnmounted, nextTick } from 'vue'
import { CheckCheck, Download, FileClock, Save, ClipboardPaste, RotateCcw, Calculator, Undo2 } from 'lucide-vue-next'
import { api, ApiError, readApi, type Station } from './api'
import MarketBreakdown from './MarketBreakdown.vue'
import {
  alignReadings, batteryFields, bidChanges, describeOrigin, draftIssue, exportVersion, parsePairs, PasteError,
  replacementPrompt, rowIssue, startTime, validDeliveryDay, resolveVersion, bidPairs, compareDraft, draftResult, meterDifferences, meterPairs,
  type Bid, type Day, type Device, type Draft, type History, type InputIssue, type Meter, type Origin, type Reading, type Version
} from './MarketData'

const props = defineProps<{ station: Station; writable: boolean; offline?: boolean; demo: boolean; initialDate?: string; initialVersion?: string }>()
const emit = defineEmits<{ dirty: [changed: boolean]; submitting: [message: string]; date: [value: string, version: string, push: boolean] }>()
const stationPath = computed(() => '/api/stations/' + props.station.id)
const marketPath = computed(() => stationPath.value + '/market')
const date = ref('')
const day = ref<Day>()
const versionLink = ref('')
const missingVersion = ref(false)
const conflict = ref(false)
const latestDraft = ref<Version>()
type Action = 'save' | 'confirm' | 'settle'
type Trial = { meters: Meter[]; origin: Origin; amount: number }
const actionName = { save: '保存申报', confirm: '确认申报', settle: '模拟入账' }
const sending = ref('')
const pending = ref<{ action: Action; path: string; rejected: boolean; trial?: Trial }>()
const comparison = ref<Trial>()
const copied = ref(false)
const differences = computed(() => comparison.value && bill.value ? meterDifferences(comparison.value.meters, bill.value.lines) : [])
const unfiled = computed(() => !!comparison.value && !copied.value && !!differences.value.length)
const changes = computed(() => draft.value && latestDraft.value ? compareDraft(draft.value, latestDraft.value.plan) : [])
const draft = ref<Draft>()
const previousBids = ref<{ rows: Bid[]; applied: string }>()
const noBill = computed(() => !props.writable && !!day.value && !day.value.latest && !missingVersion.value)
const selected = ref<Version | null>(null)
const history = ref<History[]>([])
const devices = ref<Device[]>([])
const device = ref('')
const baseline = ref('')
const meters = ref<Meter[]>([])
const manual = (): Origin => ({ kind: 'MANUAL', deviceCode: null, powerEdited: false, priceEdited: false })
const origin = ref<Origin>(manual())
const meterHold = ref('')
const previous = ref<{ meters: Meter[]; origin: Origin; hold: string; device: string; paste: boolean; changed: boolean }>()
const issue = ref<InputIssue>()
const pasteBox = ref<HTMLTextAreaElement>()
const workspace = ref<HTMLElement>()
const review = ref<HTMLDialogElement>()
const quotePreview = ref<NonNullable<Version['settlement']>>()
let finishReview: ((accepted:boolean)=>void) | undefined
async function verifyQuote(quote:NonNullable<Version['settlement']>) {
  quotePreview.value=quote
  await nextTick()
  if (!review.value) return false
  review.value.returnValue=''
  review.value.showModal()
  return new Promise<boolean>(resolve=>{finishReview=resolve})
}
function dismiss(accepted:boolean) {
  finishReview?.(accepted)
  finishReview=undefined
  quotePreview.value=undefined
}
const busy = ref(false)
const error = ref('')
const notice = ref('')
const block = ref(0)
const pasting = ref(false)
const pairs = ref('')
const active = computed(() => selected.value?.meta)
const isOld = computed(() => active.value?.version !== day.value?.latest?.meta.version)
const editable = computed(() => props.writable && !isOld.value && !active.value?.confirmedAt)
const metering = computed(() => props.writable && !isOld.value && !!active.value?.confirmedAt && !active.value.settledAt)
const dirty = computed(() => !!draft.value && JSON.stringify(draft.value) !== baseline.value)
const hasChanges = computed(() => !!sending.value || !!pending.value || unfiled.value || dirty.value || !!pairs.value.trim() || (metering.value && meters.value.some(m => m.actualKw !== null || m.deviationPrice !== 0.6)))

// 翻页或滚动后焦点可能仍停在旧的数值框。
function guardStep(event: KeyboardEvent) {
  const input = event.target
  if (!(input instanceof HTMLInputElement) || input.type !== 'number' ||
      (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) return
  const rect = input.getBoundingClientRect()
  const v = window.visualViewport
  const x = v?.offsetLeft ?? 0, y = v?.offsetTop ?? 0
  if (rect.left >= x && rect.top >= y && rect.right <= x + (v?.width ?? innerWidth) &&
      rect.bottom <= y + (v?.height ?? innerHeight) &&
      document.elementFromPoint(rect.left + 3, rect.top + rect.height / 2) === input) return
  event.preventDefault()
  input.blur()
}
function warnBeforeUnload(event: BeforeUnloadEvent) {
  event.preventDefault()
  event.returnValue = true
}
watch(hasChanges, changed => {
  emit('dirty', changed)
  if (changed) window.addEventListener('beforeunload', warnBeforeUnload)
  else window.removeEventListener('beforeunload', warnBeforeUnload)
})
// 缩放、旋转和外层导航改变布局时，不能让键盘继续编辑屏幕外的单元格。
let frame = 0
let rowAnchor: HTMLTableRowElement | undefined
let previousWidth = 0
function rememberRow() {
  if (frame || review.value?.open || !workspace.value) return
  const rows = workspace.value.querySelectorAll<HTMLTableRowElement>('.table-scroll tbody tr')
  rowAnchor = undefined
  if (!rows.length) return
  const last = rows[rows.length - 1]
  const end = last.getBoundingClientRect()
  if (end.top < innerHeight && end.bottom <= innerHeight + 1 && end.bottom > 0) {
    rowAnchor = last
    return
  }
  let distance = Infinity
  for (const row of rows) {
    const r = row.getBoundingClientRect()
    if (r.top >= innerHeight) break
    if (r.bottom <= 0) continue
    const delta = Math.abs((r.top + r.bottom - innerHeight) / 2)
    if (delta < distance) { distance = delta; rowAnchor = row }
  }
}
function keepEditorVisible() {
  cancelAnimationFrame(frame)
  frame = requestAnimationFrame(() => {
    frame = 0
    if (review.value?.open) return
    const input = document.activeElement
    if (!(input instanceof HTMLInputElement) || input.type !== 'number' || !workspace.value?.contains(input)) {
      if (rowAnchor && workspace.value?.contains(rowAnchor)) {
        const r = rowAnchor.getBoundingClientRect()
        if (r.top < 0 || r.bottom > innerHeight + 1) rowAnchor.scrollIntoView({ block: 'center', behavior: 'instant' })
      }
      rememberRow()
      return
    }
    const target = input.closest('td') ?? input
    const bounds = target.getBoundingClientRect()
    const viewport = window.visualViewport
    const top = viewport?.offsetTop ?? 0
    const bottom = top + (viewport?.height ?? window.innerHeight)
    const table = input.closest('.table-scroll')
    const left = table?.getBoundingClientRect().left ?? 0
    const right = table?.getBoundingClientRect().right ?? window.innerWidth
    if (bounds.top < top + 4 || bounds.bottom > bottom - 4 || bounds.left < left || bounds.right > right) {
      target.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' })
    }
  })
}
const layout = new ResizeObserver(([entry]) => {
  if (previousWidth === entry.contentRect.width) return
  previousWidth = entry.contentRect.width
  keepEditorVisible()
})
onMounted(() => {
  if (workspace.value) layout.observe(workspace.value)
  window.addEventListener('resize', keepEditorVisible)
  window.addEventListener('scroll', rememberRow, { passive: true })
  window.visualViewport?.addEventListener('resize', keepEditorVisible)
})
onUnmounted(() => {
  layout.disconnect()
  window.removeEventListener('resize', keepEditorVisible)
  window.removeEventListener('scroll', rememberRow)
  window.visualViewport?.removeEventListener('resize', keepEditorVisible)
  cancelAnimationFrame(frame)
  dismiss(false)
  emit('submitting', '')
  ++generation
  readRequest?.abort()
  emit('dirty', false)
  window.removeEventListener('beforeunload', warnBeforeUnload)
})
const bill = computed(() => selected.value?.settlement)
const plan = computed(() => selected.value?.plan)
const powerLimit = computed(() => metering.value || bill.value ? plan.value!.powerKw : props.station.powerKw)
const meterLabel = computed(() => describeOrigin(bill.value ? bill.value.origin : origin.value))
const unitRule = '96 段各 15 分钟。计划金额和偏差金额每段分别四舍五入到分，再按日求和。'
function localZone(zone: string) {
  const id = zone.replace(/^(?:UTC|GMT)([+-]\d{2}:\d{2})$/, '$1')
  try { new Intl.DateTimeFormat('zh-CN', { timeZone: id }); return id }
  catch { return null }
}
const time = (ts: number) => {
  const zone = localZone(plan.value?.zone ?? props.station.zone)
  return new Date(ts).toLocaleString('zh-CN', { timeZone: zone ?? 'UTC', hour12: false }) + (zone ? '' : ' UTC')
}
const display = (n: number, digits = 2) => n.toLocaleString('zh-CN', { maximumFractionDigits: digits, minimumFractionDigits: digits })
const energy = (n: number) => n.toLocaleString('zh-CN', { maximumFractionDigits: 8 })

function defaultDate() {
  if (props.demo) return '2026-08-21'
  const today = new Date().toLocaleDateString('sv-SE', { timeZone: localZone(props.station.zone) ?? 'UTC' })
  return new Date(Date.parse(today + 'T00:00:00Z') + 86400000).toISOString().slice(0, 10)
}

function resetStatus() {
  notice.value = error.value = ''
  issue.value = undefined
}

function fieldAttrs(field: string, index?: number) {
  const invalid = issue.value?.field === field && issue.value.index === index
  return {
    id: 'market-' + field + (index == null ? '' : '-' + index),
    'aria-invalid': invalid || undefined, 'aria-describedby': invalid ? 'market-error' : undefined
  }
}

async function locate(problem: InputIssue) {
  resetStatus()
  issue.value = problem
  error.value = problem.message
  if (!problem.field) return
  if (problem.index != null) block.value = Math.floor(problem.index / 16)
  // 切到正确的 16 段后输入框才会存在，服务端校验返回时也要等 fieldset 恢复可用。
  await nextTick()
  const input = document.getElementById(fieldAttrs(problem.field, problem.index).id)
  input?.focus({ preventScroll: true })
  if (input) (input.closest('td') ?? input).scrollIntoView({ block: 'center', inline: 'center' })
}

let generation = 0
let readRequest: AbortController | undefined
async function run<T>(task: (signal: AbortSignal) => Promise<T>, use: (value: T) => void) {
  const id = ++generation
  readRequest?.abort()
  readRequest = new AbortController()
  busy.value = true
  resetStatus()
  try {
    const result = await task(readRequest.signal)
    if (generation === id) use(result)
  } catch (cause) {
    if (id === generation) {
      const message = cause instanceof Error ? cause.message : '读取交易数据失败'
      const match = message.match(/^第\s*(\d+)\s*段/)
      if (match && +match[1] >= 1 && +match[1] <= 96) {
        const index = +match[1] - 1
        void locate({ index, field: message.includes('单价') ? 'price' : 'power', message: startTime(index) + ' ' + message })
      } else error.value = message
    }
  } finally {
    if (id === generation) busy.value = false
  }
}

function show(item: Version | null, sample?: Draft) {
  missingVersion.value = conflict.value = false
  latestDraft.value = comparison.value = pending.value = undefined
  copied.value = false
  previousBids.value = undefined
  selected.value = item
  if (item) {
    draft.value = {
      baseVersion: item.meta.version,
      battery: { ...item.plan.battery },
      bids: item.plan.points.map(({ slot, powerKw, price }) => ({ slot, powerKw, price }))
    }
  } else {
    draft.value = sample
  }
  baseline.value = JSON.stringify(draft.value)
  meters.value = item?.settlement?.lines ?? Array.from({ length: 96 }, (_, i) =>
    ({ slot: i + 1, actualKw: null, deviationPrice: 0.6 }))
  origin.value = manual()
  previous.value = undefined
  meterHold.value = pairs.value = ''
  pasting.value = false
}

function load(next: string, requested = '', push = false) {
  if (!validDeliveryDay(next)) {
    error.value = '交割日无效，请重新选择日期。'
    return
  }
  const base = marketPath.value
  const path = base + '/' + next
  const station = stationPath.value
  return run(async signal => {
    const [data, days, all] = await Promise.all([
      readApi<Day>(path, signal), readApi<History[]>(base + '/history', signal), readApi<Device[]>(station + '/devices', signal)
    ])
    const version = resolveVersion(data, requested)
    const sample = version === undefined && props.writable ? await readApi<Draft>(path + '/demo', signal) : undefined
    const item = version && version !== data.latest?.meta.version
      ? await readApi<Version>(path + '/versions/' + version, signal) : data.latest
    return { data, days, all, sample, item, missing: version === null }
  }, ({ data, days, all, sample, item, missing }) => {
    day.value = data
    history.value = days
    devices.value = all.filter(d => d.kind === 'ESS')
    device.value = devices.value[0]?.code ?? ''
    date.value = next
    block.value = 0
    show(missing ? null : item, sample)
    missingVersion.value = missing
    versionLink.value = requested
    emit('date', next, requested, push)
  })
}

function discard() {
  if (unfiled.value) return window.confirm('本次计量与账单不同。离开后将丢弃本地计量，确定继续？')
  return !hasChanges.value || window.confirm('当前输入尚未保存。放弃修改并继续？')
}

function pickDay(event: Event) {
  const target = event.target as HTMLSelectElement | HTMLInputElement
  const next = target.value
  target.value = target.tagName === 'SELECT' ? '' : date.value
  if (next && discard()) void load(next, '', true)
}

function pickVersion(event: Event) {
  const target = event.target as HTMLSelectElement
  const v = Number(target.value)
  target.value = String(active.value?.version)
  if (discard()) void load(date.value, String(v), true)
}

watch([() => props.station.id, () => props.initialDate, () => props.initialVersion], ([station, value, version = ''], [oldStation]) => {
  const next = value || defaultDate()
  if (station === oldStation && date.value === next && versionLink.value === version && day.value) return
  ++generation
  readRequest?.abort()
  busy.value = false
  if (review.value?.open) review.value.close()
  day.value = undefined
  show(null)
  history.value = []
  date.value = validDeliveryDay(next) ? next : ''
  versionLink.value = version
  void load(next, version)
}, { immediate: true })

function sample() {
  if (!discard()) return
  void run(signal => readApi<Draft>(marketPath.value + '/' + date.value + '/demo', signal), data => {
    if (noBill.value) {
      show(null, data)
      return
    }
    previousBids.value = undefined
    pairs.value = ''
    pasting.value = false
    draft.value = { ...data, baseVersion: active.value?.version ?? 0 }
    notice.value = '已填入两充两放示例，保存前请核对约束。'
  })
}

function undoBids() {
  const saved = previousBids.value
  if (!editable.value || !draft.value || !saved) return
  if (JSON.stringify(draft.value.bids) !== saved.applied &&
    !window.confirm('撤销粘贴也会放弃之后手改的申报功率和单价。确定撤销？')) return
  draft.value.bids = saved.rows
  previousBids.value = undefined
  resetStatus()
  notice.value = '已恢复粘贴前的申报功率与单价。'
}

async function applyPairs() {
  resetStatus()
  try {
    const values = parsePairs(pairs.value, powerLimit.value, metering.value)
    if (metering.value) {
      const rows = values.map(([actualKw, deviationPrice], i) => ({ slot: i + 1, actualKw, deviationPrice }))
      if (!replaceMeters(rows, { ...manual(), kind: 'PASTE', priceEdited: rows.some(m => m.deviationPrice !== 0.6) })) return
    } else if (editable.value && draft.value) {
      const rows = values.map(([powerKw, price], i) => ({ slot: i + 1, powerKw, price }))
      const prompt = bidChanges(draft.value.bids, rows)
      if (prompt && (dirty.value || active.value) && !window.confirm(prompt)) return
      if (prompt) {
        previousBids.value = { rows: draft.value.bids, applied: JSON.stringify(rows) }
        draft.value.bids = rows
      }
    }
    pasting.value = false
    pairs.value = ''
    notice.value = '已填入 96 点，尚未提交。'
  } catch (cause) {
    error.value = (cause as Error).message
    await nextTick()
    const input = pasteBox.value
    if (!input) return
    input.focus({ preventScroll: true })
    if (cause instanceof PasteError) {
      const lines = input.value.split('\n')
      const start = lines.slice(0, cause.index).reduce((length, line) => length + line.length + 1, 0)
      input.setSelectionRange(start, start + lines[cause.index].length)
      const height = parseFloat(getComputedStyle(input).lineHeight)
      input.scrollTop = (cause.index + 0.5) * height - input.clientHeight / 2
      input.scrollLeft = 0
    }
    input.scrollIntoView({ block: 'center' })
  }
}

function replaceMeters(next: Meter[], source: Origin) {
  const paste = source.kind === 'PASTE'
  const prompt = replacementPrompt(meters.value, next, origin.value, paste)
  if (prompt && !window.confirm(prompt)) return false
  // 保留上一组输入与来源，撤销也要恢复原设备的核对状态。
  previous.value = { meters: meters.value, origin: origin.value, device: device.value, hold: meterHold.value, paste, changed: false }
  meters.value = next
  origin.value = source
  meterHold.value = ''
  resetStatus()
  return true
}
function markEdited(field: 'powerEdited' | 'priceEdited') {
  origin.value[field] = true
  if (previous.value && (field === 'powerEdited' || previous.value.paste)) previous.value.changed = true
}
function undoReplacement() {
  const saved = previous.value
  if (!saved) return
  if (saved.changed && !window.confirm('撤销替换也会放弃之后手改的' + (saved.paste ? '功率和偏差单价' : '功率') + '。确定撤销？')) return
  // 设备导入和模拟只替换功率。撤销这两类操作时保留后续调整过的单价。
  meters.value = saved.paste ? saved.meters : saved.meters.map((m, i) => ({ ...m, deviationPrice: meters.value[i].deviationPrice }))
  origin.value = saved.paste ? saved.origin : { ...saved.origin, priceEdited: origin.value.priceEdited }
  device.value = saved.device
  meterHold.value = saved.hold
  previous.value = undefined
  resetStatus()
  notice.value = '已撤销上一次替换，恢复原计量来源。'
}
function populateMeter(kw: number[], kind: 'DEVICE' | 'SIMULATION', deviceCode: string | null = null) {
  const rows = meters.value.map((m, i) => ({ ...m, actualKw: kw[i] }))
  if (!replaceMeters(rows, { kind, deviceCode, powerEdited: false, priceEdited: origin.value.priceEdited })) return
  notice.value = (kind === 'DEVICE' ? '已导入 ' + deviceCode + ' 当日 96 点功率' : '已生成模拟计量') + '，已保留偏差单价。'
}
function simulate() {
  populateMeter(draft.value!.bids.map(b => Number((b.powerKw * 0.98).toFixed(6))), 'SIMULATION')
}
function changeDevice() {
  if (meters.value.some(m => m.actualKw !== null)) meterHold.value = '切换设备后尚未导入新曲线。'
}
function keepPrevious() {
  if (!window.confirm('保留原表格数据继续核对？\n' + meterLabel.value + '\n本次所选设备的曲线未写入表格。')) return
  device.value = origin.value.deviceCode ?? devices.value[0]?.code ?? ''
  meterHold.value = ''
  resetStatus()
}
function importCurve() {
  const from = day.value!.startMs
  const code = device.value
  const hold = meterHold.value
  meterHold.value = '本次设备曲线未导入，表格仍为原值。'
  const query = new URLSearchParams({
    deviceCode: code, from: String(from), to: String(from + 86400000), limit: '97'
  })
  void run(async signal => alignReadings(await readApi<Reading[]>(stationPath.value + '/telemetry?' + query, signal), from, powerLimit.value),
    kw => {
      meterHold.value = hold
      populateMeter(kw, 'DEVICE', code)
    })
}

async function readConflict(signal: AbortSignal) {
  const data = await readApi<Day>(marketPath.value + '/' + date.value, signal)
  if (signal.aborted) return
  latestDraft.value = data.latest ?? undefined
}

async function copyDraft() {
  if (!draft.value) return
  try {
    await navigator.clipboard.writeText(bidPairs(draft.value.bids))
    notice.value = '已复制本地 96 段功率和单价。'
  } catch {
    workspace.value?.querySelector<HTMLTextAreaElement>('textarea.local-bids')?.select()
    notice.value = '已选中本地 96 段，请手动复制。'
  }
}

async function copyMeters() {
  const trial = comparison.value
  if (!trial) return
  try {
    await navigator.clipboard.writeText(meterPairs(trial.meters))
    if (trial !== comparison.value) return
    copied.value = true
    notice.value = '已复制本地 96 段实测功率和偏差单价。'
  } catch {
    workspace.value?.querySelector<HTMLTextAreaElement>('.comparison textarea')?.select()
    notice.value = '已选中本地 96 段，请手动复制。'
  }
}

function receipt(item: Version, message: string) {
  if (!day.value) return
  const version = item.meta.version
  if (version >= (day.value.latest?.meta.version ?? 0)) day.value.latest = item
  day.value.versions = [item.meta, ...day.value.versions.filter(m => m.version !== version)].sort((a,b) => b.version - a.version)
  history.value = [{ day: date.value, version: day.value.latest!.meta.version }, ...history.value.filter(h => h.day !== date.value)]
  show(item)
  versionLink.value = String(version)
  emit('date', date.value, versionLink.value, false)
  notice.value = '#' + props.station.id + ' · ' + date.value + ' · v' + version + '　' + message
  void nextTick(() => workspace.value?.scrollIntoView({ block: 'start' }))
}

// 回执中断后只查原站点、交割日和版本，不自动重发。
async function reconcile(signal: AbortSignal) {
  const request = pending.value
  if (!request || !day.value || !draft.value) return
  const { path, action, rejected, trial } = request
  if (action === 'settle' && trial) {
    const item = await readApi<Version>(path, signal)
    if (signal.aborted || pending.value !== request) return
    pending.value = undefined
    if (!item.settlement) {
      notice.value = '尚未查到入账记录。已保留计量，请重新试算。'
      return
    }
    receipt(item, rejected ? '该版本已先行入账，本次提交被拒。' : '已查到原账单，请核对本次计量。')
    comparison.value = trial
    return
  }
  if (action === 'settle') return
  const base = draft.value.baseVersion
  const version = action === 'confirm' ? base : base + 1
  const data = await readApi<Day>(path, signal)
  const target = data.latest?.meta.version === version ? data.latest
    : data.versions.some(m => m.version === version) ? await readApi<Version>(path + '/versions/' + version, signal) : null
  if (signal.aborted || pending.value !== request || !draft.value) return
  const result = draftResult(action, draft.value, data, target)
  pending.value = undefined
  if (result === 'matched' && target) {
    day.value = data
    receipt(target, (rejected ? '本次提交未生效，已查到相同内容。' : '已核对原申报。') +
      (target.settlement ? '已结算。' : target.meta.confirmedAt ? '申报已锁定。' : '草稿已保存。'))
  } else if (result === 'retry' && !rejected) {
    notice.value = '未查到本次' + actionName[action] + '结果。输入已保留，请核对后再提交。'
  } else {
    conflict.value = true
    latestDraft.value = data.latest ?? undefined
    notice.value = '原申报状态已变更，已保留本地内容。'
  }
}

function checkResult() {
  if (!props.offline && !busy.value && pending.value) void run(reconcile, () => {})
}

// 断网时保留原表与离页保护。重新验证身份后只查回执。
watch(() => props.offline, offline => {
  if (offline) {
    if (review.value?.open) review.value.close('cancel')
  } else checkResult()
})

function update(action: Action) {
  if (busy.value || props.offline || !props.writable || pending.value || conflict.value ||
      (action === 'settle' && (!metering.value || meterHold.value))) return
  const base = marketPath.value + '/' + date.value + '/versions'
  const path = base + '/' + active.value?.version
  if (pairs.value.trim()) {
    pasting.value = true
    error.value = '粘贴区还有未应用的数据，请先填入表格或清空粘贴区。'
    return
  }
  const problem = action === 'save' ? draftIssue(draft.value!, powerLimit.value)
    : action === 'settle' ? rowIssue(meters.value, powerLimit.value) : undefined
  if (problem) return void locate(problem)
  const label = props.station.name + '（站点 ' + props.station.id + '）\n交割日 ' + date.value + ' · ' +
    (plan.value?.zone ?? props.station.zone) + ' · v' + active.value?.version
  if (action === 'confirm' && !window.confirm(label + '\n计划金额 ' + display(plan.value!.amount) +
    ' 元，96 点已保存。确认后该日申报将锁定，无法继续改版。确认申报？')) return
  const scope = '#' + props.station.id + ' · ' + date.value + ' · v' +
    (action === 'save' ? draft.value!.baseVersion + 1 : active.value?.version)
  void run(async signal => {
    let trial: Trial | undefined
    if (action === 'settle') {
      const data = { meters: meters.value.map(m => ({ ...m })), origin: { ...origin.value } }
      const quote = await api<NonNullable<Version['settlement']>>(path + '/preview', 'POST', data)
      if (signal.aborted || props.offline || !await verifyQuote(quote) || signal.aborted || props.offline) return
      trial = { ...data, amount: quote.amount }
    }
    sending.value = '正在' + actionName[action] + ' · ' + scope
    emit('submitting', sending.value)
    try {
      if (action === 'save') return await api<Version>(base, 'POST', draft.value)
      if (action === 'confirm') return await api<Version>(path + '/confirm', 'POST')
      return await api<Version>(path + '/settle', 'POST', { meters: trial!.meters, origin: trial!.origin })
    } catch (cause) {
      if (signal.aborted) return
      if (cause instanceof ApiError && cause.status < 500 && ![408,409].includes(cause.status)) {
        throw new ApiError(cause.status, scope + ' · ' + actionName[action] + '失败。' + cause.message)
      }
      pending.value = {
        action, path: action === 'settle' ? path : marketPath.value + '/' + date.value,
        rejected: cause instanceof ApiError && cause.status === 409, trial
      }
      if (!props.offline) await reconcile(signal)
    } finally {
      if (!signal.aborted) {
        sending.value = ''
        emit('submitting', '')
      }
    }
  }, result => {
    if (!result || !day.value) return
    receipt(result, action === 'save' ? '已校验并保存全部 96 点。'
      : action === 'confirm' ? '申报已锁定，请填写计量功率及偏差单价。' : '模拟结算已入账，可导出逐段明细。')
  })
}

function returnToBands() {
  const bands = workspace.value?.querySelector<HTMLElement>('.bands')
  bands?.querySelector<HTMLButtonElement>('[aria-pressed=true]')?.focus({ preventScroll: true })
  bands?.scrollIntoView({ block: 'center' })
}

const curve = computed(() => {
  if (!draft.value) return []
  const b = draft.value.battery
  const capacity = editable.value ? props.station.capacityKwh : plan.value?.capacityKwh ?? props.station.capacityKwh
  let soc = Number(b.initialSoc)
  return draft.value.bids.map((bid, i) => {
    const power = Number(bid.powerKw) || 0
    const eta = power < 0 ? b.chargeEfficiency / 100 : 100 / (b.dischargeEfficiency || 1)
    soc -= power * 25 * eta / capacity
    const end = plan.value && !dirty.value ? plan.value.points[i].endSoc : soc
    return { slot: bid.slot, power, end, invalid: !Number.isFinite(end) || end < b.minSoc - 1e-8 || end > b.maxSoc + 1e-8 }
  })
})
const scale = computed(() => Math.max(1, ...curve.value.map(c => Math.abs(c.power)), ...meters.value.map(m => Math.abs(m.actualKw ?? 0))))
const socLine = computed(() => curve.value.map(({ end }, i) =>
  (i * 10 + 5) + ',' + (158 - Math.min(100, Math.max(0, end || 0)) * 1.5)).join(' '))
const meterLine = computed(() => meters.value.every(m => Number.isFinite(m.actualKw))
  ? meters.value.map(({ actualKw }, i) => (i * 10 + 5) + ',' + (83 - actualKw! * 75 / scale.value)).join(' ') : '')
const summary = computed(() => {
  const raw = curve.value.map(c => c.power / 4)
  return {
    charge: raw.filter(q => q < 0).reduce((a, b) => a - b, 0),
    discharge: raw.filter(q => q > 0).reduce((a, b) => a + b, 0),
    violation: curve.value.find(c => c.invalid || Math.abs(c.power) > props.station.powerKw)
  }
})
const indices = computed(() => Array.from({ length: 16 }, (_, i) => block.value * 16 + i))
function chartPick(event: MouseEvent) {
  const rect = (event.currentTarget as HTMLElement).getBoundingClientRect()
  block.value = Math.max(0, Math.min(5, Math.floor(6 * (event.clientX - rect.left) / rect.width)))
}
</script>

<template>
  <div ref="workspace" class="market" @keydown.capture="guardStep">
    <div v-if="pending" class="panel recovery" role="status">
      <b>{{ actionName[pending.action] }}结果待核对 · #{{ station.id }} · {{ date }} · v{{ pending.action === 'save' ? (draft?.baseVersion ?? 0) + 1 : active?.version }}</b>
      <p>{{ busy ? '正在查询原记录…' : '输入已保留，提交可能已生效。请在联网后核对，暂不可编辑或重复提交。' }}</p>
      <button class="btn" :disabled="busy || offline" @click="checkResult">核对{{ pending.action === 'settle' ? '入账' : actionName[pending.action] }}结果</button>
    </div>
    <p v-else-if="offline && hasChanges" class="info" role="status">本次输入已保留。请重新连接后核对，再提交。</p>
    <fieldset :disabled="busy || offline || !!pending">
      <section class="panel declaration" @input="resetStatus">
        <div class="market-tools">
          <label class="day">交割日 <input type="date" :value="date" @change="pickDay" /></label>
          <select v-if="history.length" aria-label="历史交割日" @change="pickDay">
            <option value="">历史交割日</option>
            <option v-for="h in history" :key="h.day" :value="h.day">{{ h.day }} · v{{ h.version }}</option>
          </select>
          <select v-if="active" aria-label="申报版本" :value="active.version" @change="pickVersion">
            <option v-for="m in day?.versions" :key="m.version" :value="m.version">
              v{{ m.version }} · {{ m.settledAt ? '已结算' : m.confirmedAt ? '已确认' : m.version === day?.latest?.meta.version ? '草稿' : '历史' }}
            </option>
          </select>
          <button class="btn" @click="discard() && load(date, versionLink)" title="重新读取交割日" aria-label="刷新交割日"><RotateCcw :size="15"/></button>
          <div class="spacer"></div>
          <button v-if="selected && !dirty" class="btn" @click="exportVersion(station.id, date, selected, isOld)">
            <Download :size="16"/> 导出{{ bill ? '结算' : '申报' }}明细
          </button>
          <button v-if="editable && draft && (dirty || !active)" :disabled="conflict" class="btn primary" @click="update('save')">
            <Save :size="16"/> 保存{{ active ? '新版本' : '草稿' }}
          </button>
          <button v-else-if="active && editable" :disabled="conflict" class="btn primary" @click="update('confirm')"><CheckCheck :size="16"/> 确认申报</button>
          <button v-if="metering" class="btn primary" :disabled="!!meterHold" @click="update('settle')"><Calculator :size="16"/> 试算并核对</button>
        </div>
        <p v-if="error && !pending" id="market-error" class="error" role="alert">{{ error }}</p>
        <p v-else-if="!pending && (busy || notice)" class="info" role="status">{{ busy ? sending || '正在读取数据…' : notice }}</p>

        <div v-if="missingVersion" class="no-bill" role="alert">
          <h2>{{ date }} 找不到指定版本，请重新选择。</h2>
          <button v-if="day?.latest" class="btn" @click="load(date, String(day.latest.meta.version), true)">查看最新 v{{ day.latest.meta.version }}</button>
          <button v-else class="btn" @click="load(date, '', true)">查看当日状态</button>
        </div>
        <div v-if="conflict && draft" class="no-bill">
          <b role="alert">版本已变化。本地草稿基于 v{{ draft.baseVersion }}，已暂停保存。</b>
          <button class="btn" @click="copyDraft">复制本地 96 段</button>
          <textarea class="local-bids" readonly rows="2" aria-label="本地申报功率和单价" :value="bidPairs(draft.bids)"></textarea>
          <template v-if="latestDraft">
            <b>本地与最新 v{{ latestDraft.meta.version }} 有 {{ changes.length }} 处差异</b>
            <div v-if="changes.length" class="diff">
              <p v-for="row in changes" :key="row.label">{{ row.label }} · 本地 {{ row.local }} · 最新 {{ row.latest }}</p>
            </div>
            <button class="btn" @click="discard() && load(date, String(latestDraft.meta.version), true)">切换到 v{{ latestDraft.meta.version }}</button>
          </template>
          <button v-else class="btn" @click="run(readConflict, () => {})">重新核对最新版</button>
        </div>
        <section v-if="comparison && bill" class="comparison" aria-label="本次计量与已入账记录">
          <b v-if="differences.length" role="alert">本次试算 {{ display(comparison.amount) }} 元未采用。已入账 {{ display(bill.amount) }} 元，计量有 {{ differences.length }} 段不同。</b>
          <b v-else>已入账 {{ display(bill.amount) }} 元，本次计量与账单 96 段一致。</b>
          <p>本次 · {{ describeOrigin(comparison.origin) }}<br>入账 · {{ describeOrigin(bill.origin) }}</p>
          <div v-if="differences.length" class="diff" tabindex="0" aria-label="计量差异">
            <p v-for="(d, i) in differences" :key="d.time"><strong>{{ i === 0 ? '首个差异 ' : '' }}{{ d.time }}</strong>
              · 本次 {{ d.local.actualKw }} kW，单价 {{ d.local.deviationPrice }} · 入账 {{ d.posted.actualKw }} kW，单价 {{ d.posted.deviationPrice }}</p>
          </div>
          <template v-if="differences.length">
            <button class="btn" @click="copyMeters">{{ copied ? '已复制本地计量' : '复制本地 96 段计量' }}</button>
            <textarea readonly rows="2" aria-label="本地实测功率和偏差单价" :value="meterPairs(comparison.meters)"></textarea>
          </template>
        </section>
        <div v-if="noBill" class="no-bill">
          <h2>{{ date }} 暂无申报或账单</h2>
          <div v-if="history.length" class="market-tools">
            最近有记录的交割日
            <button v-for="h in history.slice(0, 3)" :key="h.day" class="btn" @click="load(h.day, '', true)">{{ h.day }} · v{{ h.version }}</button>
          </div>
          <span v-else>该站尚无历史申报。</span>
          <button class="btn" @click="draft ? show(null) : sample()">{{ draft ? '收起示例计划' : '查看示例计划' }}</button>
        </div>

        <template v-if="draft">
          <p class="error" v-if="!localZone(plan?.zone ?? station.zone)">浏览器无法识别站点时区，时间戳按 UTC 显示。请核对交割日。</p>
          <div class="summary">
            <h2>{{ bill ? '模拟结算' : noBill ? '示例计划' : '日前模拟申报' }}</h2>
            <span v-if="!active" class="muted">{{ noBill ? '仅供参考，未写入账单' : dirty ? '未保存' : '示例计划，尚未保存' }}</span>
            <span v-if="isOld" class="muted">历史版本，只读</span>
            <button v-if="isOld && day?.latest" class="btn" @click="load(date, String(day.latest.meta.version), true)">查看最新 v{{ day.latest.meta.version }}</button>
            <span v-if="!writable && !isOld" class="muted">只读</span>
            <span v-if="!bill">充电 <strong>{{ display(summary.charge) }}</strong> kWh</span>
            <span v-if="!bill">放电 <strong>{{ display(summary.discharge) }}</strong> kWh</span>
            <span v-if="plan && !dirty">计划金额 <strong>{{ display(plan.amount) }}</strong> 元</span>
            <template v-if="bill">
              <span>净偏差 <strong>{{ energy(bill.deviationKwh) }}</strong> kWh</span>
              <span>偏差金额 <strong>{{ display(bill.adjustment) }}</strong> 元</span>
              <span class="total">合计 <strong>{{ display(bill.amount) }}</strong> 元</span>
            </template>
          </div>
          <p v-if="metering || bill" class="info">计量来源（填报） {{ meterLabel }}</p>
          <p class="muted">{{ unitRule }} 正数放电，负数充电。单价可为负，金额为负表示净支出。</p>
          <div class="legend">
            <span><i class="discharge"></i>放电为正</span><span><i class="charge"></i>充电为负</span>
            <span><i class="soc"></i>期末 SOC</span>
            <span v-if="meterLine"><i class="actual"></i>实测功率</span>
            <span class="muted">每段 15 分钟 · {{ plan?.zone ?? station.zone }}</span>
          </div>
          <div class="plot">
            <div class="axis"><span>{{ +scale.toFixed(3) }}</span><span>0 kW</span><span>−{{ +scale.toFixed(3) }}</span></div>
            <svg viewBox="0 0 960 166" preserveAspectRatio="none" role="img" aria-label="全日申报功率和荷电状态" @click="chartPick">
              <rect :x="160*block" width="160" height="166" class="highlight"/>
              <path v-for="y in [8,83,158]" :key="y" :d="'M0 '+y+'H960'" stroke="var(--line)"/>
              <path v-for="x in [160,320,480,640,800]" :key="x" :d="'M'+x+' 0V166'" stroke="var(--line)" stroke-dasharray="3 4"/>
              <rect v-for="(c, i) in curve" :key="c.slot" :x="i*10+1" width="8"
                    :y="83-Math.max(0,c.power)*75/scale" :height="Math.abs(c.power)*75/scale"
                    :fill="c.power < 0 ? 'var(--charge)' : 'var(--accent)'">
                <title>{{ startTime(i) }} · {{ c.power }} kW · {{ display(c.end) }}%</title>
              </rect>
              <polyline :points="socLine" fill="none" stroke="var(--soc)" stroke-width="2" vector-effect="non-scaling-stroke"/>
              <polyline v-if="meterLine" :points="meterLine" fill="none" stroke="var(--actual)" stroke-width="2" stroke-dasharray="5 3" vector-effect="non-scaling-stroke"/>
            </svg>
            <div class="axis"><span>100%</span><span>50%</span><span>0%</span></div>
          </div>
          <div class="bands" aria-label="选择明细时段">
            <button v-for="n in 6" :key="n" :aria-pressed="block === n-1" @click="block = n-1">
              {{ startTime((n-1)*16) }}<span>–{{ startTime(n*16) }}</span>
            </button>
          </div>

          <p v-if="editable && summary.violation" class="error">{{ startTime(summary.violation.slot - 1) }} {{ Math.abs(summary.violation.power) > powerLimit ? '申报功率超过额定值' : '段末 SOC 超出允许范围' }}。保存时将校验全部 96 点。</p>
          <div class="battery">
            <label v-for="f in batteryFields" :key="f.key">{{ f.label }}
              <span>
                <input v-if="editable" v-bind="fieldAttrs(f.key)" type="number" min="0" max="100" step="0.001" v-model.number="draft.battery[f.key]" />
                <b v-else>{{ draft.battery[f.key] }}</b> %
              </span>
            </label>
          </div>
          <div v-if="active" class="trail muted">
            <FileClock :size="15"/>
            <span>v{{ active.version }} · {{ active.createdBy }} 保存于 {{ time(active.createdAt) }}</span>
            <span v-if="active.confirmedAt">{{ active.confirmedBy }} 确认于 {{ time(active.confirmedAt) }}</span>
            <span v-if="active.settledAt">{{ active.settledBy }} 结算于 {{ time(active.settledAt) }}</span>
          </div>
        </template>
      </section>

      <section v-if="draft" class="panel entries" @input="resetStatus">
        <div class="market-tools">
          <h2>{{ metering || bill ? '计量与偏差' : '申报明细' }}</h2>
          <span class="muted">{{ startTime(block*16) }}–{{ startTime((block+1)*16) }}</span>
          <div class="spacer"></div>
          <button v-if="editable" class="btn" @click="sample">载入示例计划</button>
          <button v-if="editable && previousBids" class="btn" @click="undoBids"><Undo2 :size="15"/> 撤销粘贴</button>
          <template v-if="metering">
            <select v-if="devices.length" v-model="device" aria-label="储能计量设备" @change="changeDevice">
              <option v-for="d in devices" :value="d.code" :key="d.code">{{ d.name }} · {{ d.code }}</option>
            </select>
            <button v-if="devices.length" class="btn" @click="importCurve">导入设备曲线</button>
            <button class="btn" @click="simulate">生成模拟计量</button>
            <button v-if="previous" class="btn" @click="undoReplacement"><Undo2 :size="15"/> 撤销替换</button>
          </template>
          <button v-if="editable || metering" class="btn" :aria-expanded="pasting" @click="pasting = !pasting"><ClipboardPaste :size="15"/> 粘贴 96 点</button>
        </div>
        <p v-if="error && metering && !pasting && !pending" class="error">{{ error }}</p>
        <p v-if="metering && meterHold && !busy" class="error" role="status">
          {{ meterHold }} 结算已暂停。请重新导入、粘贴 96 点或重新生成模拟计量。
          <button class="btn" @click="keepPrevious">核对并沿用原表格</button>
        </p>
        <div v-if="pasting" class="paste">
          <label>按 00:00 至 23:45 排列 96 行，每行两列{{ metering ? '（实测 kW、偏差单价）' : '（申报 kW、申报单价）' }}，用逗号或制表符分隔，不含表头。
            <span v-if="error" class="error paste-error">{{ error }}</span>
            <textarea ref="pasteBox" rows="4" wrap="off" v-model="pairs" spellcheck="false"></textarea>
          </label>
          <button class="btn primary" @click="applyPairs">填入表格</button>
        </div>
        <p class="units muted">
          每段平均功率范围 ±{{ powerLimit }} kW，{{ metering || bill ? '实测最多 6 位小数，偏差电量按实测减计划计算。' : '申报最多 3 位小数。' }}
          单价范围 ±1,000 元/kWh，最多 4 位小数。仅供本地模拟。
          <template v-if="metering">导入前请确认设备代表交易边界，记录为 15 分钟平均值。导入和生成均保留表内偏差单价。</template>
        </p>
        <MarketBreakdown v-if="bill && plan" :lines="bill.lines.slice(block * 16, block * 16 + 16)" :plan="plan" />
        <div v-else class="table-scroll">
          <table>
            <thead>
              <tr><th>时段</th><th>申报 kW</th><th>申报单价</th><th>计划 kWh</th><th>期末 SOC</th>
                <th v-if="plan && !dirty">计划金额 / 元</th>
                <template v-if="metering"><th>实测 kW</th><th>偏差单价</th></template>
              </tr>
            </thead>
            <tbody>
              <tr v-for="i in indices" :key="i">
                <td>{{ startTime(i) }}</td>
                <td data-label="申报 kW" :data-message="error"><input v-if="editable" v-bind="fieldAttrs('power', i)" type="number" step="0.001" :aria-label="startTime(i)+' 申报功率'" v-model.number="draft.bids[i].powerKw" />
                  <span v-else>{{ draft.bids[i].powerKw }}</span></td>
                <td data-label="申报单价" :data-message="error"><input v-if="editable" v-bind="fieldAttrs('price', i)" type="number" step="0.0001" :aria-label="startTime(i)+' 申报单价'" v-model.number="draft.bids[i].price" />
                  <span v-else>{{ draft.bids[i].price }}</span></td>
                <td data-label="计划 kWh">{{ curve[i].power / 4 }}</td>
                <td data-label="期末 SOC" :class="{ bad: curve[i].invalid }">{{ display(curve[i].end) }}%</td>
                <td data-label="计划金额 / 元" v-if="plan && !dirty">{{ display(plan.points[i].amount) }}</td>
                <template v-if="metering">
                  <td data-label="实测 kW" :data-message="error"><input v-bind="fieldAttrs('power', i)" type="number" step="0.000001" :aria-label="startTime(i)+' 实测功率'" v-model.number="meters[i].actualKw" @input="markEdited('powerEdited')" /></td>
                  <td data-label="偏差单价" :data-message="error"><input v-bind="fieldAttrs('price', i)" type="number" step="0.0001" :aria-label="startTime(i)+' 偏差单价'" v-model.number="meters[i].deviationPrice" @input="markEdited('priceEdited')" /></td>
                </template>
              </tr>
            </tbody>
          </table>
          <div class="meter-end market-tools">
            <button class="btn" @click="returnToBands">返回时段</button>
            <button v-if="metering" class="btn primary" :disabled="!!meterHold" @click="update('settle')">
              <Calculator :size="16"/> 试算全部 96 段
            </button>
          </div>
        </div>
      </section>
    </fieldset>
    <dialog ref="review" class="preview" aria-labelledby="quote-title" @close="dismiss(review?.returnValue==='accept')">
      <form v-if="quotePreview && plan" method="dialog">
        <header>
          <div class="quote-id">
            <h2 id="quote-title" :title="station.name"><span>入账前核对 · {{ station.name }}</span>（{{ station.id }}）</h2>
            <b>{{ date }} · v{{ active?.version }} · {{ plan.zone }}</b>
          </div>
        </header>
        <div class="quote-body">
          <div>
            <p class="quote-source">计量来源（填报） {{ describeOrigin(quotePreview.origin) }}</p>
            <p>计划 {{ display(plan.amount) }} 元，净偏差 {{ energy(quotePreview.deviationKwh) }} kWh，偏差金额 {{ display(quotePreview.adjustment) }} 元。<span class="quote-rule">{{ unitRule }}</span></p>
          </div>
          <MarketBreakdown :lines="quotePreview.lines" :plan="plan" class="preview-breakdown" tabindex="0" />
        </div>
        <footer class="market-tools">
          <strong>模拟结算 {{ display(quotePreview.amount) }} 元 · 入账后不可修改</strong>
          <button class="btn" value="cancel" autofocus>返回修改</button>
          <button class="btn primary" value="accept" :disabled="offline">确认模拟入账</button>
        </footer>
      </form>
    </dialog>
  </div>
</template>

<style scoped>
.market {
  --charge: #437fbc;
  --soc: #b96c17;
  --actual: #563a81;
  min-width: 0;
  color: var(--ink);
  font-size: 14px;
  font-variant-numeric: tabular-nums;
}
fieldset { padding: 0; min-width: 0; border: 0; margin: 0; display: grid; grid-template-columns: minmax(0,1fr); gap: 16px }
.market .panel { min-width: 0; padding: 18px 22px }
.no-bill { display: grid; justify-items: start; gap: 12px; margin-top: 20px; padding: 16px; border-radius: 8px; background: var(--soft) }
h2 { margin: 0; font-size: 17px; font-weight: 650 }
.market-tools, .day, .summary, .legend, .trail, .legend span {
  display: flex; flex-wrap: wrap; align-items: center; gap: 8px;
}
.spacer { flex: 1 }
.day { font-weight: 600 }
.market input, .market select, textarea {
  color: var(--ink); font: inherit; min-height: 32px; min-width: 0;
  background: #fff; border: 1px solid var(--line); border-radius: 6px; padding: 5px 8px;
}
.market select { max-width: 100% }
.market input[type=number] { text-align: right; width: 110px; font-variant-numeric: tabular-nums }
.market :is(button, input, select, textarea):focus-visible { outline: 2px solid var(--accent); outline-offset: 1px }
.summary { margin-top: 20px; padding-top: 16px; border-top: 1px solid var(--line); gap: 12px 22px }
.summary span { color: var(--muted); font-size: 13px }
.summary strong { color: var(--ink); font-size: 18px; font-weight: 620; margin-inline: 3px }
.summary .total strong, .info { color: var(--accent) }
p { margin: 12px 0 0; line-height: 1.6; font-size: 13px }
.error, .bad { color: #b7352a }
.legend { gap: 10px 20px; margin: 18px 0 8px; font-size: 12px }
.legend span { gap: 6px }
.legend i { display: inline-block; width: 11px; height: 9px; border-radius: 2px }
.legend .discharge { background: var(--accent) }
.legend .charge { background: var(--charge) }
.legend .soc { width: 16px; height: 3px; background: var(--soc) }
.legend .actual { width: 16px; height: 0; border-top: 2px dashed var(--actual) }
.plot { display: grid; grid-template-columns: 62px minmax(0, 1fr) 42px; gap: 8px }
.plot svg { width: 100%; height: 176px; cursor: pointer; display: block }
.axis { display: flex; flex-direction: column; justify-content: space-between; color: var(--muted); font-size: 12px }
.axis:first-child { text-align: right }
.highlight { fill: var(--soft) }
.bands { display: grid; grid-template-columns: repeat(6, 1fr); margin: 2px 50px 18px 70px }
.bands button {
  margin: 0; border: 0; border-bottom: 2px solid transparent; padding: 7px 0; background: transparent;
  font: inherit; font-size: 12px; cursor: pointer; color: var(--muted);
}
.bands button:hover { color: var(--accent) }
.bands [aria-pressed=true] { color: var(--accent); background: var(--soft); border-color: var(--accent); font-weight: 650 }
.battery { display: grid; grid-template-columns: repeat(auto-fit, minmax(110px, 1fr)); gap: 12px; padding-top: 15px; border-top: 1px solid var(--line) }
.battery label { color: var(--muted); font-size: 13px }
.battery span { display: flex; gap: 6px; align-items: center; margin-top: 5px }
.battery span b { color: var(--ink); font-size: 15px }
.market .battery input { width: 100%; max-width: 150px; text-align: left }
.trail { gap: 6px 12px; margin-top: 15px; font-size: 12px }
.units { margin-bottom: 12px }
.paste { padding: 12px; background: var(--soft); margin-top: 12px; font-size: 13px }
.paste textarea { display: block; width: 100%; resize: vertical; margin: 8px 0; line-height: 20px }
.paste-error { display: block; margin-top: 6px }
.table-scroll { container-type: inline-size; overflow-x: auto; max-width: 100% }
.recovery { margin-bottom: 10px }
.local-bids { width: 100% }
.comparison { display: grid; grid-template-columns: minmax(0,1fr); gap: 8px; margin-top: 14px; padding: 14px; background: var(--soft); border-radius: 8px; overflow-wrap: anywhere }
.comparison b[role=alert] { color: #923907 }
.comparison p { margin-top: 0 }
.comparison button { justify-self: start }
.meter-end { display: none; margin-top: 12px }
.diff { width: 100%; max-height: 200px; overflow-y: auto }
.diff p { margin: 2px 0; overflow-wrap: anywhere }
.preview { width: 890px; height: min(750px,94dvh); max-height: 96dvh; overflow: hidden; font-size: 14px }
.preview form {
  height: 100%; display: grid; grid-template-columns: minmax(0,1fr);
  grid-template-rows: auto minmax(0,1fr) auto; padding: clamp(12px,2vw,20px); gap: 12px;
}
.quote-id { display: flex; align-items: baseline; flex-wrap: wrap; gap: 5px 14px }
.quote-body { display: grid; grid-template-rows: auto minmax(0, 1fr); min-height: 0; gap: 8px }
.quote-id h2 { display: flex; min-width: 0; max-width: 100%; white-space: nowrap }
.quote-id h2 span { overflow: hidden; text-overflow: ellipsis }
.quote-id b { font-size: 13px }
.preview p { margin: 6px 0 0; color: var(--muted); line-height: 1.45; overflow-wrap: anywhere }
.preview .quote-source { color: var(--ink); margin-top: 0 }
.preview-breakdown { overflow-y: auto; min-height: 0; overscroll-behavior: contain }
.preview strong { font-size: 16px; color: #126860; margin-right: auto }
.preview .market-tools { justify-content: space-between; margin: 0; padding: 0; border: 0 }
.market table { width: 100%; white-space: nowrap; font-size: 13px }
.market th, .market td { text-align: right; padding: 7px 10px; line-height: 24px }
.market th:first-child, .market td:first-child { text-align: left; background: #fff }
.market th:first-child { background: var(--soft) }
.market td input { min-height: 28px; padding: 3px 5px; line-height: 20px }
.market input[aria-invalid=true] { color: #972714; border-color: #b7352a; background: #fff6f2; outline-color: #b7352a }
.market td:has(input[aria-invalid=true])::after {
  content: attr(data-message); display: block; width: 110px; margin: 5px 0 0 auto; white-space: normal;
  color: #a5291f; text-align: left; line-height: 1.4; font-size: 12px;
}
@media (max-width: 1120px) {
  .bands span { display: none }
}
@media (max-width: 720px) {
  .market .panel { padding: 14px 12px }
  .summary { gap: 8px 14px }
  .spacer { display: none }
  .bands { margin: 0 31px 14px 43px }
  .bands button, .axis { font-size: 10px }
  .plot { grid-template-columns: 40px minmax(0, 1fr) 28px; gap: 3px }
  .plot svg { height: 142px }
  .market .battery { grid-template-columns: repeat(2, minmax(0, 1fr)) }
  .market :is(input, select) { font-size: 14px }
  .market-tools .btn { flex-shrink: 0 }
  .market td input { width: 88px }
  .preview form { gap: 9px }
  .preview strong { font-size: 14px }
  .preview .btn { padding-inline: 10px }
}
@media (max-width: 540px) {
  .preview strong { flex-basis: 100% }
}
@media (max-height: 510px) {
  .preview { max-width: calc(100vw - 16px); height: calc(100dvh - 14px) }
  .preview form { padding: 8px 12px; gap: 6px }
  .quote-id h2 { font-size: 15px }
  .preview .quote-rule { display: none }
  .preview p { margin-top: 3px; font-size: 12px; line-height: 1.3 }
  .preview .market-tools { gap: 5px }
  .preview strong { font-size: 13px }
  .preview .btn { padding: 5px 8px; min-height: 34px }
}
@container (max-width: 950px) {
  .meter-end { display: flex; justify-content: space-between }
  .market th, .market td { padding-inline: 5px }
}
@container (max-width: 800px) {
  .market table, .market tbody { display: block }
  .market thead { position: absolute; clip-path: inset(50%); width: 1px; overflow: hidden }
  .market tr { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(240px,100%),1fr)); gap: 4px 16px; margin-bottom: 14px }
  .market td { display: grid; grid-template-columns: auto minmax(0,1fr); gap: 6px; align-items: center; padding: 4px; white-space: normal; overflow-wrap: anywhere }
  .market td:first-child { grid-column: 1 / -1; display: block; background: var(--soft); font-weight: 650 }
  .market td[data-label]::before { content: attr(data-label); color: var(--muted); text-align: left }
  .market td input[type=number] { width: 100%; min-height: 34px }
  .market td:has(input[aria-invalid=true])::after { grid-column: 1 / -1; width: auto; margin: 0 }
}
@media (max-height: 300px), (max-height: 375px) and (max-width: 540px) {
  .preview form { padding: 6px 8px; gap: 4px }
  .quote-body { display: block; overflow-y: auto; overscroll-behavior: contain }
  .preview-breakdown { overflow: visible; margin-top: 4px }
}
</style>
