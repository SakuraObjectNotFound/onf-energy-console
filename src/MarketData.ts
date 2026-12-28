// SPDX-FileCopyrightText: 2026 object not found
// SPDX-License-Identifier: MIT

export interface Battery {
  initialSoc: number
  minSoc: number
  maxSoc: number
  chargeEfficiency: number
  dischargeEfficiency: number
}

export interface Bid { slot: number; powerKw: number; price: number }
export interface Meter { slot: number; actualKw: number | null; deviationPrice: number }
export interface Origin {
  kind: 'DEVICE' | 'SIMULATION' | 'PASTE' | 'MANUAL'
  deviceCode: string | null
  powerEdited: boolean
  priceEdited: boolean
}
export interface Draft { baseVersion: number; battery: Battery; bids: Bid[] }
export interface Reading { ts: number; powerKw: number | null }
export interface Device { code: string; name: string; kind: string }
export interface History { day: string; version: number }
export interface Meta {
  version: number
  createdAt: number
  createdBy: string
  confirmedAt: number | null
  confirmedBy: string | null
  settledAt: number | null
  settledBy: string | null
}
interface Point extends Bid { kwh: number; endSoc: number; amount: number }
interface Line extends Meter { actualKwh: number; deviationKwh: number; adjustment: number; amount: number }
export interface Version {
  meta: Meta
  plan: {
    zone: string; powerKw: number; capacityKwh: number; battery: Battery
    points: Point[]; chargeKwh: number; dischargeKwh: number; amount: number
  }
  settlement: { lines: Line[]; deviationKwh: number; adjustment: number; amount: number; origin?: Origin | null } | null
}
export interface Day { startMs: number; versions: Meta[]; latest: Version | null }

// 空参数取最新版本，失效的历史链接不能自动切回最新。
export function resolveVersion(day: Day, requested: string) {
  if (!requested) return day.latest?.meta.version
  return day.versions.find(m => String(m.version) === requested)?.version ?? null
}

export function bidPairs(bids: Bid[]) {
  return bids.map(bid => bid.powerKw + '\t' + bid.price).join('\n')
}

export function compareDraft(local: Draft, latest: Version['plan']) {
  const rows: { label: string; local: number; latest: number }[] = []
  function compare(label: string, a: number, b: number) {
    if (a !== b) rows.push({ label, local: a, latest: b })
  }
  for (const { label, key } of batteryFields) compare(label, local.battery[key], latest.battery[key])
  local.bids.forEach((bid, i) => {
    compare(startTime(i) + ' 功率', bid.powerKw, latest.points[i].powerKw)
    compare(startTime(i) + ' 单价', bid.price, latest.points[i].price)
  })
  return rows
}

export const startTime = (i: number) =>
  String(Math.floor(i / 4)).padStart(2, '0') + ':' + String((i % 4) * 15).padStart(2, '0')

export function validDeliveryDay(value: string) {
  if (!/^[1-9]\d{3}-\d{2}-\d{2}$/.test(value)) return false
  const ms = Date.parse(value + 'T00:00:00Z')
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === value
}

export const batteryFields: { key: keyof Battery; label: string }[] = [
  { key: 'initialSoc', label: '初始 SOC' }, { key: 'minSoc', label: 'SOC 下限' },
  { key: 'maxSoc', label: 'SOC 上限' }, { key: 'chargeEfficiency', label: '充电效率' },
  { key: 'dischargeEfficiency', label: '放电效率' }
]

export type InputIssue = { message: string; field?: string; index?: number }
// 数字输入框清空后 v-model.number 会暂时给出空字符串，不能当成 0。
const missing = (value: unknown) => value == null || value === ''
function numberError(value: unknown, label: string, limit: number, digits: number, percent = false) {
  if (missing(value)) return '请填写' + label + '。'
  if (typeof value !== 'number' || !Number.isFinite(value)) return label + '须为有效数字。'
  if (value < (percent ? 0 : -limit) || value > limit) {
    return label + '须在 ' + (percent ? '0% 至 100%' : '±' + limit + (label.includes('功率') ? ' kW' : ' 元/kWh')) + ' 以内。'
  }
  if (Number(value.toFixed(digits)) !== value) return label + '最多 ' + digits + ' 位小数。'
}

