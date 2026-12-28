// SPDX-FileCopyrightText: 2026 object not found
// SPDX-License-Identifier: MIT

import test from 'node:test'
import assert from 'node:assert/strict'
import {
  alignReadings, bidChanges, draftIssue, parsePairs, replacementPrompt, rowIssue, validDeliveryDay,
  bidPairs, compareDraft, resolveVersion, draftResult, meterPairs, meterDifferences, versionCsv
} from '../src/MarketData.ts'

const meters = (kw = 0) => Array.from({ length: 96 }, (_, i) => ({ slot: i + 1, actualKw: kw, deviationPrice: 0.6 }))
const source = { kind: 'DEVICE', deviceCode: 'ESS-01', powerEdited: false, priceEdited: false }

test('已选版本只按原版本打开，失效链接不回退最新版', () => {
  const day = { latest: { meta: { version: 2 } }, versions: [{ version: 2 }, { version: 1 }] }
  assert.equal(resolveVersion(day, ''), 2)
  assert.equal(resolveVersion(day, '1'), 1)
  for (const key of ['0', '-1', '3', 'v1', '1.0']) assert.equal(resolveVersion(day, key), null)
  assert.equal(resolveVersion({ versions: [], latest: null }, ''), undefined)
  assert.equal(resolveVersion({ versions: [], latest: null }, '1'), null)
})

test('版本冲突保留 96 段并显示电池、功率和单价的差异', () => {
  const bids = meters().map(({ slot }) => ({ slot, powerKw: -1.123, price: 0.81 }))
  const local = { battery: { initialSoc: 40 }, bids }
  const latest = { battery: { initialSoc: 45 }, points: structuredClone(bids) }
  latest.points[0].price = 0.76
  latest.points[95].powerKw = 5
  assert.deepEqual(compareDraft(local, latest), [
    { label: '初始 SOC', local: 40, latest: 45 },
    { label: '00:00 单价', local: 0.81, latest: 0.76 },
    { label: '23:45 功率', local: -1.123, latest: 5 }
  ])
  assert.deepEqual(parsePairs(bidPairs(bids), 1000, false), bids.map(b => [b.powerKw, b.price]))
})

test('申报替换以时段计数，同段功率和单价同时变化只记一次', () => {
  const old = Array.from({ length: 96 }, (_, i) => ({ slot: i + 1, powerKw: 0, price: 0.56 }))
  const rows = structuredClone(old)
  assert.equal(bidChanges(old, rows), '')
  rows[8] = { slot: 9, powerKw: -480, price: 0.28 }
  assert.match(bidChanges(old, rows), /替换 1 段.*02:00/)
  rows[95].price = -0.001
  assert.match(bidChanges(old, rows), /替换 2 段.*02:00/)
  assert.deepEqual(old[8], { slot: 9, powerKw: 0, price: 0.56 })
})

test('选择交割日时拒绝格式错误和不存在的日期', () => {
  assert.equal(validDeliveryDay('2028-02-29'), true)
  for (const day of ['2026-02-29', '2026-00-01', '2026-04-31', '2026-8-21', '0999-01-01', '2026-08-21/demo']) {
    assert.equal(validDeliveryDay(day), false)
  }
})

test('空白计量单独引导，单个缺值按时刻和字段定位，0 是有效读数', () => {
  const rows = meters(null)
  assert.match(rowIssue(rows, 1000).message, /缺 96 段.*导入.*模拟.*粘贴/)
  rows[0].actualKw = 0
  assert.deepEqual(rowIssue(rows, 1000), { index: 1, field: 'power', message: '00:15 请填写实测功率。' })
  const filled = meters()
  assert.equal(rowIssue(filled, 1000), undefined)
  filled[95].actualKw = ''
  assert.equal(rowIssue(filled, 1000).message, '23:45 请填写实测功率。')
  filled[95].actualKw = 0.1234567
  assert.equal(rowIssue(filled, 1000).message, '23:45 实测功率最多 6 位小数。')
  filled[95].actualKw = -1000.001
  assert.match(rowIssue(filled, 1000).message, /23:45.*±1000 kW/)
})

test('电池约束与跨时段申报单价分别定位', () => {
  const draft = {
    battery: { initialSoc: 40, minSoc: 10, maxSoc: 90, chargeEfficiency: 95, dischargeEfficiency: 95 },
    bids: Array.from({ length: 96 }, (_, i) => ({ slot: i + 1, powerKw: 0, price: 0.56 }))
  }
  assert.equal(draftIssue(draft, 1000), undefined)
  draft.bids[95].price = 0.56999
  assert.deepEqual(draftIssue(draft, 1000), { index: 95, field: 'price', message: '23:45 申报单价最多 4 位小数。' })
  draft.battery.dischargeEfficiency = 0
  assert.equal(draftIssue(draft, 1000).field, 'dischargeEfficiency')
  draft.battery.dischargeEfficiency = 95
  draft.battery.initialSoc = 100
  assert.equal(draftIssue(draft, 1000).field, 'initialSoc')
})

