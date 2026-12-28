// SPDX-FileCopyrightText: 2026 object not found
// SPDX-License-Identifier: MIT

import type { Device, Sample, Incident } from './api'

export const kinds:Record<string,string> = {
  ESS:'储能系统', BMS:'电池管理', PCS:'储能变流器', PV:'光伏', METER:'电表', EMS:'能量管理'
}

export type AlarmSearch = {
  filter:'all'|'pending'|'active'|'historical'
  deviceCode:string; from:string; to:string; page:number; current?:number
}
export type LedgerState = {
  search:string; page:number; returnTo?:number; createdCode?:string
  prior?:{search:string;page:number;returnTo?:number}
  alarms?:AlarmSearch; batches?:string[]
}

export function alarmQuery(search:AlarmSearch,size:number){
  const query=new URLSearchParams({filter:search.filter,page:String(search.page),size:String(size)})
  if(search.deviceCode)query.set('deviceCode',search.deviceCode)
  const start=search.from?Date.parse(search.from):0
  const end=search.to?Date.parse(search.to)+59999:Infinity
  if(!(start<=end))throw Error('请输入有效的时间范围，结束时间不能早于开始时间。')
  if(search.from)query.set('fromMs',String(start))
  if(search.to)query.set('toMs',String(end))
  return query.toString()
}

export function ledgerPage(saved:LedgerState|undefined, devices:{device:Device}[], size:number) {
  const index = devices.findIndex(({device}) => device.id === saved?.returnTo)
  const last = Math.max(0,Math.ceil(devices.length/size)-1)
  return index >= 0 ? Math.floor(index/size) : Math.min(saved?.page ?? 0,last)
}

export const searchKey = (device:Device) =>
  [device.name, device.code, device.kind, kinds[device.kind]].join(' ').toLowerCase()

export function receiptText(detail:string) {
  const match = /^accepted=(\d+), duplicates=(\d+)$/.exec(detail)
  return match ? '新增 ' + match[1] + ' 条，重复 ' + match[2] + ' 条' : detail
}

export type BatchReceipt={
  accepted:number;duplicates:number;batchId:string;devices:string[];deviceCount:number
  fromMs:number;toMs:number;ts:number
  details?:{deviceCode:string;count:number;fromMs:number;toMs:number}[]|null
}

export function parseReceipt(detail:string):BatchReceipt|undefined{
  if(!detail.startsWith('{'))return
  try{
    const r=JSON.parse(detail)
    if(typeof r?.batchId==='string'&&Array.isArray(r.devices)&&r.devices.every((d:unknown)=>typeof d==='string')
      &&[r.deviceCount,r.fromMs,r.toMs,r.accepted,r.duplicates].every(Number.isSafeInteger))return r
  }catch{/* 旧审计内容按原文显示。 */}
}

export function sampleRow(device:Device,ts:number){
  const values:Record<string,Partial<Sample>>={
    ESS:{powerKw:12,soc:50,temperatureC:26},BMS:{soc:50,temperatureC:26},
    PV:{pvKw:18},METER:{gridKw:8},PCS:{powerKw:12},EMS:{loadKw:24}
  }
  return {deviceCode:device.code,ts,...values[device.kind]}
}

export function inputError(value:string,label:string,limit:number){
  const size=value.length
  if(!value.trim())return '请填写'+label
  return size>limit?label+'超出 '+(size-limit)+' 个字符（'+size+' / '+limit+'），请缩短后再保存。':''
}

export function recoveryChanged(before:Incident,current:Incident){
  return before.recoveredMs!==current.recoveredMs||!!before.historical!==!!current.historical
}

// 仅作提示。历史补报、同刻重复和状态切换由服务端按实际采样顺序判定。
export function alarmHint(row:Partial<Sample>,active:Set<string>,latest?:number,synced=true){
  if(!synced)return '未同步最新采样，暂无法判断告警变化'
  if(row.ts!=null&&latest!=null){
    if(row.ts<latest)return '历史补报，不改变当前告警'
    if(row.ts===latest)return '与最新采样同一时刻，请核对重复或冲突'
  }
  const text:string[]=[]
  const temperature=row.temperatureC,soc=row.soc
  if(temperature!=null){
    if(temperature>=45)text.push('温度偏高')
    if(temperature<42&&active.has('HIGH_TEMP'))text.push('高温可能恢复')
  }
  if(soc!=null){
    if(soc<15)text.push('荷电状态偏低')
    if(soc>=20&&active.has('LOW_SOC'))text.push('低电量可能恢复')
  }
  return text.join('、')
}

const limits:Record<string,[number,number,string]> = {
  powerKw:[-10000000,10000000,'kW'], gridKw:[-10000000,10000000,'kW'],
  loadKw:[0,10000000,'kW'], pvKw:[0,10000000,'kW'],
  soc:[0,100,'%'], temperatureC:[-100,250,'°C']
}
const fields = Object.keys(limits)
const names:Record<string,string>={powerKw:'储能',gridKw:'电网',loadKw:'负荷',pvKw:'光伏',soc:'SOC',temperatureC:'温度'}
export function readingText(row:Partial<Sample>){
  const values=row as Record<string,unknown>
  return fields.filter(k=>values[k]!=null).map(k=>names[k]+' '+values[k]+' '+limits[k][2]).join(' · ')
}
const allowed = new Set(['deviceCode','ts',...fields])

