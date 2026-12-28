// SPDX-FileCopyrightText: 2026 object not found
// SPDX-License-Identifier: MIT

import test from 'node:test'
import assert from 'node:assert/strict'
import {alarmHint,alarmQuery,inputError,parseReceipt,readingText,recoveryChanged,sampleRow,ledgerPage,prepareUpload,receiptText,rowSelection,searchKey} from '../src/operations.ts'

const devices = [
  {id:2,code:'ESS-74',name:'储能总表',kind:'ESS'},
  {id:3,code:'BMS-74',name:'一号电池簇',kind:'BMS'}
]
const first = {deviceCode:'ESS-74',ts:1798429601002,powerKw:0}
const second = {deviceCode:'BMS-74',ts:1798429600002,soc:65,temperatureC:57}
const prepare = (items,target) => prepareUpload(JSON.stringify(items),devices,target)

test('search matches device names, codes and Chinese and English types',()=>{
  for (const query of ['一号','bms','电池管理','bms-74']) {
    assert.deepEqual(devices.filter(d=>searchKey(d).includes(query)),[devices[1]])
  }
})

test('ledger follows the viewed row if the order changed and clamps removed pages',()=>{
  const rows=devices.map(device=>({device}))
  const state={page:1,search:'',returnTo:3}
  assert.equal(ledgerPage(state,rows,1),1)
  assert.equal(ledgerPage(state,rows.toReversed(),1),0)
  assert.equal(ledgerPage(state,rows.slice(0,1),1),0)
  assert.equal(ledgerPage(state,[],1),0)
  assert.equal(ledgerPage(undefined,rows,1),0)
})

test('raw JSON rejects duplicate decoded keys before preview, including equal values and escaped names',()=>{
  const single=JSON.stringify(first)
  for(const [extra,key] of [
    ['"temperatureC":26,"temperatureC":61','temperatureC'],
    ['"temperatureC":26,"temperature\\u0043":26','temperatureC'],
    ['"\\u0074s":1798429601002','ts'],
    ['"device\\u0043ode":"BMS-74"','deviceCode'],
    ['"soc":null,"soc":20','soc']
  ]) {
    const raw='['+single+','+single.slice(0,-1)+','+extra+'}]'
    assert.throws(()=>prepareUpload(raw,devices),{message:'第 2 条（ESS-74），字段 '+key+' 重复，请仅保留一个值。整批未写入。'})
  }
  assert.throws(()=>prepareUpload('[{"soc":20,"soc":50,"deviceCode":"ESS-74"}]',devices),/第 1 条（ESS-74）.*soc 重复/)
  assert.throws(()=>prepareUpload('[{"soc":{"ts":1,"ts":2},"deviceCode":"ESS-74"}]',devices),/第 1 条（ESS-74）.*ts 重复/)
  assert.throws(()=>prepare([{...first,soc:'"ts":0, "ts":1'}]),/soc 须为/)
  assert.equal(prepareUpload('['+single+','+single+']',devices).rows.length,2)
})

test('single-device writes cannot include a different device even when both are registered',()=>{
  assert.throws(()=>prepare([second,first],devices[1]),/第 2 条（ESS-74）.*只能是 BMS-74.*整批未写入/)
  assert.deepEqual(prepare([second],devices[1]).targets,[{device:devices[1],count:1}])
})

test('preview preserves order and counts exact repeats in the submitted batch',()=>{
  const p=prepare([first,second,first])
  assert.deepEqual(p.rows,[first,second,first])
  assert.deepEqual(p.targets,[{device:devices[0],count:2},{device:devices[1],count:1}])
  assert.deepEqual([p.first,p.last],[second.ts,first.ts])
  assert.throws(()=>prepare([first,{...first,soc:0}]),/第 2 条.*ts=.*第 1 条.*整批未写入/)
})

test('validation identifies the original record, field and allowed range',()=>{
  for(const [change,reason] of [
    [{deviceCode:'NONE'},/第 2 条（NONE）.*未在本站登记/],
    [{soc:105},/第 2 条（BMS-74）.*soc.*0 到 100/],
    [{ts:1798429601},/第 2 条.*ts.*毫秒/],
    [{powerKw:'0'},/第 2 条.*powerKw.*kW/],
    [{temperatureC:-101},/第 2 条.*temperatureC.*-100 到 250/],
    [{gridKw:null,temperatureC:null,soc:null},/第 2 条.*至少填写/],
    [{wind:5},/第 2 条.*wind/]
  ]) assert.throws(()=>prepare([first,{...second,...change}]),reason)
  assert.throws(()=>prepare([first,null]),/第 2 条/)
  assert.throws(()=>prepare([]),/1 到 500/)
  assert.throws(()=>prepare(Array(501).fill(first)),/1 到 500/)
  assert.equal(prepare(Array(500).fill(first)).rows.length,500)
})

