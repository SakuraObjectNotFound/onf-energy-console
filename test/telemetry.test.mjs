// SPDX-FileCopyrightText: 2026 object not found
// SPDX-License-Identifier: MIT

import test from 'node:test'
import assert from 'node:assert/strict'
import { stamp,activeIncident,ageLabel,reading } from '../src/api.ts'
import { plotPoints,exportReadings,preferredDevice,sameReadings,availableMetrics,playbackIndex,restoreMetric,historyEnd,pointWindow,deviceTag } from '../src/telemetry.ts'

test('reuse only identical telemetry, including older readings, zero and missing fields',()=>{
  const points=[0,900000].map(ts=>({ts,deviceCode:'A',powerKw:0,soc:24,temperatureC:11,pvKw:1,gridKw:2,loadKw:3}))
  assert.ok(sameReadings(points,structuredClone(points)))
  assert.ok(!sameReadings(points,points.slice(1)))
  for(const field of Object.keys(points[0])){
    const corrected=structuredClone(points)
    corrected[0][field]=field==='deviceCode'?'B':null
    assert.ok(!sameReadings(points,corrected),field)
  }
})

test('ordering and DST labels preserve civil time, offsets and milliseconds',()=>{
  const local=stamp(Date.UTC(2026,7,21,5,15),'Asia/Shanghai')
  assert.equal(local.slice(11,16),'13:15')
  const first=Date.UTC(2026,10,1,5,30,0,7)
  const zone='America/New_York'
  assert.match(stamp(first,zone), /01:30:00\.007 GMT-4$/)
  assert.match(stamp(first+3600000,zone), /01:30:00\.007 GMT-5$/)
  assert.equal(stamp(first,'Invalid/Region'),stamp(first,'UTC'))
})

test('a late threshold breach has no live state or inferred recovery',()=>{
  assert.equal(activeIncident({historical:true,recoveredMs:null}),false)
  assert.equal(activeIncident({historical:false,recoveredMs:null}),true)
  assert.equal(activeIncident({recoveredMs:10}),false)
  assert.match(ageLabel(1,900002),/旧样本/)
  assert.match(ageLabel(40000,1),/超前/)
})

test('choose the most recent ESS with reported power, preserving zero',()=>{
  const sites=['A','B','C','D'].map(code=>({kind:code==='D'?'METER':'ESS',code}))
  const readings=[12,0,null,19].map((powerKw,ts)=>({deviceCode:sites[ts].code,powerKw,ts}))
  assert.equal(preferredDevice(sites,readings),'B')
})

test('a missing interval must have a nonselectable gap but not a synthetic sample',()=>{
  const rows=[0,900000,2700000,2700010].map(ts=>({ts}))
  assert.deepEqual(plotPoints(rows).map(p=>p.index),[0,1,-1,2,3])
  assert.equal(rows.length,4)
})

test('CSV quotes station names, blocks formula cells, distinguishes sites',()=>{
  const csv=exportReadings({name:' =SUM(1,2)"\n',id:33,zone:'UTC'},[{deviceCode:'ESS-01',ts:0,powerKw:-1}])
  assert.equal(csv.split('\n').length,2)
  assert.ok(csv.includes("33,\"' =SUM(1,2)\"\" \",\"UTC\",\"ESS-01\",1970-01-01T00:00:00.000Z,0,-1,"))
})

test('device view only offers collected metrics, including zeros',()=>{
  const data=[{ts:0,soc:0,powerKw:null,temperatureC:23},{ts:1,temperatureC:24}]
  assert.deepEqual(availableMetrics('BMS',data),['soc','temperatureC'])
  assert.deepEqual(availableMetrics('METER',[{gridKw:0}]),['gridKw'])
  assert.deepEqual(availableMetrics('PV',[{pvKw:10,gridKw:0}]),['pvKw','gridKw'])
  assert.deepEqual(availableMetrics('ESS',[]),[])
})

test('playback keeps a chosen timestamp when the window shifts and falls back if expired',()=>{
  const start=Date.parse('2026-08-21T00:00:00+08:00')
  const rows=Array.from({length:96},(_,i)=>({ts:start+i*900000}))
  assert.equal(playbackIndex(rows,undefined,true),53)
  assert.equal(playbackIndex(rows,rows[71].ts,true),71)
  assert.equal(playbackIndex(rows.slice(1),rows[71].ts,false),70)
  assert.equal(playbackIndex(rows.slice(1),rows[0].ts,false),94)
  assert.equal(playbackIndex([],undefined,false),0)
})

test('history window includes the exact sample and rejects an invalid time',()=>{
  assert.equal(historyEnd(0),1)
  assert.equal(historyEnd(1787241600000),1787241600001)
  assert.equal(historyEnd(4102444799999),4102444800000)
  for(const t of [-1,0.5,4102444800000,NaN,Infinity])assert.equal(historyEnd(t),undefined)
})

test('restore the selected metric and flag missing data',()=>{
  const fields=['soc','temperatureC']
  assert.deepEqual(restoreMetric(fields),{key:'soc',warning:''})
  assert.deepEqual(restoreMetric(fields,'temperatureC'),{key:'temperatureC',warning:''})
  const missing=restoreMetric(['soc'],'temperatureC')
  assert.equal(missing.key,'soc')
  assert.match(missing.warning,/不可用/)
  assert.equal(restoreMetric([],'soc').key,undefined)
})

test('a second click on a visible sample keeps the same time',()=>{
  const start=pointWindow(96,53)
  assert.equal(start,48)
  assert.equal(pointWindow(96,56,start),start)
  assert.equal(pointWindow(96,95,start),85)
  assert.equal(pointWindow(2,1),0)
})
test('keep distinct identifiers and readings at thresholds',()=>{
  assert.notEqual(deviceTag('BESS-JIANGPAN-01'),deviceTag('BESS-JIANGPAN-02'))
  assert.equal(deviceTag('ESS-01'),'ESS-01')
  assert.equal(reading(14.9999),'14.9999')
  assert.equal(reading(45.001),'45.001')
  assert.equal(reading(-0.028),'-0.028')
  assert.equal(reading(0),'0')
  assert.equal(reading(null),'—')
})
