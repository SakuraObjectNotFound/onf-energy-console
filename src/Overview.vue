<!--
  SPDX-FileCopyrightText: 2026 object not found
  SPDX-License-Identifier: MIT
-->

<script setup lang="ts">
import {computed,defineAsyncComponent,onActivated,onDeactivated,onBeforeUnmount,ref,shallowRef,watch} from 'vue'
import {ChevronRight,ChevronLeft,Download,AlertTriangle,BatteryCharging,Clock3,Sun,Activity,Zap,Thermometer} from 'lucide-vue-next'
import {preferredDevice,exportReadings,plotPoints,sameReadings,availableMetrics,metrics,playbackIndex,historyEnd,restoreMetric,pointWindow,deviceTag,type Metric} from './telemetry'
import {ApiError,ageLabel,activeIncident,readApi,message,num,reading,stamp,ruleName,unitName,type Device,type Sample,type Incident,type Station} from './api'
import EnergyFlow from './EnergyFlow.vue'
const Trend=defineAsyncComponent(()=>import('./Trend.vue'))
const props=defineProps<{station:Station;devices:Device[];incidents:Incident[];activeCount?:number;offline?:boolean;refreshing?:boolean;demo:boolean;selected:string;at?:number;field?:string}>()
const emit=defineEmits<{stale:[];jump:[tab:string,device?:string];pick:[ts?:number];metric:[field:string]}>()
const rows=shallowRef<Sample[]>([]),busy=ref(true),error=ref(''),index=ref(0)
const device=ref('')
const deviceInfo=ref<HTMLDialogElement>()
const selectedDevice=computed(()=>props.devices.find(d=>d.code===device.value))
const sample=computed(()=>rows.value[index.value])
const kind=computed(()=>props.devices.find(d=>d.code===device.value)?.kind||'')
const fields=computed(()=>availableMetrics(kind.value,rows.value))
const choice=ref<Metric>()
const historyView=ref(false),missing=ref(''),metricNotice=ref('')
function selectField(key:Metric){
  choice.value=key
  metricNotice.value=''
  emit('metric',key)
}
const metric=computed(()=>choice.value&&fields.value.includes(choice.value)?choice.value:fields.value[0])
const flowMode=computed(()=>kind.value==='ESS'&&fields.value.includes('powerKw'))
const focused=computed(()=>!flowMode.value&&metric.value?metrics[metric.value]:null)
const readings=computed(()=>rows.value.map(r=>r[metric.value]).filter((v):v is number=>v!=null))
const sensorIcon=computed(()=>({pvKw:Sun,gridKw:Zap,loadKw:Activity,powerKw:Zap,soc:BatteryCharging,temperatureC:Thermometer})[metric.value])
function pick(i:number){
  if(!rows.value[i])return
  index.value=i
  emit('pick',rows.value[i].ts)
}
const current=computed(()=>props.incidents.filter(activeIncident))
// 超宽屏给出所选时点附近的原始读数，保持曲线与表格使用同一组数据。
const first=ref(0)
watch([rows,index],([data,i],[last])=>{
  first.value=pointWindow(data.length,i,data===last?first.value:undefined)
})
const nearby=computed(()=>rows.value.slice(first.value,first.value+11).map((row,i)=>({row,i:first.value+i})))
function turnPage(step:number){
  const start=Math.max(0,Math.min(rows.value.length-1,first.value+step*11))
  first.value=start
  pick(start)
}
const multipleOffsets=computed(()=>new Set(rows.value.map(row=>stamp(row.ts,props.station.zone).split(' ')[2])).size>1)
const subSecond=computed(()=>rows.value.some(row=>row.ts%1000!==0))
function pointTime(ts:number){
  const [date,time,offset]=stamp(ts,props.station.zone).split(' ')
  const clock=subSecond.value&&ts%1000===0?time+'.000':time
  return date.slice(5)+' '+clock+(multipleOffsets.value?' '+offset:'')
}
const columns=computed<Metric[]>(()=>flowMode.value?['powerKw','soc','temperatureC']:
  [metric.value,...fields.value.filter(k=>k!==metric.value)].filter(Boolean).slice(0,3))