test('selection highlights the requested original object despite escaped quotes and commas',()=>{
  const list=[{note:'aa,"x],[{}'},second,{extra:[0,1]}]
  for (const source of [JSON.stringify(list), JSON.stringify(list,null,2)]) {
    for(let i=0;i<list.length;i++) assert.deepEqual(JSON.parse(source.slice(...rowSelection(source,i+1))),list[i])
  }
})

test('human-readable receipt text preserves the original content for unknown formats',()=>{
  assert.equal(receiptText('accepted=23, duplicates=41'),'新增 23 条，重复 41 条')
  assert.equal(receiptText('未记录'),'未记录')
})

test('overlong device codes, names and notes require explicit correction',()=>{
  for(const n of [64,100,300]){
    assert.equal(inputError('A'.repeat(n),'名称',n),'')
    assert.match(inputError('A'.repeat(n+2),'名称',n),/超出 2 个字符/)
    assert.match(inputError('  ','名称',n),/请填写/)
  }
})
test('samples use the selected device kind, show exact quantities and warn on recovery',()=>{
  const ts=first.ts
  assert.deepEqual(sampleRow({...devices[0],kind:'PV'},ts),{deviceCode:'ESS-74',ts,pvKw:18})
  assert.equal(sampleRow({...devices[0],kind:'METER'},ts).gridKw,8)
  assert.equal(readingText({temperatureC:44.999,powerKw:0}),'储能 0 kW · 温度 44.999 °C')
  const active=new Set(['LOW_SOC','HIGH_TEMP'])
  assert.equal(alarmHint({temperatureC:42,soc:15},active),'')
  assert.match(alarmHint({temperatureC:45,soc:14},active),/温度偏高、荷电状态偏低/)
  assert.match(alarmHint(sampleRow(devices[1],ts),active),/高温可能恢复、低电量可能恢复/)
  assert.ok(recoveryChanged({recoveredMs:null},{recoveredMs:ts}))
  assert.ok(!recoveryChanged({recoveredMs:ts},{recoveredMs:ts}))
})
test('manual receipts keep the device list and time range, malformed details remain readable',()=>{
  const batch={batchId:'batch',devices:['X','Y'],deviceCount:2,accepted:3,duplicates:1,fromMs:30,toMs:70,ts:123}
  assert.deepEqual(parseReceipt(JSON.stringify(batch)),batch)
  for(const d of ['accepted=1, duplicates=1','{bad','{}'])assert.equal(parseReceipt(d),undefined)
})

test('the latest device timestamp gates recovery hints',()=>{
  const active=new Set(['HIGH_TEMP'])
  const older={ts:first.ts,temperatureC:31}
  assert.match(alarmHint(older,active,first.ts+1),/历史补报/)
  assert.doesNotMatch(alarmHint(older,active,first.ts+1),/可能恢复/)
  assert.match(alarmHint(older,active,first.ts),/重复或冲突/)
  assert.match(alarmHint(older,active,first.ts-1),/高温可能恢复/)
  assert.match(alarmHint(older,active,undefined,false),/未同步/)
})

test('alarm pages include the selected local end minute and exact device code',()=>{
  const range={page:17,filter:'pending',deviceCode:'A:1',from:'2026-12-28T07:30',to:'2026-12-28T07:31'}
  const query=new URLSearchParams(alarmQuery(range,30))
  assert.equal(query.get('deviceCode'),'A:1')
  assert.equal(query.get('page'),'17')
  assert.equal(query.get('size'),'30')
  assert.equal(query.get('filter'),'pending')
  assert.equal(Number(query.get('toMs'))-Number(query.get('fromMs')),119999)
  assert.throws(()=>alarmQuery({...range,to:'2026-12-27T08:00'},30),/时间范围/)
  assert.equal(alarmQuery({...range,from:'',to:'',deviceCode:''},30),'filter=pending&page=17&size=30')
})