export function draftIssue(draft: Draft, limit: number): InputIssue | undefined {
  const battery = draft.battery
  for (const { key, label } of batteryFields) {
    const message = numberError(battery[key], label, 100, 3, true)
    if (message) return { field: key, message }
    if (key.endsWith('Efficiency') && battery[key] === 0) return { field: key, message: label + '须大于 0%。' }
  }
  if (battery.minSoc >= battery.maxSoc) return { field: 'minSoc', message: 'SOC 下限须低于上限。' }
  if (battery.initialSoc < battery.minSoc || battery.initialSoc > battery.maxSoc) {
    return { field: 'initialSoc', message: '初始 SOC 须在上下限之间。' }
  }
  return rowIssue(draft.bids, limit)
}

export function rowIssue(rows: Bid[] | Meter[], limit: number): InputIssue | undefined {
  if (rows.every(row => 'actualKw' in row && missing(row.actualKw))) {
    return { message: '缺 96 段实测功率，请导入设备曲线、生成模拟计量或粘贴 96 点。' }
  }
  for (const [index, row] of rows.entries()) {
    const meter = 'actualKw' in row
    const power = meter ? numberError(row.actualKw, '实测功率', limit, 6) : numberError(row.powerKw, '申报功率', limit, 3)
    const price = meter ? numberError(row.deviationPrice, '偏差单价', 1000, 4) : numberError(row.price, '申报单价', 1000, 4)
    if (power || price) return { field: power ? 'power' : 'price', index, message: startTime(index) + ' ' + (power || price) }
  }
}

// 只列出本次会覆盖的已有输入。来源相同但用户曾修改过时，也要保留撤销入口。
export function replacementPrompt(old: Meter[], next: Meter[], origin: Origin, paste: boolean) {
  const changed = old.flatMap((m, i) => {
    const power = m.actualKw !== next[i].actualKw && (!missing(m.actualKw) || origin.powerEdited)
    const price = paste && m.deviationPrice !== next[i].deviationPrice && (origin.priceEdited || m.deviationPrice !== 0.6)
    return power || price ? [startTime(i)] : []
  })
  if (!changed.length) return ''
  const span = changed.length === 96 ? '全天 96 段' :
    changed.slice(0, 4).join('、') + (changed.length > 4 ? ' 等 ' + changed.length + ' 段' : '')
  return '将替换' + span + '的' + (paste ? '实测功率和偏差单价' : '实测功率，偏差单价保留') +
    '。\n可撤销上一次替换。确定继续？'
}

export function bidChanges(old: Bid[], next: Bid[]) {
  const changed = old.filter((row, i) => row.powerKw !== next[i].powerKw || row.price !== next[i].price)
  if (!changed.length) return ''
  return '将替换 ' + changed.length + ' 段申报功率或单价，首个变动时刻为 ' + startTime(changed[0].slot - 1) +
    '。\n可撤销上一次替换。确定继续？'
}

export function originName(origin?: Origin | null) {
  if (!origin) return '来源未记录'
  switch (origin.kind) {
    case 'DEVICE': return '设备曲线 ' + origin.deviceCode
    case 'SIMULATION': return '模拟值（计划功率的 98%）'
    case 'PASTE': return '粘贴 96 点'
    case 'MANUAL': return '手工录入'
  }
}

export function describeOrigin(origin?: Origin | null) {
  if (!origin) return '来源及修改状态未记录'
  return [originName(origin), origin.powerEdited ? '功率已手动修改' : '功率未手动修改',
    origin.priceEdited ? '偏差单价已调整' : '偏差单价未调整'].join(' · ')
}

export class PasteError extends Error {
  index: number
  constructor(index: number, message: string) {
    super('第 ' + (index + 1) + ' 行 ' + startTime(index) + ' ' + message)
    this.index = index
  }
}

export function parsePairs(text: string, limit: number, metering: boolean) {
  // 保留首尾空单元格，避免粘贴数据错列。
  const lines = text.replace(/\r?\n$/, '').split(/\r?\n/)
  if (lines.length !== 96) throw new Error('需粘贴 96 行，不含表头。当前共 ' + lines.length + ' 行。')
  return lines.map((line, i) => {
    const pair = line.split(/[,，\t]/).map(s => s.trim())
    if (pair.length !== 2) throw new PasteError(i, '需要两列，用逗号或制表符分隔。')
    const labels = metering ? ['实测功率', '偏差单价'] : ['申报功率', '申报单价']
    for (const [column, text] of pair.entries()) {
      const label = labels[column]
      if (!text) throw new PasteError(i, '请填写' + label + '。')
      if (!/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(text)) throw new PasteError(i, label + '须为十进制数。')
      const digits = column === 1 ? 4 : metering ? 6 : 3
      const error = numberError(Number(text), label, column === 1 ? 1000 : limit, digits)
      if (error) throw new PasteError(i, error)
      // 保留文本精度检查，避免浮点转换抹掉极小的非零尾数。
      if ((text.split('.')[1] ?? '').replace(/0+$/, '').length > digits) {
        throw new PasteError(i, label + '最多 ' + digits + ' 位小数。')
      }
    }
    const [power, price] = pair.map(Number)
    return [power, price] as const
  })
}