const tokens = /"(?:\\.|[^"\\])*"(?:\s*:)?|[\[\]{},]/g

// JSON.parse 会覆盖同名字段。语法检查通过后扫描原文，按对象比较解码后的键名。
function checkFields(source:string, rows:Partial<Sample>[]) {
  const stack:(Set<string>|null)[] = []
  let row = 0, codeNext = false, firstCode = ''
  for (const [token] of source.matchAll(tokens)) {
    if (codeNext && token.startsWith('"')) firstCode = JSON.parse(token)
    codeNext = false
    if (token === '{') stack.push(new Set())
    else if (token === '[') stack.push(null)
    else if (token === '}' || token === ']') stack.pop()
    else if (token === ',' && stack.length === 1) {
      row++
      firstCode = ''
    } else if (token.endsWith(':')) {
      const keys = stack.at(-1)!
      const key = JSON.parse(token.slice(0,-1))
      if (keys.has(key)) {
        const code = firstCode || rows[row]?.deviceCode
        const safe = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/
        const device = typeof code === 'string' && safe.test(code) ? '（'+code+'）' : ''
        const field = safe.test(key) ? ' '+key : ''
        throw Error('第 '+(row+1)+' 条'+device+'，字段'+field+' 重复，请仅保留一个值。整批未写入。')
      }
      keys.add(key)
      codeNext = key === 'deviceCode' && stack.length === 2
    }
  }
}

export type UploadPreview = {
  rows:Partial<Sample>[]
  targets:{ device:Device; count:number }[]
  first:number
  last:number
}

// 保留 JSON 原文与行序，核对后提交同一批数据。时间窗口和已有记录冲突以服务端为准。
export function prepareUpload(source:string, devices:Device[], target?:Device):UploadPreview {
  let input:unknown
  try { input = JSON.parse(source) }
  catch { throw Error('无法解析 JSON，请检查引号、逗号和方括号。整批未写入。') }
  if (!Array.isArray(input) || !input.length || input.length > 500) {
    throw Error('请提交包含 1 到 500 条记录的 JSON 数组。整批未写入。')
  }
  checkFields(source,input)
  const codes = new Map(devices.map(d => [d.code,d]))
  const counts = new Map<Device,number>()
  const seen = new Map<string,number>()
  let first = Infinity, last = -Infinity
  for (const [i,row] of input.entries()) {
    const code = row?.deviceCode
    const label = typeof code === 'string' && code.length <= 64 && code ? '（'+code+'）' : ''
    function fail(reason:string):never {
      throw Error('第 '+(i+1)+' 条'+label+'，'+reason+'。整批未写入。')
    }
    if (!row || typeof row !== 'object' || Array.isArray(row)) fail('请填写一条设备快照对象')
    if (typeof code !== 'string' || !code) fail('deviceCode 不能为空')
    if (target && code !== target.code) fail('deviceCode 只能是 '+target.code+'。如需写入多台设备，请使用批量录入')
    const device = codes.get(code)
    if (!device) fail('deviceCode 未在本站登记，请核对设备编码和大小写')
    for (const key of Object.keys(row)) {
      if (!allowed.has(key)) fail('不支持字段 '+key)
    }
    if (!Number.isSafeInteger(row.ts) || row.ts < 1e12 || row.ts >= 1e13) {
      fail('ts 须为 13 位 Unix 毫秒时间戳，请勿使用秒或小数')
    }
    let measured = false
    for (const field of fields) {
      const value = row[field]
      if (value == null) continue
      const [min,max,unit] = limits[field]
      if (!Number.isFinite(value) || value < min || value > max) {
        fail(field+' 须为 '+min+' 到 '+max+' 之间的数值（'+unit+'）')
      }
      measured = true
    }
    if (!measured) fail('至少填写一项测量值，例如 soc 或 temperatureC')
    const id = code + '/' + row.ts
    const previous = seen.get(id)
    if (previous != null && fields.some(key => (row[key] ?? null) !== (input[previous][key] ?? null))) {
      fail('ts='+row.ts+' 毫秒，与第 '+(previous+1)+' 条同设备同一时刻的数值不一致')
    }
    if (previous == null) seen.set(id,i)
    counts.set(device,(counts.get(device) ?? 0)+1)
    first = Math.min(first,row.ts)
    last = Math.max(last,row.ts)
  }
  return {rows:input, targets:Array.from(counts,([device,count]) => ({ device,count })), first,last}
}

// 只按数组顶层的逗号分段，避免把对象字段或带引号的内容误当成另一条记录。
export function rowSelection(source:string, row:number):[number,number] | undefined {
  let depth = 0, current = 1, start = 0
  for (const match of source.matchAll(tokens)) {
    const token = match[0]
    if (token.startsWith('"')) continue
    if (token === '[' || token === '{') {
      if (++depth === 1) start = match.index!+1
    } else {
      if (depth === 1) {
        if (current === row) {
          const part = source.slice(start,match.index)
          return [start+part.length-part.trimStart().length,start+part.trimEnd().length]
        }
        start = match.index!+1
        current++
      }
      if (token !== ',') depth--
    }
  }
}