test('替换提示列出手改时刻并区分保留单价和覆盖单价', () => {
  const old = meters()
  const next = meters()
  assert.equal(replacementPrompt(meters(null), next, source, false), '')
  old[8].actualKw = -314.15
  assert.match(replacementPrompt(old, next, { ...source, powerEdited: true }, false), /02:00.*偏差单价保留.*\n.*撤销/)
  assert.equal(old[8].actualKw, -314.15)
  old[8].actualKw = 0
  old[95].deviationPrice = 0.7
  assert.equal(replacementPrompt(old, next, source, false), '')
  assert.match(replacementPrompt(old, next, source, true), /23:45.*功率和偏差单价/)
  assert.match(replacementPrompt(old, meters(1), source, false), /全天 96 段/)
})

test('粘贴标明缺值、精度、范围及错行位置', () => {
  const lines = Array(96).fill('0\t0.56000')
  assert.equal(parsePairs(lines.join('\n'), 1000, false).length, 96)
  for (const [text, expected] of [['0,', /请填写申报单价/], ['0,0.56000000000000000001', /最多 4 位/], ['-1001,0.5', /±1000 kW/]]) {
    lines[95] = text
    assert.throws(() => parsePairs(lines.join('\n'), 1000, false),
      error => error.index === 95 && error.message.includes('23:45') && expected.test(error.message))
  }
  assert.throws(() => parsePairs('0,1', 1000, true), /当前共 1 行/)
  const readings = meters().map((_, i) => ({ ts: i * 900000, powerKw: 0 }))
  assert.equal(alignReadings(readings, 0, 1000).length, 96)
  readings[95].ts++
  assert.throws(() => alignReadings(readings, 0, 1000), /23:45.*未对齐/)
})

test('回执按原版和内容核对，区分保存、已确认、可重试和冲突', () => {
  const bids = meters().map(({ slot }) => ({ slot, powerKw: -10, price: 0.8 }))
  const local = { baseVersion: 0, battery: {}, bids }
  const target = { meta: { version: 1 }, plan: { points: bids, battery: {} } }
  const day = { latest: target }
  assert.equal(draftResult('save', local, { latest: null }), 'retry')
  assert.equal(draftResult('save', local, day, target), 'matched')
  assert.equal(draftResult('save', local, day, { ...target, meta: { version: 2 } }), 'conflict')
  assert.equal(draftResult('save', { ...local, battery: { initialSoc: 50 } }, day, target), 'conflict')
  local.baseVersion = 1
  assert.equal(draftResult('confirm', local, day, target), 'retry')
  target.meta.confirmedAt = 123
  assert.equal(draftResult('confirm', local, day, target), 'matched')
  assert.equal(draftResult('save', local, day, target), 'conflict')
})

test('计量争用只列差异段，复制后能完整还原本地 96 段', () => {
  const local = meters(-446), posted = meters(-446)
  posted[8].actualKw = -470.4
  posted[8].deviationPrice = 0.7
  posted[95].deviationPrice = 0.5
  assert.deepEqual(meterDifferences(local, posted).map(d => d.time), ['02:00', '23:45'])
  assert.deepEqual(parsePairs(meterPairs(local), 1000, true), local.map(m => [m.actualKw, m.deviationPrice]))
})

test('导出区分历史、草稿、确认、入账，保留 96 段金额和 UTC 时间', () => {
  const points = meters().map(m => ({ slot: m.slot, amount: 1.21 }))
  const plan = { zone: 'Asia/Shanghai', points }
  const meta = { version: 1, createdAt: 1234, confirmedAt: null, settledAt: null }
  const csv = (history = false, settlement = null) => versionCsv(1, '2026-08-23', { meta, plan, settlement }, history)
  assert.match(csv().name, /-draft\.csv$/)
  assert.match(csv(true).name, /-history\.csv$/)
  const draft = csv()
  meta.confirmedAt = 5678
  const locked = csv()
  assert.match(locked.name, /-confirmed\.csv$/)
  assert.match(locked.text, /已确认,Asia\/Shanghai,1970-01-01T00:00:01.234Z,1970-01-01T00:00:05.678Z/)
  assert.doesNotMatch(draft.text, /已确认/)
  meta.settledAt = 91011
  const posted = csv(false, { lines: meters(5).map(m => ({ ...m, adjustment: -1, amount: 0.21 })) })
  assert.match(posted.name, /-settled\.csv$/)
  for (const result of [draft, locked, posted]) {
    const lines = result.text.split('\r\n').slice(1)
    assert.equal(lines.length, 96)
    assert.ok(lines.every(line => line.split(',')[9] === '1.21'))
  }
})