export function alignReadings(rows: Reading[], startMs: number, limit: number) {
  if (rows.length !== 96) throw new Error('当日找到 ' + rows.length + ' 条记录，需完整的 96 条 15 分钟平均功率。')
  return rows.map((row, i) => {
    if (row.ts !== startMs + i * 900000 || row.powerKw === null || !Number.isFinite(row.powerKw)) {
      throw new Error(startTime(i) + ' 缺少平均功率或时间未对齐，未导入。')
    }
    const error = numberError(row.powerKw, '实测功率', limit, 6)
    if (error) throw new Error(startTime(i) + ' ' + error)
    return row.powerKw
  })
}

export function meterPairs(rows: Meter[]) {
  return rows.map(m => m.actualKw + '\t' + m.deviationPrice).join('\n')
}

export function meterDifferences(local: Meter[], posted: Meter[]) {
  return local.flatMap((row, i) =>
    row.actualKw === posted[i].actualKw && row.deviationPrice === posted[i].deviationPrice
      ? [] : [{ time: startTime(i), local: row, posted: posted[i] }])
}

// 只认原版的确认结果，或紧接本地底稿且内容一致的保存结果。
export function draftResult(action: 'save' | 'confirm', local: Draft, day: Day, target?: Version | null) {
  const base = local.baseVersion
  const expected = action === 'confirm' ? base : base + 1
  if (target?.meta.version === expected && !compareDraft(local, target.plan).length &&
      (action === 'save' || target.meta.confirmedAt != null)) return 'matched'
  if ((day.latest?.meta.version ?? 0) === base && !day.latest?.meta.confirmedAt) return 'retry'
  return 'conflict'
}

export function versionCsv(stationId: number, day: string, item: Version, historical: boolean) {
  const { meta, plan, settlement } = item
  const base = ['站点ID', '交割日', '版本', '时段', '起始', '申报kW', '申报元/kWh', '计划kWh', '期末SOC%', '计划金额元']
  const extra = ['实测kW', '实际kWh', '偏差kWh', '偏差元/kWh', '偏差金额元', '合计元',
    '计量来源（填报）', '手动修改功率', '调整偏差单价']
  const header = settlement ? base.concat(extra) : base
  const [stage, label] = settlement ? ['settled', '已结算'] : meta.confirmedAt != null ? ['confirmed', '已确认']
    : historical ? ['history', '历史'] : ['draft', '草稿']
  const stamp = (time: number | null) => time == null ? '' : new Date(time).toISOString()
  const timestamps = [label, plan.zone, stamp(meta.createdAt), stamp(meta.confirmedAt), stamp(meta.settledAt), stamp(Date.now())]
  header.push('导出时状态', '站点时区', '保存时间UTC', '确认时间UTC', '入账时间UTC', '导出时间UTC')
  const lines = plan.points.map((p, i) => {
    const cells = [stationId, day, meta.version, p.slot, startTime(i), p.powerKw, p.price, p.kwh, p.endSoc, p.amount.toFixed(2)]
    const line = settlement?.lines[i]
    const origin = settlement?.origin
    const status = (edited?: boolean) => edited == null ? '未记录' : edited ? '是' : '否'
    if (line) cells.push(line.actualKw!, line.actualKwh, line.deviationKwh, line.deviationPrice, line.adjustment.toFixed(2),
      line.amount.toFixed(2), originName(origin), status(origin?.powerEdited), status(origin?.priceEdited))
    return cells.concat(timestamps).join(',')
  })
  return { name: 'market-' + stationId + '-' + day + '-v' + meta.version + '-' + stage + '.csv',
    text: '\uFEFF' + [header.join(','), ...lines].join('\r\n') }
}

export function exportVersion(stationId: number, day: string, item: Version, historical: boolean) {
  const csv = versionCsv(stationId, day, item, historical)
  const blob = new Blob([csv.text], { type: 'text/csv;charset=utf-8' })
  const link = document.createElement('a')
  link.href = URL.createObjectURL(blob)
  link.download = csv.name
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 1000)
}
