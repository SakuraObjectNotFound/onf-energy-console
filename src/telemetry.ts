// SPDX-FileCopyrightText: 2026 object not found
// SPDX-License-Identifier: MIT

import type {Device,Sample,Station} from './api'

// 历史点可能补正，只复用最近一次响应。
export function sameReadings(previous:Sample[], next:Sample[]) {
  return previous.length===next.length && previous.every((a,i)=>{
    const b=next[i]
    return a.deviceCode===b.deviceCode && a.ts===b.ts && a.powerKw===b.powerKw &&
      a.soc===b.soc && a.temperatureC===b.temperatureC && a.loadKw===b.loadKw &&
      a.pvKw===b.pvKw && a.gridKw===b.gridKw
  })
}

export function preferredDevice(devices:Device[], readings:Sample[]){
  const latest=new Map(readings.map(r=>[r.deviceCode,r]))
  const ranked=devices.map(d=>({d,s:latest.get(d.code)}))
  const score=(r:typeof ranked[number])=>r.d.kind==='ESS' && r.s?.powerKw!=null ? 3 :
      r.d.kind==='ESS' && r.s ? 2 : r.s ? 1 : 0
  ranked.sort((a,b)=>score(b)-score(a)||(b.s?.ts??0)-(a.s?.ts??0))
  return ranked[0]?.d.code || ''
}

export function plotPoints(rows:Sample[]){
  const points:{reading:Sample|null, index:number}[]=[]
  for(const [index,reading] of rows.entries()){
    if(index>0 && reading.ts-rows[index-1].ts>900000)points.push({reading:null,index:-1})
    points.push({reading,index})
  }
  return points
}

function csvText(value:string) {
  const text=value.replace(/[\u0000-\u001f]/g,' ')
  return '"' + (/^\s*[=+\-@＝＋－＠]/.test(text)?"'":'') + text.replaceAll('"','""') + '"'
}
export function exportReadings(site:Station,rows:Sample[]){
  const columns=['ts','powerKw','soc','temperatureC','loadKw','pvKw','gridKw'] as const
  return ['stationId,stationName,zone,deviceCode,utc,'+columns.join(','),
    ...rows.map(r=>[site.id,csvText(site.name),csvText(site.zone),csvText(r.deviceCode),
      new Date(r.ts).toISOString(),...columns.map(k=>r[k])].join(','))].join('\r\n')
}

export const metrics={
  pvKw:{title:'光伏功率',unit:'kW',color:'#b66b08'},
  gridKw:{title:'电网功率',unit:'kW',color:'#326ccd'},
  loadKw:{title:'负荷功率',unit:'kW',color:'#7565ba'},
  powerKw:{title:'设备功率',unit:'kW',color:'#00796c'},
  soc:{title:'荷电状态 SOC',unit:'%',color:'#00796c'},
  temperatureC:{title:'设备温度',unit:'°C',color:'#ad4e23'}
}
export type Metric=keyof typeof metrics

// 按设备类型排序，保留实际采到的字段，零值也有效。
export function availableMetrics(kind:string,rows:Sample[]){
  const first:Record<string,Metric[]>={BMS:['soc','temperatureC'],PV:['pvKw'],METER:['gridKw'],PCS:['powerKw']}
  const keys=new Set<Metric>([...(first[kind]||[]),...Object.keys(metrics) as Metric[]])
  return [...keys].filter(k=>rows.some(row=>row[k]!=null))
}
export function playbackIndex(rows:Sample[],at:number|undefined,demo:boolean){
  if(at!=null){
    const found=rows.findIndex(s=>s.ts===at)
    if(found!==-1)return found
  }
  if(demo&&rows.length===96&&rows[53].ts===Date.parse('2026-08-21T13:15:00+08:00')&&
    rows[95].ts===Date.parse('2026-08-21T23:45:00+08:00'))return 53
  return Math.max(0,rows.length-1)
}

// 时间窗右端为开区间，定位旧书签时让目标采样成为最后一点。
export function historyEnd(ts:number){
  return Number.isSafeInteger(ts)&&ts>=0&&ts<4102444800000?ts+1:undefined
}

export function restoreMetric(fields:Metric[],requested?:string){
  if(!requested)return {key:fields[0],warning:''}
  const key=fields.find(f=>f===requested)
  return {key:key??fields[0],warning:key?'':'原指标不可用，请重新选择。'}
}

// 表内点选不移动行，只有跳出可见区时才重新定位。
export function pointWindow(count:number,i:number,start?:number){
  if(start!=null&&start>=0&&i>=start&&i<start+11)return start
  return Math.max(0,Math.min(i-5,count-11))
}
export function deviceTag(code:string){
  return code.length>12?code.slice(0,4)+'…'+code.slice(-8):code
}