const isOnlyStorage=computed(()=>props.devices.filter(d=>d.kind==='ESS').length===1 &&
  props.devices.some(d=>d.kind==='ESS'&&d.code===device.value))
const now=ref(Date.now())
let tick:number|undefined
const active=ref(false)
const chartSlot=ref<HTMLDivElement>()
const near=ref(false)
let observer:IntersectionObserver|undefined
function checkChart(){
  observer?.disconnect()
  const target=chartSlot.value
  if(!target||!rows.value.length||near.value||!active.value||busy.value)return
  // 待布局稳定后再测量图表尺寸。
  const box=target.getBoundingClientRect()
  if(!('IntersectionObserver' in window)||(box.height>0&&box.bottom>=-48&&box.top<=window.innerHeight+48)){
    near.value=true
    return
  }
  observer=new IntersectionObserver(entries=>{
    if(entries.some(e=>e.isIntersecting)){
      near.value=true
      observer?.disconnect()
    }
  },{rootMargin:'48px 0px'})
  observer.observe(target)
}
watch([rows,busy,active],()=>{
  if(!rows.value.length)near.value=false
  checkChart()
},{flush:'post'})
function visibility(){
  window.clearInterval(tick)
  active.value=!document.hidden
  if(active.value){
    now.value=Date.now()
    tick=window.setInterval(()=>{now.value=Date.now()},15000)
  }
}
const gaps=computed(()=>plotPoints(rows.value).length-rows.value.length)
const context=computed(()=>historyView.value||index.value<rows.value.length-1?'历史回放':ageLabel(sample.value.ts,now.value))
const gridState=computed(()=>{
  const q=sample.value?.powerKw
  return q==null?'无功率读数':q<0?'充电中':q>0?'放电中':'待机'
})
let generation=0
let request:AbortController|undefined
const alternative=ref<number>()
const difference=computed(()=>{
  if(alternative.value==null||props.at==null)return ''
  const delta=alternative.value-props.at
  const distance=Math.abs(delta)
  return (delta<0?'早':'晚')+(distance%60000===0?distance/60000+' 分钟':distance/1000+' 秒')
})
async function load(auto=false,latest=false,chosen?:number){
  if(props.offline)return
  alternative.value=undefined
  const id=++generation
  request?.abort()
  request=new AbortController()
  const {signal}=request
  const previousHistory=historyView.value
  busy.value=true;error.value='';missing.value='';metricNotice.value='';historyView.value=false
  try{
    if(!device.value)return
    if(auto&&!props.devices.some(d=>d.code===props.selected)){
      const latest=await readApi<Sample[]>('/api/stations/'+props.station.id+'/telemetry/latest',signal)
      if(id!==generation)return
      device.value=preferredDevice(props.devices,latest)
    }
    const sameDevice=props.selected===device.value
    const target=latest?undefined:chosen??props.at
    const requested=sameDevice?props.field:undefined
    emit('jump','overview',device.value)
    const path='/api/stations/'+props.station.id+'/telemetry?deviceCode='+encodeURIComponent(device.value)+'&limit=96'
    let data=await readApi<Sample[]>(path,signal)
    const recent=data
    if(id!==generation)return
    if(target!=null&&!data.some(row=>row.ts===target)){
      const end=historyEnd(target)
      if(end&&data.length===96&&target<data[0].ts){
        data=await readApi<Sample[]>(path+'&to='+end,signal)
        if(id!==generation)return
      }
      if(!data.some(row=>row.ts===target)){
        if(end){
          const candidates=[...recent,...data]
          alternative.value=candidates.reduce<number|undefined>((closest,s)=>
            closest==null||Math.abs(s.ts-target)<Math.abs(closest-target)?s.ts:closest,undefined)
        }
        missing.value=end?'找不到 '+stamp(target,props.station.zone)+' 的采样。':'回放时间无效，请选择最近数据。'
        rows.value=[]
        return
      }
      historyView.value=true
    }
    if(!sameReadings(rows.value,data))rows.value=data
    index.value=latest?Math.max(0,data.length-1):playbackIndex(data,target,props.demo)
    if(latest||chosen!=null)emit('pick',data[index.value]?.ts)
    const next=restoreMetric(fields.value,requested)
    choice.value=next.key
    metricNotice.value=next.warning
    if(next.warning)emit('metric',flowMode.value?'':next.key||'')
  }catch(e){
    if(id!==generation)return
    if((!(e instanceof ApiError)||e.status>=500)&&sample.value?.deviceCode===device.value&&
       (props.at==null||props.at===sample.value.ts)){
      historyView.value=previousHistory
      emit('stale')
    }else{
      rows.value=[];error.value=message(e)
    }
  }
  finally {if(id===generation)busy.value=false}
}
function download(){
  const csv='\uFEFF'+exportReadings(props.station,rows.value)
  const a=document.createElement('a')
  a.href=URL.createObjectURL(new Blob([csv],{type:'text/csv'}))
  a.download=['station',props.station.id,'device',selectedDevice.value!.id,device.value.replaceAll(':','_'),rows.value[0].ts,rows.value.at(-1)!.ts].join('-')+'.csv'
  a.click()
  setTimeout(()=>URL.revokeObjectURL(a.href),2000)
}
watch(()=>props.devices,()=>{
  if(!active.value)return
  device.value=props.devices.find(d=>d.code===props.selected)?.code||props.devices[0]?.code||''
  void load(true)
})
onActivated(()=>{
  device.value=props.devices.find(d=>d.code===props.selected)?.code||props.devices.find(d=>d.kind==='ESS')?.code||props.devices[0]?.code||''
  document.addEventListener('visibilitychange',visibility)
  visibility()
  void load(true)
})
function pause(){
  ++generation
  request?.abort()
  request=undefined
  active.value=false
  observer?.disconnect()
  window.clearInterval(tick)
  document.removeEventListener('visibilitychange',visibility)
}
onDeactivated(pause)
onBeforeUnmount(pause)
</script>
<template>
<div v-if="busy" class="empty" role="status">读取曲线…</div>
<div class="board" :inert="refreshing" v-show="!busy">
  <section class="panel flowpanel">
    <div class="bar"><h2>{{flowMode?'能量流向':'设备监测'}}</h2>
      <select v-if="device" :disabled="offline" aria-label="切换遥测设备" :title="device" v-model="device" @change="choice=undefined;load()">
        <option v-for="d in devices" :key="d.id" :value="d.code">{{d.code}} · {{d.name}}</option>
      </select>
      <button v-if="selectedDevice" class="link" :class="device.length>8?'device-tag':'device-id'" @click="deviceInfo?.showModal()" aria-label="查看设备全称">
        #{{selectedDevice.id}}<span v-if="device.length>8"> · {{deviceTag(device)}} · 查看全称</span>
      </button>
    </div>
    <dialog ref="deviceInfo" aria-labelledby="device-title">
      <div v-if="selectedDevice" class="entry station-info">
        <h2 id="device-title">设备 #{{selectedDevice.id}}</h2>
        <strong>{{device}}</strong><p>{{selectedDevice.name}}</p>
        <button class="btn" @click="deviceInfo?.close()">关闭</button>
      </div>
    </dialog>
    <div v-if="error" class="empty" role="alert">{{error}} <button class="btn" @click="load(true)">重试</button></div>
    <div v-else-if="missing" class="empty" role="alert">{{missing}}
      <button v-if="alternative!=null" :disabled="offline" class="btn" @click="load(false,false,alternative)">查看 {{stamp(alternative,station.zone)}}（{{difference}}）</button>
      <button class="btn" :disabled="offline" @click="load(false,true)">查看最近采样</button>
    </div>
    <div v-else-if="!sample" class="empty">尚未收到遥测。请先登记设备并录入测点。<button class="btn" @click="emit('jump','devices')">打开设备台账</button></div>
    <template v-else>
      <div v-if="historyView" class="history-note" role="status">
        <span>已找回原时刻，显示截至该点的历史采样。</span><button class="link" @click="load(false,true)">回到最近采样</button>
      </div>
      <div v-if="metricNotice" role="status" class="history-note">{{metricNotice}}</div>
      <EnergyFlow v-if="flowMode" :s="sample"/>
      <div v-else-if="focused" class="sensor">
        <component :is="sensorIcon" :size="44" :stroke-width="1.6" :color="focused.color"/>
        <h3>{{focused.title}}</h3>
        <strong v-if="sample[metric]!=null">{{reading(sample[metric],3)}} <small>{{focused.unit}}</small></strong>
        <span v-else>所选时刻缺少该读数</span>
        <div v-if="fields.length>1" class="actions">
          <button v-for="f in fields" :key="f" class="btn" :aria-pressed="metric===f" @click="selectField(f)">{{metrics[f].title}}</button>
        </div>
        <p class="muted" v-if="metric==='gridKw'">购电为正，向电网送电为负。</p>
        <p class="muted" v-else-if="metric==='pvKw'">当前采样点的光伏发电功率</p>
      </div>
      <div v-else class="empty">此设备尚无有效测点。</div>
      <div class="scrub">
        <div><Clock3 :size="16"/>{{stamp(sample.ts,station.zone)}} <span class="muted">{{index+1}} / {{rows.length}}</span></div>
        <button aria-label="上一时刻" @click="pick(index-1)" :disabled="index===0"><ChevronLeft/></button>
        <input aria-label="选择回放时刻" type="range" min="0" :max="rows.length-1" :value="index" @input="pick(($event.target as HTMLInputElement).valueAsNumber)" :aria-valuetext="stamp(sample.ts,station.zone)"/>
        <button aria-label="下一时刻" @click="pick(index+1)" :disabled="index===rows.length-1"><ChevronRight/></button>
      </div>
    </template>
  </section>
  <section v-if="focused&&sample" class="panel battery">
    <div class="bar"><h2>采样统计</h2><span class="tag past">{{context}}</span></div>
    <div class="stack">
      <div><small class="muted">{{focused.title}} · 平均值</small>
        <strong>{{num(readings.reduce((a,b)=>a+b,0)/readings.length,2)}}<small>{{focused.unit}}</small></strong>
        <span class="muted">{{device}}</span>
      </div>
    </div>
    <dl class="readings">
      <dt>最高值</dt><dd>{{num(Math.max(...readings),3)}} {{focused.unit}}</dd>
      <dt>最低值</dt><dd>{{num(Math.min(...readings),3)}} {{focused.unit}}</dd>
      <dt>有效点数</dt><dd>{{readings.length}} / {{rows.length}}</dd>
      <template v-for="f in fields.filter(k=>k!==metric)" :key="f">
        <dt>{{metrics[f].title}}</dt><dd>{{reading(sample[f],3)}} {{metrics[f].unit}}</dd>
      </template>
    </dl>
    <p class="muted fine">按曲线中的有效读数统计。切换指标可查看对应趋势。</p>
  </section>
  <section v-else-if="flowMode&&sample" class="panel battery">
    <div class="bar"><h2>储能状态</h2><span class="tag" :class="{past:sample&&context!=='最近采样'}"><BatteryCharging :size="16"/>{{sample?context+' · ':''}}{{gridState}}</span></div>
    <div class="stack">
      <div class="rack" aria-hidden="true">
        <div v-for="i in 12" :key="i" :style="{width:Math.min(100,Math.max(0,((sample?.soc??0)*.12-(i-1))*100))+'%'}"></div>
      </div>
      <div><small class="muted">荷电状态 SOC</small><strong>{{reading(sample?.soc)}}<small>%</small></strong>
        <span class="muted">{{sample?.soc==null?'等待测点':!isOnlyStorage?'仅显示设备 SOC':reading(station.capacityKwh*sample.soc/100,3)+' kWh 折算存量'}}</span>
      </div>
    </div>
    <dl class="readings">
      <dt>时点功率</dt><dd>{{reading(sample?.powerKw,3)}} kW</dd>
      <dt>设备温度</dt><dd>{{reading(sample?.temperatureC)}} °C</dd>
      <dt>全站额定功率</dt><dd>{{num(station.powerKw,3)}} kW</dd>
      <dt>全站额定容量</dt><dd>{{num(station.capacityKwh,3)}} kWh</dd>
    </dl>
    <p class="muted fine">放电为正，充电为负。多台储能设备分开查看，不累加 SOC。单台存量按全站容量估算。</p>
  </section>
  <section v-else class="panel empty">暂无可统计的测点</section>
  <section class="panel trends">
    <div class="bar"><h2>{{focused?focused.title+'趋势':'功率曲线'}} <small>{{focused?.unit||'kW'}}</small>
        <small v-if="sample" class="curve-time">{{stamp(sample.ts,station.zone,true)}}{{multipleOffsets?' '+stamp(sample.ts,station.zone).split(' ')[2]:''}}</small></h2>
      <button class="btn" :disabled="!rows.length" @click="download"><Download :size="16"/>导出曲线</button></div>
    <small v-if="rows.length&&device.length>12" class="export-device muted">导出 {{device}} · {{pointTime(rows[0].ts)}} 至 {{pointTime(rows[rows.length-1].ts)}}</small>
    <div ref="chartSlot" class="chart-slot">
      <Trend v-if="near&&rows.length&&fields.length" :key="device+'-'+(focused?metric:'flow')" :metric="focused?metric:undefined" :rows="rows" :zone="station.zone" :offsets="multipleOffsets" :at="index" :active="active&&!busy" @pick="pick"/>
      <div class="empty" v-else-if="!busy&&(!rows.length||!fields.length)">暂无可展示的数据</div>
    </div>
    <p class="fine muted">{{historyView?'历史':'最近'}} {{rows.length}} 个采样点按顺序等距展示，点击可回看。<span v-if="flowMode">电网购电为正。</span>
      <strong v-if="gaps" class="gap-note">有 {{gaps}} 处间隔超过 15 分钟，断开显示。</strong></p>
  </section>
  <section v-if="rows.length&&fields.length" class="panel data-points">
    <div class="bar"><h2>时点对照</h2><span class="muted">{{device}}</span></div>
    <div class="scroll">
      <table aria-label="相邻采样点">
        <thead><tr><th>采样时间</th><th v-for="k in columns" :key="k">{{metrics[k].title}}<br/>{{metrics[k].unit}}</th></tr></thead>
        <tbody>
          <tr v-for="point in nearby" :key="point.row.ts" :class="{selected:point.i===index}">
            <td><button class="link" :aria-current="point.i===index?'time':undefined" :title="stamp(point.row.ts,station.zone)" :aria-label="stamp(point.row.ts,station.zone)" @click="pick(point.i)">{{pointTime(point.row.ts)}}</button></td>
            <td v-for="k in columns" :key="k">{{reading(point.row[k],3)}}</td>
          </tr>
        </tbody>
      </table>
    </div>
    <div class="point-page">
      <button class="link" :disabled="first===0" @click="turnPage(-1)">上一组</button>
      <span>{{first+1}}–{{first+nearby.length}} / {{rows.length}}</span>
      <button class="link" :disabled="first+nearby.length>=rows.length" @click="turnPage(1)">下一组</button>
    </div>
  </section>
  <section class="panel recent-alerts">
    <div class="bar"><h2>最新告警</h2><button class="link" @click="emit('jump','incidents')">查看全部 <ChevronRight :size="16"/></button></div>
    <div v-for="i in incidents.slice(0,3)" :key="i.id" class="notice">
      <AlertTriangle :size="19" :color="!activeIncident(i)?'#63819e':'#b75817'"/>
      <div><b>{{i.deviceCode}}　{{ruleName(i)}}</b>
        <p>{{i.reading}} {{unitName(i)}}　{{i.historical?'历史补报':i.recoveredMs?'已恢复':i.ackMs?'已确认，未恢复':'待确认'}}</p>
        <small class="muted">{{stamp(i.openedMs,station.zone)}}</small></div>
    </div>
    <p v-if="!incidents.length" class="empty">当前没有告警记录</p>
    <p v-else class="fine muted">未恢复 {{activeCount??current.length}} 项。告警独立显示触发时间，回放不会更改记录。</p>
  </section>
</div>
</template>
