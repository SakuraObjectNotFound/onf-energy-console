<!-- SPDX-FileCopyrightText: 2026 object not found
     SPDX-License-Identifier: MIT -->
<script setup lang="ts">
import { computed,ref,shallowRef,onMounted,onBeforeUnmount,watch,nextTick } from 'vue'
import {energyRange,questionDay,samplingWindow,requestedMetrics,requiresReason,devicesFor,manualNotes,readingError,shouldMeasure,taskVersion,timePoints,withNotes} from './duty'
import {stages,team} from './analysis'
import type {Task,Assignment} from './analysis'
import OfflinePack from './OfflinePack.vue'
import TasksPanel from './TasksPanel.vue'
import {CalendarClock} from 'lucide-vue-next'
import {estimate,instant,inquiry,scheduleLookup,plans,sensitive,mask,wall,assignments,reconcilePack} from './planner'
import { Sparkles, ArrowUp, ArrowRight, Bell, Smartphone, RefreshCw, X, FileText, Check, ListChecks, ChevronRight, ClipboardCheck, History, Copy, Radio, ChartNoAxesCombined, Clock3, Send, CircleAlert, Search, BatteryCharging, ArrowLeft, RotateCcw, TriangleAlert, Thermometer, ShieldCheck } from 'lucide-vue-next'
import {kinds,metrics,scenes,actionName,slots,preferred,num,hour,step,relevant,incidentName,alertMetric,intent,seriesPath} from './analysis'
import type {Site,Jump,Snapshot,Metric,Journal,Scene,Screen,Action,Tool} from './analysis'

const props=defineProps<{profile?:Assignment;mobile?:boolean;site:Site;sites:Site[];actor:{role:string;actor:string;demo:boolean;tenant?:number};offline:boolean;busy:boolean;sync:string;local:boolean}>()
const emit=defineEmits<{jump:[request:Jump];refresh:[]}>()
const data=shallowRef<Snapshot>(),scene=ref<Scene>('base'),screen=ref<Screen>('brief'),metric=ref<Metric>('powerKw')
const pointer=ref(95),input=ref(''),question=ref(''),error=ref(''),info=ref(''),waiting=ref(false),sending=ref(false)
const dialog=ref<HTMLDialogElement>(),composer=ref<HTMLInputElement>()
let initialDraft='',focusedTask=''
const profile=computed(()=>props.mobile?props.profile||'a':'desk')
const chosenTask=ref(0),scope=ref(''),owner=ref(''),deadline=ref(''),assignee=ref<Assignment|''>('')
const heldForCorrection=ref(false),readOnlyQuery=ref(false),retest=ref(false),reassignTo=ref<Assignment|''>('')
const stationChoices=ref<Site[]>([]),stationResults=ref<Record<number,string>>({})
const timesRequested=ref<number[]>([])
const assignedHint=ref<Assignment|''>(''),notice=ref(''),suggestions=ref<string[]>([]),requestedAlarm=ref(0),dispatchMode=ref(false)
const measured=ref(''),reading=ref<number|null>(null),lead=ref(15)
const dueText=(s:string)=>wall(Date.parse(s),props.site.zone)+' '+props.site.zone
const localStart=wall(Date.now(),props.site.zone)
const shiftId=localStart.slice(0,10)+'-'+Math.floor(Number(localStart.slice(11,13))/8)
const draftKey='onf:note:'+props.site.id+':'+profile.value+':'+props.actor.actor+':'+shiftId
function clarify(msg:string,options:string[]=[],edit=false){
 heldForCorrection.value=true;notice.value=msg;suggestions.value=options;info.value='';showHistory.value=false
 if(edit){input.value=question.value;void nextTick(()=>composer.value?.focus({preventScroll:true}))}
}
function resetAnswer(){pendingIntent.value='';detailFilter.value=0;changedDeadline.value='';dispatchRequest.value='';stationChoices.value=[];stationResults.value={};readOnlyQuery.value=false;timesRequested.value=[];reassignTo.value='';heldForCorrection.value=false;notice.value='';suggestions.value=[];requestedAlarm.value=0;dispatchMode.value=false;assignedHint.value=''}

const pinReview=ref(false),savedReport=ref(''),reportSource=ref(''),reportVersion=ref(''),returnDraft=ref(false)
let draftContext:{day:string;code:string;metric:Metric;point:number}|undefined
const savedAt=ref('')
const pendingRead=ref<{day:string;code:string;field?:Metric;pos?:number}>()
const upcoming=ref<{title:string;next:number}[]>([])
const planner=ref<InstanceType<typeof TasksPanel>>(),unread=ref(0)
defineExpose({editing:()=>!!dialog.value?.open||sending.value||!!planner.value?.editing()})
const action=ref<Action>(),draft=ref(''),confirmed=ref(false),outcome=ref(''),submitError=ref(''),staged=ref<Snapshot>()
const showRows=ref(false),showHistory=ref(false),pendingTool=ref<Tool>(),jumpStation=ref<Site>()
const turns=ref<string[]>([]),page=ref(0),syncedAt=ref('')
const key='onf:preview:'+JSON.stringify([props.site.id,props.actor.tenant,props.actor.actor,profile.value])
let counter=0,controller:AbortController|undefined,poller=0,active=true,obsolete=false
const book=computed(()=>data.value?.book)
const tasks=computed(()=>(book.value?.tasks||[]).filter(t=>!['closed','cancelled'].includes(t.stage)))
const inboxTasks=computed(()=>tasks.value.filter(t=>profile.value==='desk'?t.stage==='checked'||t.stage==='follow':t.assigned===profile.value))
const task=computed(()=>{
 const selected=tasks.value.find(t=>t.id===chosenTask.value&&(!props.mobile||t.assigned===profile.value))
 const follow=inboxTasks.value.filter(t=>t.stage==='follow').sort((a,b)=>Date.parse(a.due)-Date.parse(b.due))[0]
 return selected??follow??inboxTasks.value.find(t=>t.stage===(props.mobile?'open':'checked'))??inboxTasks.value[0]??(!props.mobile?tasks.value[0]:undefined)
})
const sameTask=computed(()=>task.value&&task.value.code===data.value?.code&&task.value.day===data.value?.day&&task.value.metric===metric.value&&task.value.point===pointer.value)
const pendingTask=computed(()=>!!task.value)
const demo=computed(()=>props.local&&props.actor.demo)
const stale=computed(()=>props.offline||!!error.value||!demo.value)
const blocked=computed(()=>stale.value||waiting.value||sending.value||props.busy||!data.value)
const simul=computed(()=>scene.value!=='base')
const canManage=computed(()=>!blocked.value&&!simul.value&&['operator','inspector'].includes(props.actor.role))
const writeable=computed(()=>canManage.value&&!notice.value&&!readOnlyQuery.value)
const onPhone=!!props.mobile
const siteTime=(v:number)=>hour(v,props.site.zone)
const siteDate=(v:number)=>new Intl.DateTimeFormat('sv-SE',{timeZone:props.site.zone}).format(v)
const logTime=(v:number)=>new Date(v).toLocaleString('zh-CN',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false})
const alarms=computed(()=>(data.value?.alerts||[]).filter(a=>!scope.value||a.deviceCode===scope.value))
const alert=computed(()=>requestedAlarm.value?alarms.value.find(a=>a.id===requestedAlarm.value):relevant(alarms.value))
const pendingAlerts=computed(()=>scope.value?alarms.value.filter(a=>!a.ackMs).length:data.value?.pending||0)
const liveAlerts=computed(()=>scope.value?alarms.value.filter(a=>!a.historical&&!a.recoveredMs).length:data.value?.active||0)
const device=computed(()=>data.value?.devices.find(x=>x.code===data.value?.code))
const grid=computed(()=>slots(data.value?.rows||[],data.value?.start||0,scene.value,metric.value))
const moneyGrid=computed(()=>slots(data.value?.storage||[],data.value?.start||0,scene.value,'powerKw'))
const values=computed(()=>grid.value.values)
const current=computed(()=>values.value[pointer.value])
const unit=computed(()=>kinds[metric.value][1])
const name=computed(()=>kinds[metric.value][0])
const latest=computed(()=>data.value?.latest.find(x=>x.deviceCode===data.value?.code))
const chart=computed(()=>{
 const {min,max}=grid.value
 const diff=Math.max((max??0)-(min??0),1)
 const low=(min??0)-diff*.12, high=(max??0)+diff*.12
 const y=(v:number)=>142-(v-low)*126/(high-low)
 return {path:seriesPath(values.value,low,high),y,low,high}
})
const time=(i:number)=>siteTime((data.value?.start||0)+i*step)
const playback=computed(()=>data.value?.day===data.value?.baseDay)
const selectedTime=computed(()=>data.value?data.value.start+pointer.value*step:undefined)
const focusWarning=computed(()=>alert.value&&!alert.value.ackMs)
const sourceCount=computed(()=>data.value?.devices.length||0)
const marketStatus=computed(()=>{
 const s=data.value
 if(!s)return ''
 if(!s.market)return '当天没有申报版本，暂无结算金额。'
 const m=s.market
 if(m.settled&&m.amount!=null&&Number.isFinite(m.estimate)&&/计划|相差|差多少|偏差/.test(question.value)){
  const cents=Math.round(m.amount*100)-Math.round(m.estimate*100)
  return s.day+' · v'+m.version+' 模拟账单，计划 '+num(m.estimate)+' 元，结算 '+num(m.amount)+' 元，'+(cents===0?'与计划持平':(cents>0?'高于':'低于')+'计划 '+(Math.abs(cents)/100).toFixed(2)+' 元')+'。'
 }
 return 'v'+m.version+(m.settled?' 已模拟结算，金额 '+num(m.amount)+' 元。':m.confirmed?' 已确认，尚未结算。':' 仍为草稿，计划金额 '+num(m.estimate)+' 元。')
})
const checkStatus=computed(()=>{
 const g=moneyGrid.value
 if(!data.value?.ess)return '本站尚无储能设备，无法核对计量。'
 if(g.count!==96||g.offgrid||g.duplicates)return '有效功率 '+g.count+'/96 个时点，缺 '+g.gaps.length+' 个，重复 '+g.duplicates+' 个，未对齐 '+g.offgrid+' 个。先核实原始记录，不能直接推算结算结果。'
 return '储能功率 96 个时点齐全。这里只检查采样，最终结果以模拟账单和实际采用的计量来源为准。'
})
const stageLabel=computed(()=>stages[task.value?.stage||'closed'])
const myTasks=computed(()=>onPhone?inboxTasks.value:tasks.value)
const todoQuestion=computed(()=>/几项|几条|任务数量|还剩|待办|没做|没办完|逾期|未完成|未完|待跟进|需跟进|事情要做|要做什么|哪些任务|待处理事项/.test(question.value))
const ownCount=computed(()=>myTasks.value.filter(t=>onPhone?t.stage!=='checked':t.stage==='checked'||expired(t)).length)
const queueText=computed(()=>'待我处理 '+(ownCount.value+(data.value?.pending||0))+' · 等待他人 '+(myTasks.value.length-ownCount.value)+' · 自动计划 '+upcoming.value.length)
const howMany=computed(()=>myTasks.value.length+(data.value?.pending||0)+upcoming.value.length)
const priority=computed(()=>task.value?.stage==='follow'?task.value:undefined)
const questionStatus=computed(()=>screen.value==='brief'||screen.value==='patrol')
function detail(t:Task){
 return '#'+t.id+' · '+t.code+' · '+t.day+' '+String(Math.floor(t.point/4)).padStart(2,'0')+':'+String(t.point%4*15).padStart(2,'0')+' · '+kinds[t.metric][0]+' '+(t.value===null?'缺测':num(t.value)+' '+kinds[t.metric][1])
}
const stateText=computed(()=>{
 const s=data.value
 if(!s)return ''
 if(!s.devices.length)return '本站没有登记设备，请先核对设备台账。'
 if(!s.latest.length)return '本站没有可用采样，无法判断运行情况。'
 return s.active+' 条未恢复，'+s.pending+' 条待确认。'+(s.total>s.alerts.length?'展示最近 '+s.alerts.length+' 条。':'')
})
const alertText=computed(()=>{
 const a=alert.value
 if(!a)return scope.value?scope.value+' · '+(data.value?.total===alarms.value.length||data.value?.total===data.value?.alerts.length?'当前查询中未发现待处理告警。':'最近 '+data.value?.alerts.length+' 条中未发现待处理告警，历史记录请查告警中心。'):stateText.value
 return '告警 #'+a.id+' · '+a.deviceCode+' 在 '+(siteDate(a.openedMs)===data.value?.day?'':siteDate(a.openedMs)+' ')+siteTime(a.openedMs)+' 触发'+incidentName(a)+'告警，记录值 '+num(a.reading)+' '+kinds[alertMetric(a)][1]+'。'+(a.historical?'历史补报。':a.recoveredMs?'已恢复。':'尚未恢复。')+(a.ackMs?'已确认 · '+wall(a.ackMs,props.site.zone)+' · '+mask(a.ackBy||'未登记身份')+'。'+mask(a.note||'未登记处置文字。'):'待人工确认。')
})
const change=computed(()=>{
 const list=values.value
 let rise=0,fall=0,up=-1,down=-1
 for(let i=1;i<list.length;i++){
  const prev=list[i-1],now=list[i]
  if(prev===null||now===null)continue
  if(now-prev>rise){up=i;rise=now-prev}
  if(prev-now>fall){down=i;fall=prev-now}
 }
 return {up,down}
})
function pointFor(q:string){
 if(/最低|低谷/.test(q))return values.value.indexOf(grid.value.min)
 if(/最高|峰值/.test(q))return values.value.indexOf(grid.value.max)
 if(/升高|温升|上升|突增|上涨/.test(q))return change.value.up
 if(/下降|骤降|下滑|降低/.test(q))return change.value.down
 return -1
}
const finding=computed(()=>{
 const g=grid.value,list=values.value,u=' '+unit.value
 if(!g.count)return ''
 const i=pointer.value, v=list[i]
 const selected=time(i)+(v===null?' 缺测，无法判断实际读数。':' 记录为 '+num(v)+u+'。')
 if(g.max===g.min)return selected+(g.count>1?'有效读数没有变化。':'')
 const falling=/下降|骤降|下滑|降低/.test(question.value)
 const at=falling?change.value.down:change.value.up
 const delta=at>0?time(at-1)+' 至 '+time(at)+(falling?' 降幅最大':' 升幅最大')+'，从 '+num(list[at-1])+' 变为 '+num(list[at])+u+'。':''
 const peak=/最低|低谷/.test(question.value)?'最低 '+num(g.min)+u+'，首次出现在 '+time(list.indexOf(g.min))+'。':'最高 '+num(g.max)+u+'，首次出现在 '+time(list.indexOf(g.max))+'。'
 return selected+(/升高|温升|上升|突增|上涨|下降|骤降|下滑|降低/.test(question.value)||metric.value==='temperatureC'&&!/最|峰/.test(question.value)?delta||'相邻样本未显示该变化。':peak)
})
const evidence=computed(()=>{
 const g=grid.value,s=data.value
 if(!s)return ''
 if(!g.count)return s.code+' 当天没有有效'+name.value+'读数，不能据此判断设备状态。'
 const gap=g.gaps.length?time(g.gaps[0])+' 起有 '+g.gaps.length+' 个时点缺少读数，缺测不等于零。':'96 个时点齐全。'
 const caveat=g.late?'07:00 的样本模拟延迟 15 分钟到达，按采样时间归位。':g.duplicates?'检测到 '+g.duplicates+' 个重复时点，曲线仅保留首条。':''
 return finding.value+gap+caveat
})
const whyNow=computed(()=>{
 const s=data.value,t=task.value
 if(!s)return ''
 if(priority.value)return '优先跟进 #'+priority.value.id+'，期限 '+dueText(priority.value.due)+'。'
 if(t?.stage==='checked'&&!onPhone)return '巡站已回传，请先复核 #'+t.id+'。'
 if(t?.stage==='open'&&onPhone)return '请先核查 #'+t.id+' · '+t.code+'。'+(t.reason?'本次需补充 '+t.reason:'')
 if(s.pending)return '先核对 '+s.pending+' 条待确认告警。'
 if(t)return '#'+t.id+' 正等待'+(onPhone?'值班复核':team[t.assigned]+' 回传')+'。'
 return s.active?'已确认的告警仍需跟踪恢复情况。':'当前没有需要手动处理的工作。'
})
const deadlineNow=ref(Date.now())
const expired=(t:Task)=>t.stage==='follow'&&Date.parse(t.due)<=deadlineNow.value
const dueLabel=(t:Task)=>(expired(t)?'已到期 · ':'截止 ')+dueText(t.due)+' · '+team[t.assigned]
const queuePreview=computed(()=>{
 const s=data.value
 if(!s)return ''
 const steps:string[]=[]
 if(s.active||s.pending)steps.push((s.pending?'核对待确认告警':'跟踪未恢复告警')+' · '+(alert.value?.deviceCode||s.pending+' 条'))
 for(const t of [...myTasks.value].sort((a,b)=>Number(expired(b))-Number(expired(a)))){
  steps.push('#'+t.id+' '+t.code+' · '+(t.stage==='checked'?'值班台复核':t.stage==='follow'?dueLabel(t):team[t.assigned]+' 回传'))
 }
 if(upcoming.value[0])steps.push('下次提醒 '+upcoming.value[0].title+' · '+wall(upcoming.value[0].next,props.site.zone))
 return steps.slice(0,3).map((v,i)=>(i+1)+'. '+v).join('。')||whyNow.value
})
const detailFilter=ref(0),pendingIntent=ref<''|'reschedule'|'cancel'>(''),changedDeadline=ref('')
const dispatchRequest=ref('')
const multi=computed(()=>requestedMetrics(question.value))
const lastReading=computed(()=>/最新|刚刚|刚才采集|最近一条/.test(question.value)&&!timesRequested.value.length)
function valuesFor(s:Snapshot){
 const selected=s.start+pointer.value*step
 const from=(rows:Snapshot['rows'])=>rows.find(r=>r.ts===selected)
 const available=multi.value.map(k=>{
  const r=from(s.rows)
  const siteData=!devicesFor(question.value,s.devices).known.length
  const row=r?.[k]!=null?r:siteData?from(s.storage):r
  return {k,code:row?.deviceCode,value:row?.[k],unit:kinds[k][1]}
 })
 const [a,b]=available
 const compare=/差|相比|对比/.test(question.value)&&a?.value!=null&&b?.value!=null&&a.unit===b.unit
 return s.day+' '+time(pointer.value)+' · '+available.map(x=>kinds[x.k][0]+(x.value==null?'缺测':(' '+num(x.value)+' '+x.unit+'（'+x.code+'）'))).join('，')+
  (compare?'。'+kinds[a.k][0]+'与'+kinds[b.k][0]+'相差 '+num(Math.abs(a.value!-b.value!))+' '+a.unit:'')+'。'
}
const paidBreakdown=computed(()=>screen.value==='trade'&&/哪.*时段|贡献|差额来源|差这么多|偏差明细|操作记录|操作审计/.test(question.value))
const timeline=computed(()=>[...(book.value?.entries||[])].filter(e=>e.taskId===detailFilter.value))
const handoverFilter=ref(''),handoverList=computed(()=>(book.value?.entries||[]).filter(e=>e.type==='handover'&&(!onPhone||e.profile===profile.value||e.profile==='desk')&&(!handoverFilter.value||e.profile===handoverFilter.value)&&(!/今天|今日/.test(question.value)||wall(e.at,props.site.zone).slice(0,10)===wall(Date.now(),props.site.zone).slice(0,10))))
const viewingReports=computed(()=>/交班|交接/.test(question.value)&&/记录有哪些|历史|查看|查一下|上次|已保存|有哪些|最近|草稿/.test(question.value)&&!/生成|起草|新建|续写/.test(question.value))
const missingReason=computed(()=>action.value==='close'&&requiresReason(task.value)&&(!draft.value.trim()||/^已阅读巡站回执/.test(draft.value.trim())))
function postedDate(raw:string,t:Task){
 const minutes=raw.match(/(?:延后|推迟|顺延|延期)\s*(\d+|半)\s*(个?小时|分钟)/)
 const localZone=Intl.DateTimeFormat().resolvedOptions().timeZone
 if(minutes){
  const duration=minutes[1]==='半'?30:Number(minutes[1])*(minutes[2].includes('小时')?60:1)
  return wall(Date.parse(t.due)+duration*60000,localZone).replace(' ','T')
 }
 const when=estimate(raw,profile.value,props.site.zone)
 if(when.freq==='once'&&when.time&&when.atDate){
  const stamp=instant(when.atDate,when.time,props.site.zone)
  if(Number.isFinite(stamp))return wall(stamp,localZone).replace(' ','T')
 }
 return ''
}
function prepareChange(t:Task,verb:'reschedule'|'cancel',q:string){
 if(onPhone)return clarify('需由值班台核对'+(verb==='cancel'?'撤回':'延期')+'。可复制说明交给值班员。',['核查单 #'+t.id])
 if(verb==='cancel'?t.stage!=='open':t.stage!=='follow')return clarify('核查单 #'+t.id+' 当前为'+stages[t.stage]+'，无法执行此操作。',['核查单 #'+t.id])
 inspectTask(t);pendingIntent.value=verb;question.value=q
 if(verb==='reschedule')changedDeadline.value=postedDate(q,t)
}
const wantsEnergy=computed(()=>/发电量|光伏.*多少度/.test(question.value))
function powerAnswer(s:Snapshot){
 if(wantsEnergy.value){
  const range=energyRange(question.value,timesRequested.value)
  if(range.issue||range.first==null||range.end==null)return range.issue||'请核对区间。'
  const {first,end}=range,n=end-first
  const subset=values.value.slice(first,end)
  const label=s.day+' '+time(first)+' 至 '+(end===96?'24:00':time(end))
  if(metric.value!=='pvKw'||subset.length!==n||subset.some(v=>v==null)||grid.value.duplicates||grid.value.offgrid)return label+' 采样不足或未对齐，无法可靠估算该区间。'
  const kwh=subset.reduce<number>((sum,v)=>sum+(v??0)*0.25,0)
  return label+' 估算 '+num(kwh)+' kWh。'+n+' 段齐全，按每段起点的功率 × 0.25 小时累加，不计结束时刻。'
 }
 if(multi.value.length>1)return simul.value?'演练中请逐项核对指标。':valuesFor(s)
 if(lastReading.value&&!simul.value){
  const row=latest.value
  if(row&&row[metric.value]!=null)return '最新采样 '+wall(row.ts,s.zone)+' '+s.zone+' · '+num(row[metric.value])+' '+unit.value+'。'+(row.ts%step?'非整刻样本，未计入整刻曲线。':'')+'当日整刻曲线 '+grid.value.count+'/96 点。'
 }
 if(timesRequested.value.length>1)return s.day+' · '+timesRequested.value.map(i=>time(i)+' '+(values.value[i]==null?'缺测':num(values.value[i])+' '+unit.value)).join('，')
 if(/充电|放电|充放/.test(question.value)&&metric.value==='powerKw'){
  if(device.value?.kind!=='ESS'||current.value==null)return '当前设备缺少明确的储能方向或功率依据。'
  return time(pointer.value)+' '+(current.value===0?'待机':current.value>0?'放电':'充电')+' · '+num(current.value)+' kW。本站储能放电为正，充电为负。'
 }
 return s.day+' · '+evidence.value
}
const title=computed(()=>{
 const s=data.value, a=alert.value, currentTask=task.value
 if(!s)return '正在核对站点记录'
 if(stationChoices.value.length)return '逐站核对 · 只读'
 if(detailFilter.value)return '核查单 #'+detailFilter.value+' · 处理经过'
 if(viewingReports.value&&!notice.value)return '交班记录 · '+props.site.name
 if(notice.value)return notice.value.startsWith('核查 #')?'核查记录':'请先核对问题'
 if(pendingIntent.value&&currentTask)return '#'+currentTask.id+' · 待核对'+(pendingIntent.value==='cancel'?'撤回':'延期')
 if(reassignTo.value&&currentTask)return '#'+currentTask.id+' · 待确认改派'
 if(dispatchMode.value&&current.value==null)return '缺少可用依据'
 if(dispatchMode.value)return '准备派发 '+s.code+' · '+(assignedHint.value?team[assignedHint.value]:'请选择接收人')
 if(requestedAlarm.value&&a)return '告警 #'+a.id+' · '+a.deviceCode+' · '+(a.recoveredMs?'已恢复':'未恢复')
 switch(screen.value){
  case 'power':return multi.value.length>1?'同一时刻 · 指标核对':wantsEnergy.value?'光伏发电量 · '+s.code:device.value?device.value.code+' · '+name.value+'变化':'没有可分析的设备'
  case 'records':return '核对每个时点的原始依据'
  case 'alarm':return (scope.value?scope.value+' · ':'')+(pendingAlerts.value?'还有 '+pendingAlerts.value+' 条告警待确认':liveAlerts.value?'仍有 '+liveAlerts.value+' 条告警未恢复':'未查到待处理告警')
  case 'compare':return weekly.value?'上周与本周 · 模拟结算':/收益|结算|账单/.test(question.value)?'两日模拟结算':'同一时刻 · 两日对比'
  case 'stop':return '已停止，没有创建或提交操作'
  case 'trade':return '先核对计量，再看模拟结算'
  case 'handover':return '交班记录已起草'
  case 'help':return '你想核对哪件事？'
  case 'actions':return '为你找到了对应的操作页'
  case 'boundary':return '需要由你核对并决定'
  case 'patrol':return currentTask?'#'+currentTask.id+' · '+currentTask.code+' · '+stageLabel.value:onPhone?'查看本站核查任务':'为巡站人员准备核查单'
 }
 if(todoQuestion.value||/先做哪|最重要的|优先级|手里还有/.test(question.value))return queueText.value
 if(priority.value&&(!onPhone||!currentTask||currentTask.stage!=='open'))return '跟进 #'+priority.value.id+' · '+priority.value.code+' · '+priority.value.owner
 if(s.day!==s.baseDay)return s.day+' · 回放核对'
 if(pendingTask.value&&onPhone&&currentTask?.stage==='open')return '请核查 #'+currentTask.id+' · '+currentTask.code+' 并回传结果'
 if(currentTask?.stage==='checked')return onPhone?'已回传，等待值班复核':'先复核 #'+currentTask.id+' · '+currentTask.code+' 的巡站回执'
 if(a)return (a.ackMs?'继续关注 ':'先核对 ')+a.deviceCode+' 的'+incidentName(a)+'告警'
 if(!s.latest.length)return '先确认本站的数据来源'
 if(moneyGrid.value.count!==96)return '先核对储能功率缺口'
 return '暂无待确认告警，继续核对当班数据'
})
const weekly=computed(()=>/上周|本周|周收益|周结算/.test(question.value))
const comparison=ref<Snapshot>()
const compareText=computed(()=>{
 const s=data.value
 if(!s)return ''
 if(weekly.value){
  const periods=s.compare||[]
  if(periods.length!==2)return '请重新查询两个周期。'
  const complete=periods.every(t=>t.count===7)
  return periods.map(t=>t.start+' 至 '+t.end+' · 结算覆盖 '+t.count+'/7 天'+(t.count?'，已结算 '+num(t.sum)+' 元':'')).join('。')+'。'+(complete?'本周较上周变化 '+num(periods[1].sum-periods[0].sum)+' 元。':'覆盖不足，无法比较完整周收益。')
 }
 if(/同比|上月|上年|去年|跨月|上季/.test(question.value))return '没有取得这两个周期的数据，无法比较。可查回放日与前一天，或上周与本周的模拟结算。'
 const other=comparison.value
 if(/收益|结算|账单/.test(question.value)){
  const price=(a?:Snapshot)=>a?.market?.settled?num(a.market.amount)+' 元':'没有已结算账单'
  return s.day+' '+price(s)+'，'+other?.day+' '+price(other)+'。'+(s.market?.settled&&other?.market?.settled?'差额 '+num((s.market.amount||0)-(other.market.amount||0))+' 元。':'结算覆盖不足，无法比较。')
 }
 const v=other?.rows.find(p=>p.ts===other.start+pointer.value*step)?.[metric.value]
 const format=(n:number|null|undefined)=>n==null?'缺测':num(n)+' '+unit.value
 return s.code+' '+name.value+' '+time(pointer.value)+' · '+s.day+' '+format(current.value)+'，'+(other?.day||'前一天')+' '+format(v)+'。'+(current.value==null||v==null?'缺少同一时刻读数，无法比较。':'变化 '+num(current.value-v)+' '+unit.value+'。')
})
const guidance=computed(()=>{
 if(notice.value)return notice.value
 if(viewingReports.value)return (handoverList.value.length?'已保存 '+handoverList.value.length+' 份。':'当前范围尚未交班。')+(savedReport.value?'当前标签有暂存草稿。':'当前标签没有暂存草稿。')
 if(pendingIntent.value&&task.value)return pendingIntent.value==='cancel'?'核对撤回 #'+task.value.id+'，确认前原任务仍有效。':'原期限 '+dueText(task.value.due)+(changedDeadline.value?'，拟调整到 '+wall(new Date(changedDeadline.value).getTime(),props.site.zone)+' '+props.site.zone:'，请在核对页填写新期限。')
 if(paidBreakdown.value){
  const m=data.value?.market
  const rows=m?.contributions||[]
  return (m?.source==='SIMULATION'?'模拟计量':m?.source||'结算账单')+' · '+(rows.length?'按偏差金额绝对值排序，前三段为 '+rows.map(r=>time(r.index)+' '+(r.amount>0?'+':'')+num(r.amount)+' 元').join('、'):'缺少逐段结算数据，无法排序。')
 }
 if(dispatchMode.value&&current.value==null)return '当前日期或采样点没有可用读数，无法派发。请先核对原始记录。'
 if(dispatchMode.value)return '核对 '+data.value?.day+' '+time(pointer.value)+' · '+name.value+' '+num(current.value)+' '+unit.value+'，确认后才派发。'
 const s=data.value
 if(!s)return ''
 switch(screen.value){
 case 'compare':return compareText.value
 case 'stop':return '如需继续，请明确电站、设备和希望执行的动作。条件指令需人工核对。'
 case 'power':case 'records':return (readOnlyQuery.value?'只读查询，未派单。':'')+powerAnswer(s)
 case 'trade':return /计划|差多少|相差/.test(question.value)&&!simul.value?marketStatus.value:checkStatus.value+' '+(simul.value?'原始回放账单，未重算。':'')+marketStatus.value
 case 'alarm':return (/何时|什么时候|多久/.test(question.value)&&/恢复/.test(question.value)&&!alert.value?.recoveredMs?'现有数据无法预测恢复时间。':'')+alertText.value+(alert.value&&alert.value.deviceCode===s.code&&metric.value===alertMetric(alert.value)&&playback.value?' '+finding.value:'')+(alert.value?' 未提供故障根因或影响范围。请核对相邻采样和现场记录。':'')
 case 'handover':return '已区分回放数据与本机核查记录。请核对正文后保存，未恢复告警仍会保留。'
 case 'patrol':{
  const t=task.value
  if(t&&reassignTo.value)return t.code+' · '+team[t.assigned]+' → '+team[reassignTo.value]+'。核对前仍由原负责人处理。'
  if(t?.stage==='open'&&t.reason)return '本次需补充 · '+t.reason
  if(t?.stage==='follow')return t.owner+' 请在 '+dueText(t.due)+' 前复测。'+t.report?.text
  if(t?.stage==='checked')return team[t.assigned]+' · 现场回执'+(t.report?.result==='follow'?'（需跟进）':'')+' · '+t.report?.text
  if(t?.stage==='closed')return '值班复核 · '+t.closing?.text
  if(t)return team[t.assigned]+' · '+t.text
  return onPhone?'尚无待核查任务。可先查看采样与告警，或在控制台派发核查单。':'将 '+s.code+' 的'+name.value+'和 '+time(pointer.value)+' 的采样情况交给手机端。'
 }
 case 'boundary':return '这里可以解释数据、起草核查单和模拟交易。不会自动确认告警、控制设备、对外报单或处理资金。'
 case 'help':return '可以问“BMS-01 为什么报警”“查昨天的功率”“这会影响结算吗”，或说“交给手机巡站”。本地规则仅处理本站已有数据。'
 case 'actions':return '打开原有页面查看详细功能。不会替你提交或修改记录。'
 }
 if(/先做哪|最重要的|优先级|手里还有|刚接班|当班风险|先做什么/.test(question.value))return queuePreview.value
 if(todoQuestion.value)return whyNow.value+' '+s.pending+' 条告警待确认，'+myTasks.value.length+' 张核查单未结。'
 if(priority.value&&(!onPhone||task.value?.stage!=='open'))return '核查 #'+priority.value.id+' · '+priority.value.report?.text+' 期限 '+dueText(priority.value.due)+(onPhone?'。请补交复测结果。':'。等待现场复测，或核实后代录。')
 if(!playback.value)return evidence.value
 if(task.value?.stage==='checked')return '巡站反馈：'+task.value.report?.text+' '+stateText.value
 if(pendingTask.value&&onPhone)return task.value!.reason?'本次需补充 · '+task.value!.reason:task.value!.text
 return alert.value?alertText.value:stateText.value+' '+(s.latest.length?checkStatus.value:'')
})
const pendingLines=computed(()=>myTasks.value.map(t=>'#'+t.id+' · '+t.code+' · '+stages[t.stage]+' · '+team[t.assigned]+' · '+t.day+' '+String(Math.floor(t.point/4)).padStart(2,'0')+':'+String(t.point%4*15).padStart(2,'0')+' · '+(t.stage==='follow'?dueText(t.due)+' 前复测':t.stage==='checked'?'值班复核':'巡站回传')))
const handover=computed(()=>{
 const s=data.value
 if(!s)return ''
 return ['【'+props.site.name+' #'+s.id+'】'+s.day+' 演示交班',
  '告警快照：'+stateText.value+(alert.value?' '+alertText.value:''),
  '采样：'+(s.code?s.code+' '+name.value+'，'+evidence.value:'无可用设备。'),
  '计量：'+checkStatus.value,'交易：'+marketStatus.value,
  (onPhone?'本人':'全站')+'未结核查 '+pendingLines.value.length+' 单',...pendingLines.value,
  '下一步：'+(priority.value?'跟进 #'+priority.value.id+'，核对解决依据。':s.pending?'查看原始告警并人工核对。':s.active?'仍有未恢复项，继续跟踪。':'交接前再查最新记录。')].join('\n')
})
const askButtons=computed(()=>[onPhone?'我去现场':'这班先看什么','告警依据','功率怎么了','影响结算吗','生成交班记录'])
const sortedWork=computed(()=>[...myTasks.value].sort((a,b)=>Number(b.id===task.value?.id)-Number(a.id===task.value?.id)))
const role=computed(()=>onPhone?'巡站端':props.actor.role==='operator'?'运营员':'只读')
const endpoint=(day='',code='')=>'/shift/'+props.site.id+'?'+new URLSearchParams({day,device:code})
const auth={'X-ONF-Energy':'1','X-ONF-Profile':profile.value}
function restore(){
 try{
  const store=JSON.parse(sessionStorage.getItem(key)||'{}')
  if(store.question&&!sensitive(store.question)&&store.screen!=='actions')question.value=store.question
  timesRequested.value=timePoints(question.value).points
  if(store.scope&&store.screen==='alarm')scope.value=store.scope
  if(Array.isArray(store.turns))turns.value=store.turns.filter((q:string)=>!sensitive(q))
  if(store.screen&&store.screen!=='actions')screen.value=store.screen
  if(store.scene&&Object.prototype.hasOwnProperty.call(scenes,store.scene))scene.value=store.scene
  return store
 }catch{return {}}
}
function remember(){
 const s=data.value
 if(!s||waiting.value||pendingRead.value||notice.value||readOnlyQuery.value||reassignTo.value)return
 try{sessionStorage.setItem(key,JSON.stringify({scope:scope.value,screen:screen.value==='actions'?'brief':screen.value,question:screen.value==='actions'?'':question.value,day:s.day,code:s.code,metric:metric.value,pos:pointer.value,turns:turns.value,scene:scene.value}))}catch{}
}
function chooseMetric(field:Metric){
 metric.value=field;page.value=0;pointer.value=grid.value.gaps[0]??95
 remember()
}
function focusMetric(s:Snapshot):Metric{
 const a=relevant(s.alerts)
 return a&&s.code===a.deviceCode?alertMetric(a):preferred(s.devices.find(d=>d.code===s.code)?.kind)
}
async function load(day='',code='',field?:Metric,pos?:number){
 if(!active||!demo.value||props.offline||sending.value)return
 pendingRead.value={day,code,field,pos}
 const seq=++counter
 controller?.abort()
 const request=controller=new AbortController()
 const timer=window.setTimeout(()=>request.abort(),14000)
 waiting.value=true
 try{
  const res=await fetch(endpoint(day,code)+(screen.value==='compare'&&weekly.value?'&compare=week':''),{headers:auth,cache:'no-store',signal:request.signal})
  if(!res.ok)throw Error()
  const snapshot:Snapshot=await res.json()
  if(seq!==counter||!active||props.offline)return
  if(snapshot.id!==props.site.id)throw Error()
  if(screen.value==='compare'&&!weekly.value){
   const second=await fetch(endpoint(datePlus(snapshot.day,-1),snapshot.code),{headers:auth,cache:'no-store',signal:request.signal})
   if(!second.ok)throw Error()
   const other:Snapshot=await second.json()
   if(seq!==counter||!active||props.offline)return
   if(other.code!==snapshot.code||other.id!==snapshot.id)throw Error()
   comparison.value=other
  }
  pendingRead.value=undefined
  const before=book.value?.rev
  data.value=snapshot
  if(onPhone)for(const p of ['a','b'])reconcilePack(p,snapshot.id,snapshot.book.tasks.filter(t=>t.assigned===p&&!['cancelled','closed'].includes(t.stage)).map(t=>t.id))
  if(before!==undefined&&before!==snapshot.book.rev)info.value='已收到协作更新 · v'+snapshot.book.rev
  error.value=''
  syncedAt.value=new Date().toLocaleTimeString('zh-CN',{hour12:false})
  chooseMetric(field??focusMetric(snapshot))
  if(pos!=null&&pos>=0&&pos<=95)pointer.value=pos
  else if(screen.value==='power'&&pointFor(question.value)>=0)pointer.value=pointFor(question.value)
  if(screen.value==='records')page.value=Math.floor(pointer.value/12)
  const t=task.value
  if(t&&scene.value==='base'&&['brief','patrol'].includes(screen.value)&&!dispatchMode.value&&(t.stage==='follow'||t.stage===(onPhone?'open':'checked')||screen.value==='patrol')){
   const marker=snapshot.book.session+'-'+t.id+'-'+t.stage
   if(focusedTask!==marker||!sameTask.value){
    focusedTask=marker
    if(!sameTask.value)return await load(t.day,t.code,t.metric,t.point)
    chooseMetric(t.metric);movePoint(t.point)
   }
  }
  waiting.value=false;remember()
 }catch{
  if(seq===counter&&active)error.value='未取得请求的资料。请重新核对同一设备和时点，旧读数已收起。'
 }finally{
  clearTimeout(timer);if(seq===counter)waiting.value=false
 }
}
function refresh(){
 const r=pendingRead.value
 return r?load(r.day,r.code,r.field,r.pos):load(data.value?.day,data.value?.code,metric.value,pointer.value)
}
async function poll(){
 deadlineNow.value=Date.now()
 if(!active||!data.value||document.hidden||blocked.value||dialog.value?.open||planner.value?.editing()||scene.value==='unavailable')return
 const s=data.value
 try{
  const res=await fetch('/shift/'+props.site.id+'/revision',{headers:auth,cache:'no-store',signal:AbortSignal.timeout(6000)})
  if(!res.ok)throw Error()
  const row=await res.json()
  if(active&&data.value===s&&!dialog.value?.open&&!blocked.value){
   if(row.session!==s.book.session)void refresh()
   else if(row.rev!==s.book.rev||row.updates!==s.book.updates)await refresh()
  }
 }catch{if(active&&data.value===s)error.value='同步中断，正在显示上次快照。'}
}
function visible(){if(!document.hidden)void poll()}
watch(()=>[props.offline,props.sync,props.busy],()=>{
 if(props.offline){controller?.abort();confirmed.value=false;return}
 if(!props.busy&&(data.value||pendingRead.value)&&!dialog.value?.open)void refresh()
 else if(!props.busy&&!data.value)void load()
})
onMounted(()=>{
 const old=restore()
 restoreNote()
 const resumed='onf:resume:'+profile.value+':'+props.site.id
 let carry=''
 try{carry=sessionStorage.getItem(resumed)||'';sessionStorage.removeItem(resumed)}catch{}
 const targetKey='onf:notice:'+profile.value+':'+props.site.id
 const jump=sessionStorage.getItem(targetKey)
 sessionStorage.removeItem(targetKey)
 if(jump){
  chosenTask.value=Number(jump)||0;screen.value='brief';scene.value='base';question.value='';scope.value=''
  void load().then(()=>{if(jump==='inbox'||jump==='plans')void planner.value?.open(jump==='inbox'?'收件箱':'任务列表')
    else if(jump==='reports')send('查看交班历史')
    else if(/^record-\d+$/.test(jump))send('查看核查单 #'+jump.slice(7)+' 的处理经过')})
 }else if(carry){scene.value='base';screen.value='brief';void load().then(()=>send(carry))}
 else void load(old.day,old.code,old.metric,old.pos)
 poller=window.setInterval(poll,4500)
 document.addEventListener('visibilitychange',visible)
})
onBeforeUnmount(()=>{
 active=false;counter++;controller?.abort();clearInterval(poller);document.removeEventListener('visibilitychange',visible)
})

function route(tool:Tool,station?:number){
 const s=data.value,a=alert.value
 if(props.busy||sending.value)return
 if(tool==='switch'){
  const q=question.value
  if(station&&/功率|温度|告警|报警|荷电|结算|收益|采样|原始记录/.test(q)&&!/派|写入|确认|创建|提醒|提交|删除|执行|回执/.test(q)){
   try{sessionStorage.setItem('onf:resume:'+profile.value+':'+station,q)}catch{}
  }
  question.value='';scope.value='';screen.value='brief'
 }
 remember()
 emit('jump',{tool,site:station,code:tool==='ack'?a?.deviceCode:s?.code,alert:a?.id,day:s?.day,at:selectedTime.value,metric:metric.value})
}
function sceneChange(){
 resetAnswer()
 const s=data.value
 info.value='';scope.value='';question.value='';showRows.value=false;showHistory.value=false;chosenTask.value=0
 if(!s)return
 if(scene.value==='base'){screen.value='brief';void load();return}
 if(scene.value!=='unavailable'){screen.value='power';void load(s.baseDay,s.ess,'powerKw',scene.value==='lost'?48:28)}
 remember()
}
function movePoint(i:number){
 pointer.value=Math.max(0,Math.min(95,i));page.value=Math.floor(pointer.value/12);remember()
}
function clickPlot(e:MouseEvent){
 const area=(e.currentTarget as HTMLElement).getBoundingClientRect()
 movePoint(Math.round((e.clientX-area.left)/area.width*95))
}
function datePlus(day:string,n:number){
 const ms=Date.parse(day)
 return Number.isFinite(ms)?new Date(ms+86400000*n).toISOString().slice(0,10):day
}
const tools:Record<Tool,string>={overview:'电站总览',incidents:'告警中心',devices:'设备台账',market:'交易工作台',activity:'操作审计',switch:'切换电站',create:'新建电站',ack:'核对告警'}
function clearTurns(){
 resetAnswer()
 turns.value=[];input.value='';question.value='';showHistory.value=false;screen.value='brief';info.value=''
 remember()
}
function send(raw:string){
 const s=data.value,q=raw.trim().normalize('NFKC')
 if(!q){composer.value?.focus();return}
 if(!s||blocked.value||scene.value==='unavailable')return
 if(sensitive(q)){
  input.value='';question.value='';turns.value=turns.value.filter(t=>!sensitive(t));showHistory.value=false
  clarify('联系方式只填在定时任务的接收账号栏。此条未加入追问记录。')
  return
 }
 const veto=/(?:不要|不用|请勿|先别|别|不)(?:派单|派发|确认(?:告警)?|提交|写入|转派|发送)/g
 const cleaned=q.replace(veto,'')
 const safeRead=cleaned!==q&&/看|查|知道|时间|时刻|告警|数据|多少|读数/.test(cleaned)
 const command=intent(safeRead?cleaned:q),last=screen.value
 if(safeRead&&/交给|派给|改派|派发|派单|提醒|发给/.test(cleaned))command.screen='stop'
 if(heldForCorrection.value&&!/近\s*(7|七)\s*天/.test(q)&&(/交给|派给|派发|派单|核查单发|这台|该设备|刚才|那台|回执|另派/.test(q))&&!/核查单\s*#?\d+/.test(q)){
  input.value='';question.value=q
  return clarify('上一问没有取得可用依据。请先重新选择设备和时点，再派发或追问。',s.devices.map(d=>d.code))
 }
 resetAnswer()
 readOnlyQuery.value=safeRead
 const namedSites=props.sites.filter(x=>q.includes(x.name)||x.name.length>2&&q.includes(x.name.slice(0,2)))
 const stationIds=[...new Set([...q.matchAll(/(?:电站|站点)\s*#?\s*(\d+)|#?\s*(\d+)\s*号?站(?!点)/g)].map(m=>Number(m[1]||m[2])))]
 if(namedSites.length>1||stationIds.length>1||/两[座个]?站|多站|各站|跨站|全部电站|所有站/.test(q)){
  question.value=q;input.value=''
  stationChoices.value=namedSites.length>1?namedSites:props.sites.filter(x=>!stationIds.length||stationIds.includes(x.id))
  if(stationIds.some(id=>!props.sites.some(v=>v.id===id))){stationChoices.value=[];return clarify('有站点无法查看，请核对站号。')}
  readOnlyQuery.value=true
  const alarms=/告警|报警/.test(q)
  clarify((alarms?'按各站当前告警台账核对总数、未恢复和待确认。':'选择站点核对同一指标和时刻。')+'保持在'+props.site.name+'，退出核对后再派单。')
  if(alarms&&stationChoices.value.length<=2)for(const site of stationChoices.value)void singleStation(site)
  return
 }
 const stationId=q.match(/(?:电站|站点)\s*#?\s*(\d+)|#?\s*(\d+)\s*号?站(?!点)/)
 const sid=Number(stationId?.[1]||stationId?.[2])
 const station=props.sites.find(x=>x.id!==s.id&&(sid?sid===x.id:q.includes(x.name)||q.includes(x.name.slice(0,2))&&x.name.length>2))
 const taskChange=/延后|延期|推迟|顺延|调整跟进|(?:调整|改|修改).*?(?:期限|截止)|撤回/.test(q)&&/单|核查|工单|跟进|期限|截止/.test(q)
 if(taskChange&&!station&&(!sid||sid===s.id)&&command.screen!=='boundary'&&command.screen!=='stop'&&!safeRead){
  const id=q.match(/#\s*(\d+)|单\s*(\d+)/)
  const t=id?myTasks.value.find(t=>t.id===Number(id[1]||id[2])):task.value
  input.value='';question.value=q
  if(!t)return clarify('请先选择仍在处理的核查单。')
  if(!id&&!chosenTask.value&&myTasks.value.length>1)return clarify('请选择要调整的核查单。',myTasks.value.map(v=>'核查单 #'+v.id))
  return prepareChange(t,/撤回/.test(q)?'cancel':'reschedule',q)
 }
 if(command.screen==='boundary'||command.screen==='stop'){
  screen.value=command.screen;question.value=q;input.value='';info.value='';showHistory.value=false;remember();return
 }
 if((/周[一二三四五六日].*(总结|汇总)/.test(q)||plans(q)||inquiry(q)||scheduleLookup(q))||/任务/.test(q)&&/修改|调整|改为|改成|停用|暂停|编辑/.test(q)){
  input.value='';info.value='';showHistory.value=false
  if(station||/全部电站|所有站|两站|多站/.test(q)||[...q.matchAll(/#(\d+)/g)].some(m=>+m[1]!==s.id)){
   info.value='定时任务按站点管理。请先切到目标电站再创建。'
   return
  }
 void planner.value?.open(q)
  return
 }
 info.value='';question.value=q;input.value='';pendingTool.value=undefined;jumpStation.value=undefined
 turns.value=[q,...turns.value.filter(t=>t!==q)].slice(0,7)
 showRows.value=false;showHistory.value=false
 scope.value=''
 if(sid&&!props.sites.some(x=>x.id===sid))return clarify('没有找到 '+sid+' 号站，请核对站点。')
 if(/对比|比较|相比|功率差|环比|和今天比|与今天比/.test(q)&&/两个站|两站|跨站|多站|各站|两座|电站之间|两台|多个设备/.test(q))return clarify('比较对象超出本站范围。请分别选择电站和设备，当前支持同一设备同一时点的两日比较。')
 if(station){jumpStation.value=station;pendingTool.value='switch';screen.value='actions';remember();return}
 const {known,unknown}=devicesFor(q,s.devices)
 if(unknown)return clarify('本站没有 '+unknown+'。请选择已有设备后重新查询。',s.devices.map(d=>d.code))
 if(known.length>1)return clarify('一次可核对一台设备。请选定设备和指标后查询，当前不能直接计算两台设备的差值。',known.map(d=>d.code))
 if(/近\s*(?:7|七)\s*天|最近一周/.test(q)&&/功率|曲线|采样|温度/.test(q)){
  const id=known[0]?.code||s.code
  return clarify('请求范围 '+datePlus(s.baseDay,-6)+' 至 '+s.baseDay+'，当前一次显示一天。请选择一天核对，未读取的日期不会当成零。',Array.from({length:7},(_,i)=>id+' '+datePlus(s.baseDay,-i)+' '+(command.metric?kinds[command.metric][0]:name.value)))
 }
 if(/撑几|支撑|续航|还能用多久/.test(q))return clarify('估算时长还需要可用电量、最低荷电限制、效率和持续负荷。当前不能仅凭瞬时功率推算。',['储能荷电状态','负荷功率'])
 if(/设备总数|多少设备|几台设备/.test(q))return clarify('本站已登记 '+s.devices.length+' 台设备。',s.devices.slice(0,6).map(d=>d.code+' 的读数'))
 if(viewingReports.value){handoverFilter.value=/本人|我的/.test(q)?profile.value:'';screen.value='records';readOnlyQuery.value=true;return}
 if(/明天|后天|明早|明晚|下周|下月|预测|未来/.test(q))return clarify('没有未来预测数据。当前回放截至 '+s.baseDay+'，可查询回放日的同一时刻。',['回放日 '+(known[0]?.code||s.ess)+' '+(q.match(/\d{1,2}:\d\d/)?.[0]||'')+' '+(command.metric?kinds[command.metric][0]:'功率')])
 const item=q.match(/(?:核查单?|工单|任务|告警|报警)\s*(?:编号)?\s*#?\s*(\d+)|#(\d+)/)
 if(item&&!sid){
  const id=Number(item[1]||item[2])
  if(/核查|工单|任务|回执/.test(q)){
   const t=s.book.tasks.find(row=>row.id===id&&(!onPhone||row.assigned===profile.value))
   if(!t)return clarify('当前身份在本站没有可查看的核查单 #'+id+'。请检查单号。')
   if(/经过|过程|历史|全过程|时间线/.test(q)){
    detailFilter.value=id
    return clarify('核查 #'+id+' · '+stages[t.stage]+'。下方按发生顺序列出每次处理。')
   }
   if(/谁.*(回|填|报)|回传人|回复人/.test(q)){
    const e=t.report
    return clarify('核查 #'+t.id+' · '+(e?.profile?team[e.profile]+' 于 '+wall(e.at,props.site.zone)+' 回传。':'尚未回传。')+(t.closing?.profile?'复核记录 '+team[t.closing.profile]+'。':'')+'当前状态 '+stages[t.stage]+' · '+team[t.assigned]+'。',['核查单 #'+t.id])
   }
   if(/改派|转派|转交/.test(q)){
    const targets=assignments(q)
    if(onPhone||t.stage!=='open')return clarify('仅值班控制台可改派等待巡站的核查单。')
    if(targets.length!==1||targets[0]===t.assigned||/巡站\s*[C-Z]/i.test(q))return clarify('当前由'+team[t.assigned]+'负责，请指定另一位有效巡站员。')
    inspectTask(t);question.value=q;reassignTo.value=targets[0];return
   }
   if(['cancelled','closed'].includes(t.stage)){
    screen.value='help';heldForCorrection.value=true
    notice.value='核查 #'+t.id+' · '+t.code+' · '+stages[t.stage]+'。'+team[t.assigned]+' · '+(t.report?.text||t.text)+' '+(t.closing?.text||'')
    return
   }
   inspectTask(t);question.value=q;return
  }
  if(!/告警|报警/.test(q))return clarify('请指定编号对应的对象。',['核查单 #'+id,'告警 #'+id,'#'+id+' 站的功率'])
  if(!s.alerts.some(a=>a.id===id))return clarify('本站最近记录中没有告警 #'+id+'，可去告警中心按编号查询。')
  requestedAlarm.value=id
 }
 if(/谁在跟进|谁负责|何时复测|什么时候复测|跟进人|跟进期限|复测时间/.test(q)){
  const t=priority.value||myTasks.value.find(t=>t.stage==='follow')||task.value
  if(!t)return clarify('当前没有可跟进的核查单。')
  inspectTask(t);question.value=q;return
 }
 let next=command.screen==='same'?last:command.screen
 if(/哪.*时段.*贡献|贡献最大|偏差明细|交易.*操作记录|账单.*审计/.test(q)||last==='trade'&&/原因|差这么多|为什么|贡献/.test(q))next='trade'
 if(/发电量|光伏.*多少度/.test(q)){next='power';command.metric='pvKw';readOnlyQuery.value=true}
 if(requestedMetrics(q).length>1&&next!=='alarm'&&next!=='patrol'){next='power';readOnlyQuery.value=true}
 if(/最新|刚刚/.test(q)&&next==='power')readOnlyQuery.value=true
 if(/接班.*先|先做哪|最重要的|手里还有|我只有.*分钟/.test(q))next='brief'
 if(next==='compare'&&(/告警|报警|上月|本月|去年|同比|上季/.test(q)||weekly.value&&(!/收益|账单|结算|交易/.test(q)||/温度|功率|荷电/.test(q))))return clarify('当前支持同一设备、同一指标的两日时点比较，以及两周模拟结算比较。该请求缺少对应的比较资料。',['上周收益与本周相比','回放日 12:00 功率与昨天相比'])
 if(next==='compare'&&!weekly.value&&/结算|收益|账单/.test(q)&&!/昨天|昨日|前一日/.test(q))return clarify('请指定结算周期，例如昨天与回放日，或上周与本周。')
 if(!safeRead&&/交给|派给|派单|派发|另派/.test(q)&&!onPhone&&next==='patrol'){
  if(/巡站\s*[C-Z]/i.test(q))return clarify('没有找到接收人。请选择巡站 A 或 B。')
  const matches=assignments(q)
  if(matches.length>1)return clarify('每张核查单只能指定一人，请选择 A 或 B。',['交给巡站 A 核查','交给巡站 B 核查'])
  assignedHint.value=matches[0]||''
  dispatchRequest.value=q
  dispatchMode.value=true
 }

 if(/这班先看什么|我有哪些事情要做|今天先做什么|当班概览|^首页$|^新对话$/.test(q)){next='brief';chosenTask.value=0}
 if(next==='actions'&&!command.tool)next='brief'
 const requested=known[0]||(/这台|该设备|这一台|它的/.test(q)?device.value:undefined)
 const chosen=command.metric==='powerKw'&&requested&&['PV','METER'].includes(requested.kind)?preferred(requested.kind):command.metric
 let code=requested?.code||s.code,day=s.day,field=chosen||metric.value,pos:number|undefined
 const explicit=questionDay(q,s.baseDay)
 if(!explicit&&/\d月\d|\d{4}年|[一二三四五六七八九十]+月.+[日号]/.test(q))return clarify('请核对完整日期，例如 2026-08-21。',[],true)
 const yesterday=next!=='compare'&&/前天|昨天|前一日|昨日|上一天/.test(q)
 if(explicit){
  const ms=Date.parse(explicit)
  if(!Number.isFinite(ms)||new Date(ms).toISOString().slice(0,10)!==explicit)return clarify('日期无效，请用 YYYY-MM-DD 重新输入。',[],true)
  if(explicit>s.baseDay)return clarify('该日期超出回放范围，暂无预测数据。',['回放日的功率'])
  day=explicit
 }else if(yesterday)day=datePlus(s.baseDay,/前天/.test(q)?-2:-1)
 else if(/今天|当天|当日|回放日|最新|刚刚/.test(q))day=s.baseDay
 if(next==='brief'&&!yesterday&&!explicit&&!requested){code='';day=s.baseDay}
 if(next==='alarm'||/告警|温度|高温/.test(q)&&next==='records'){
   scope.value=requested?.code||(/这台|这一台|该设备|它的|只看/.test(q)?s.code:'')
   const a=alert.value
   if(a){code=a.deviceCode;field=alertMetric(a)}
   else if(scope.value){code=scope.value;field=preferred(s.devices.find(v=>v.code===code)?.kind)}
   if(!explicit&&!yesterday)day=s.baseDay
 }
 if(next==='trade'){code=s.ess;field='powerKw'}
 if(next==='patrol'&&task.value&&pendingTask.value&&!dispatchMode.value){
  code=task.value.code;day=task.value.day;field=task.value.metric;pos=task.value.point
 }
 if(next==='actions')pendingTool.value=command.tool
 if(chosen&&!requested&&!/这台|这一台/.test(q)&&next!=='alarm'&&!(next==='patrol'&&pendingTask.value)){
    const kind={temperatureC:'BMS',powerKw:'ESS',pvKw:'PV',soc:'ESS',loadKw:'ESS',gridKw:'METER'}[chosen]
    code=s.devices.find(x=>x.kind===kind)?.code||code
 }
 if(next==='compare'&&!explicit)day=s.baseDay
 if(next==='compare'&&(weekly.value||/结算|收益|账单/.test(q))){day=s.baseDay;code=s.ess;field='powerKw'}
 if(requested&&!chosen&&!['alarm','trade','patrol'].includes(next))field=preferred(requested.kind)
 if(requested&&['same','help'].includes(command.screen)||(day!==s.baseDay||explicit||yesterday||day!==s.day)&&['brief','alarm','help','boundary'].includes(next))next='power'
 if(next==='brief'&&requested)next='power'
 const parsed=timePoints(q)
 if(parsed.issue){
  const nearby=parsed.near
  const options=nearby==null?[]:[nearby,nearby+1].filter(i=>i<96).map(i=>code+' '+day+' '+time(i)+' '+kinds[field][0])
  return clarify(parsed.issue,options,true)
 }
 timesRequested.value=parsed.points
 const at=parsed.points.length>0
 if(at)pos=parsed.points[0]
 if(parsed.points.length>1&&dispatchMode.value)return clarify('一张工单只能核对一个时刻，请先选择。',parsed.points.map(i=>code+' '+time(i)+' 的功率'))
 screen.value=next
 if(next==='alarm'&&alert.value){day=siteDate(alert.value.openedMs);pos=Math.floor((alert.value.openedMs-s.start)/step)%96;if(pos<0)pos+=96}
 if(samplingWindow(q)&&!at)pos=pointer.value
 if(day!==s.day||code!==s.code||next==='compare'||next==='brief'&&!!task.value)void load(day,code,code===s.code||chosen||requested||['alarm','trade','records','patrol','compare'].includes(next)?field:undefined,pos??(code===s.code&&day!==s.day||next==='compare'?pointer.value:undefined))
 else {
   if(field!==metric.value)chooseMetric(field)
   const point=pointFor(q)
   movePoint(pos??(next==='power'&&point>=0?point:pointer.value))
 }
 remember()
}
async function singleStation(station:Site){
 const s=data.value,results=stationResults.value,q=question.value
 if(!s||props.offline||!demo.value||simul.value){results[station.id]='请联网并切回原始回放。';return}
 const alarms=/告警|报警/.test(q),at=timePoints(q)
 const metricName=intent(q).metric||'powerKw'
 if(!alarms&&(at.issue||at.points.length>1||/发电量|结算|电费|收益/.test(q))){
  results[station.id]='目前可逐站核对当前告警或单点读数。请指定同一时刻和指标。';return
 }
 const day=questionDay(q,s.baseDay)||(/昨天|昨日/.test(q)?datePlus(s.baseDay,-1):s.day)
 const pos=at.points[0]??pointer.value
 results[station.id]='正在读取…'
 try{
  const res=await fetch('/shift/'+station.id+(alarms?'':'?day='+encodeURIComponent(day)),{headers:auth,cache:'no-store',signal:AbortSignal.timeout(10000)})
  if(!res.ok)throw Error()
  const row:Snapshot=await res.json()
  if(row.id!==station.id||props.offline)throw Error()
  if(alarms){
   results[station.id]='共 '+row.total+' 条 · 未恢复 '+row.active+' 条 · 待确认 '+row.pending+' 条'
   return
  }
  const list=row.ess?row.storage:row.rows
  const value=list.find(v=>v.ts===row.start+pos*step)?.[metricName]
  results[station.id]=row.day+' '+wall(row.start+pos*step,station.zone).slice(11)+' '+station.zone+' · '+(row.ess||row.code||'无设备')+' · '+kinds[metricName][0]+' '+(value==null?'缺测':num(value)+' '+kinds[metricName][1])
 }catch{results[station.id]='未取得本站记录，点站名重试。'}
}
function inspectTask(t:Task){
 if(blocked.value)return
 resetAnswer()
 chosenTask.value=t.id;question.value='';scope.value='';screen.value='patrol'
 if(sameTask.value){remember();return}
 void load(t.day,t.code,t.metric,t.point)
}
const moneyPoint=ref<HTMLElement>(),evidenceBox=ref<HTMLElement>()
function selectMoney(){
 showRows.value=true;page.value=Math.floor(pointer.value/12)
 void nextTick(()=>evidenceBox.value?.querySelector('.sh-table')?.scrollIntoView({block:'start'}))
}
function selectDevice(code:string){
 resetAnswer()
 scope.value='';screen.value='power';question.value=''
 void load(data.value?.day,code,undefined,pointer.value)
}
function showEvidence(q:string){
 if(data.value)draftContext={day:data.value.day,code:data.value.code,metric:metric.value,point:pointer.value}
 returnDraft.value=true;send(q)
 void nextTick(()=>window.scrollTo({top:0}))
}
function returnHandover(){
 returnDraft.value=false;scope.value=''
 screen.value='handover';question.value='生成交班记录'
 const r=draftContext
 if(r)void load(r.day,r.code,r.metric,r.point)
 else void refresh()
}
function stepTime(value:string){
 const [hours,minutes]=value.split(':').map(Number)
 if(Number.isInteger(hours)&&Number.isInteger(minutes)){
  movePoint(hours*4+Math.floor(minutes/15))
  info.value=minutes%15?'已定位所在的 15 分钟区间。':''
 }
}
const atTime=computed(()=>String(Math.floor(pointer.value/4)).padStart(2,'0')+':'+String(pointer.value%4*15).padStart(2,'0'))
const basis=computed(()=>task.value?detail(task.value):'')
function restoreNote(){
 try{
  for(const k of Object.keys(sessionStorage).filter(k=>k.startsWith('onf:note:'))){
   const item=JSON.parse(sessionStorage.getItem(k)||'null')
   if(!item?.expires||item.expires<Date.now())sessionStorage.removeItem(k)
  }
  const r=JSON.parse(sessionStorage.getItem(draftKey)||'null')
  if(!r)return
  if(r.expires<Date.now()){sessionStorage.removeItem(draftKey);return}
  savedReport.value=mask(r.text);savedAt.value=r.time;reportSource.value=r.source;reportVersion.value=r.version
  returnDraft.value=true;draftContext=r.context
 }catch{}
}
function keepNote(){
 const s=staged.value
 if(!s)return
 savedAt.value=logTime(Date.now())
 savedReport.value=withNotes(handover.value,mask(draft.value))
 reportSource.value=s.signature
 reportVersion.value=s.book.session+':'+s.book.rev
 draftContext={day:s.day,code:s.code,metric:metric.value,point:pointer.value}
 returnDraft.value=true
 try{
  sessionStorage.setItem(draftKey,JSON.stringify({context:draftContext,expires:Date.now()+8*3600000,text:savedReport.value,time:savedAt.value,source:reportSource.value,version:reportVersion.value}))
  info.value='已暂存于当前标签页，本班可恢复，最长 8 小时。'
 }catch{info.value='存储空间不足，暂存只在本页有效，请复制后离开。'}
}
function dropNote(ask=true){
 if(ask&&!confirm('丢弃这份交班草稿？已保存的交班记录不受影响。'))return
 savedReport.value='';returnDraft.value=false
 try{sessionStorage.removeItem(draftKey)}catch{}
}
const savedNotes=computed(()=>manualNotes(savedReport.value))
const mergedReport=computed(()=>withNotes(handover.value,savedNotes.value))
const lastHandover=computed(()=>book.value?.reports?.[profile.value]??book.value?.entries.find(e=>e.type==='handover'&&e.profile===profile.value))
const changedReport=computed(()=>!!savedReport.value&&savedReport.value!==mergedReport.value)
const measurementIssue=computed(()=>action.value==='check'&&task.value&&shouldMeasure(task.value)?readingError(task.value.metric,reading.value,props.site.powerKw):'')
const mustRetest=computed(()=>!!task.value?.report?.measuredAt||/复测|重测|重新测|重新录入.*读数/.test(draft.value))
async function copyReport(){
 const before=mergedReport.value
 await refresh()
 if(!writeable.value||!active||screen.value!=='handover')return
 if(before!==mergedReport.value){info.value='清单已更新，请核对后再次复制。';return}
 await copyText(mask(mergedReport.value))
}
function compareReadings(t:Task){
 return t.previous?.reading!=null&&t.report?.reading!=null?'上次 '+num(t.previous.reading)+' → 本次 '+num(t.report.reading)+' '+kinds[t.metric][1]:''
}
function startAction(type:Action){
 const s=data.value
 if(!s||!writeable.value)return
 if(!['dispatch','handover'].includes(type)&&!sameTask.value){
  if(task.value)inspectTask(task.value)
  return
 }
 if(type==='dispatch'&&(!s.code||current.value==null)){info.value='请选有读数的时点，缺测核查请在说明中注明范围。';return}
 owner.value=task.value?.assigned||'';deadline.value=type==='reschedule'&&task.value?.due?wall(Date.parse(task.value.due),Intl.DateTimeFormat().resolvedOptions().timeZone).replace(' ','T'):'' ;pinReview.value=false
 if(type==='reschedule'&&changedDeadline.value)deadline.value=changedDeadline.value
 lead.value=task.value?.lead??15;reading.value=null;measured.value=wall(Date.now(),Intl.DateTimeFormat().resolvedOptions().timeZone).replace(' ','T')
 assignee.value=type==='reassign'?(task.value?.assigned==='a'?'b':'a'):assignedHint.value
 action.value=type;staged.value=s;retest.value=!!task.value?.report?.measuredAt
 obsolete=false;outcome.value='';confirmed.value=false;submitError.value=''
 const a=alert.value
 const initial:Record<Action,string>={
 dispatch:a&&a.deviceCode===s.code&&a.openedMs===selectedTime.value&&metric.value===alertMetric(a)?'请核对 '+s.code+' 在 '+siteTime(a.openedMs)+' 的'+incidentName(a)+'告警，记录现场观察和仍需跟进的事项。':'请对照 '+s.code+' 的'+name.value+'记录，核实 '+time(pointer.value)+' 的采样情况并回传。',
 check:'',close:'已阅读巡站回执。'+(task.value?.report?.result==='follow'?'按反馈继续跟进，相关告警仍需单独核对。':'告警状态以告警中心原始记录为准。'),
 handover:savedNotes.value,
 return:'',cancel:'',reassign:'',resolve:'',reschedule:'调整跟进安排。'
 }
 if(type==='handover'&&savedReport.value&&(reportSource.value!==s.signature||reportVersion.value!==s.book.session+':'+s.book.rev))pinReview.value=true
 if(type==='dispatch'&&dispatchRequest.value)initial.dispatch+='\n值班原话 · '+dispatchRequest.value
 if(type==='close'&&requiresReason(task.value))initial.close=''
 draft.value=initialDraft=initial[type]
 void nextTick(()=>dialog.value?.showModal())
}
function closeAction(){
 if(sending.value)return
 dialog.value?.close();action.value=undefined;staged.value=undefined;confirmed.value=false;submitError.value=''
 if(obsolete){obsolete=false;void refresh()}
}
function protect(e:Event){
 if(sending.value){e.preventDefault();return}
 if(action.value==='handover'&&(draft.value!==initialDraft||!savedReport.value)){
  keepNote();closeAction();return
 }
 if((draft.value!==initialDraft||outcome.value)&&!confirm('放弃未提交的修改？')){e.preventDefault();return}
 closeAction()
}
function protectExit(e:BeforeUnloadEvent){
 if(sending.value||dialog.value?.open&&draft.value.trim()){e.preventDefault();e.returnValue=''}
}
onMounted(()=>window.addEventListener('beforeunload',protectExit))
onBeforeUnmount(()=>window.removeEventListener('beforeunload',protectExit))
async function submit(){
 const s=staged.value,type=action.value
 if(missingReason.value||!type||!s||sending.value||!confirmed.value||!writeable.value||obsolete||type!=='handover'&&!draft.value.trim()||type==='check'&&(!outcome.value||!!measurementIssue.value))return
 if(mask(draft.value)!==draft.value){confirmed.value=false;submitError.value='请先遮盖联系方式。';return}
 sending.value=true;submitError.value=''
 try{
  const res=await fetch(endpoint(s.day,s.code),{method:'POST',headers:{...auth,'Content-Type':'application/json'},
    body:JSON.stringify({taskId:task.value?.id,taskVersion:task.value?taskVersion(task.value):undefined,retest:type==='return'&&(retest.value||mustRetest.value),value:type==='dispatch'?current.value:task.value?.value,assigned:assignee.value,owner:owner.value,lead:lead.value,measuredAt:measured.value?new Date(measured.value).toISOString():'',reading:reading.value,due:deadline.value?new Date(deadline.value).toISOString():'',id:s.id,day:s.day,code:s.code,metric:metric.value,point:pointer.value,revision:s.book.rev,session:s.book.session,signature:s.signature,type,source:onPhone?'mobile':'console',confirmed:true,text:type==='handover'?withNotes(handover.value,draft.value):draft.value.trim(),result:outcome.value}),
    signal:AbortSignal.timeout(12000),redirect:'error'})
  const body=await res.json()
  if(!res.ok){
   obsolete=res.status===409
   if(obsolete&&type==='handover'){
    keepNote();sending.value=false;closeAction();info.value='交班依据有更新，已保留补充。请核对合并后的清单再保存。';return
   }
   throw Error(body.message||'提交失败，请核对后重试。')}
  if(!active)return
  sending.value=false
  if(type==='handover')dropNote(false)
  resetAnswer()
  chosenTask.value=type==='dispatch'?body.rev:0
  data.value={...s,book:body as Journal}
  for(const p of ['a','b'])reconcilePack(p,s.id,(body as Journal).tasks.filter(t=>t.assigned===p&&!['cancelled','closed'].includes(t.stage)).map(t=>t.id))
  closeAction()
  screen.value=['handover','cancel','resolve','close'].includes(type)?'brief':'patrol'
  info.value='已收到服务端回执 · '+actionName[type]+' #'+body.rev
  question.value='';remember()
  const selected=task.value
  if(selected&&!sameTask.value)void load(selected.day,selected.code,selected.metric,selected.point)
 }catch(e){
  confirmed.value=false
  submitError.value=e instanceof Error&&/[\u4e00-\u9fa5]/.test(e.message)?e.message:'未收到回执，请先刷新核对结果。'
 }finally{sending.value=false}
}
async function copyText(text:string){
 try{await navigator.clipboard.writeText(text);info.value='已复制到剪贴板。'}
 catch{info.value='浏览器未授权复制，请选中文字后手动复制。'}
}
const nextAction=computed<Action|undefined>(()=>{
 if(!data.value?.code)return
 if(!pendingTask.value)return onPhone?undefined:'dispatch'
 if(task.value&&['open','follow'].includes(task.value.stage)&&onPhone&&task.value.assigned===profile.value)return 'check'
 if(task.value?.stage==='follow'&&!onPhone)return 'resolve'
 if(task.value?.stage==='checked'&&!onPhone)return 'close'
})
const verbs={reschedule:'调整跟进',resolve:'填写解决依据',cancel:'撤回核查',return:'退回补充',reassign:'改派核查',dispatch:'派发手机核查',check:'回传现场记录',close:'复核巡站回执',handover:'核对并保存交班'}
const mobileLink=computed(()=>'/mobile/?duty=5#station='+props.site.id+'&tab=shift')
const summaryTools=computed<Tool[]>(()=>onPhone?['overview','incidents','market']:['overview','devices','incidents','market','activity'])
const toolLabel=(tool:Tool)=>onPhone&&tool==='overview'?'设备快照':onPhone&&tool==='market'?'只读交易':tools[tool]
const canAct=computed(()=>!!nextAction.value&&writeable.value&&(!onPhone?props.actor.role==='operator':true))
const rowRange=computed(()=>Array.from({length:12},(_,i)=>page.value*12+i))
</script>
<template>
<div class="shift" :class="{hand:onPhone}">
 <TasksPanel :base-day="data?.baseDay" v-if="demo" ref="planner" :profile="profile" :site="site" @schedule="upcoming=$event" :locked="!canManage" @task="send('核查单 #'+$event)" :online="!offline" @unread="unread=$event"/>
 <div class="sh-top">
  <div class="sh-brand"><span><Sparkles :size="19"/></span>AI {{onPhone?'巡站':'值班'}}<small>{{ role }} · 本机规则推演</small></div>
  <div class="sh-controls">
   <label v-if="demo" class="sh-scene"><Radio :size="15"/><select aria-label="回放场景" v-model="scene" @change="sceneChange" :disabled="blocked">
     <option v-for="(v,k) in scenes" :key="k" :value="k">{{v}}</option>
   </select></label>
   <button v-if="data" class="sh-ico" title="刷新 AI 依据" aria-label="刷新 AI 依据" :disabled="busy||waiting||sending||offline" @click="refresh"><RefreshCw :size="17"/></button>
  </div>
 </div>
 <div v-if="!demo||scene==='unavailable'" class="sh-box sh-fallback">
   <TriangleAlert/><h2>{{demo?'AI 暂不可用 · 演练':'当前连接使用常规巡站'}}</h2>
   <p>仍可进入原有页面核对数据。AI 原型仅使用本机演示服务。</p>
   <button v-if="demo" class="sh-link" @click="planner?.open('收件箱')">查看提醒收件箱</button>
   <div class="sh-actions"><button v-for="t in summaryTools" :key="t" class="sh-btn" @click="route(t)">{{toolLabel(t)}}</button></div>
 </div>
 <template v-else>
  <div v-if="stale" class="sh-warn" role="alert">{{error||'网络中断，当前只读。'}} {{syncedAt?'上次同步 '+syncedAt:''}}
   <button class="sh-link" v-if="!offline" @click="refresh">重新核对</button>
  </div>
  <div v-if="!data&&!stale" role="status" class="sh-box">正在调取本站记录…</div>
  <div v-if="pendingRead&&data" class="sh-box" role="status"><h2>{{waiting?'正在核对':'等待重新核对'}}</h2><p>{{question}} · {{pendingRead.code||site.name}} · {{pendingRead.day||data.baseDay}}</p><p v-if="!waiting">上次成功读取 {{data.code}} {{name}}，已与当前请求分开。</p></div>
  <template v-if="data&&!pendingRead">
   <div class="sh-meta">
    <span>{{data.day}} · {{simul?'演练副本':'合成回放'}} · {{site.zone}}</span>
    <span v-if="!onPhone">{{sourceCount}} 台设备　{{waiting?'核对中…':'同步于 '+syncedAt}}</span>
   </div>
   <p v-if="simul" class="sh-warn" role="status">{{scenes[scene]}}只影响本页研判，原始采样和账单不变。切回原始回放后方可提交。</p>
   <button v-if="returnDraft&&screen!=='handover'" class="sh-btn" @click="returnHandover">← 返回交班草稿</button>
   <div class="sh-box sh-assistant">
    <div v-if="question&&question!=='首页'" class="sh-request"><button @click="send('首页')" class="sh-link"><ArrowLeft :size="15"/>本班</button><span>{{question}}</span></div>
    <div aria-live="polite" class="sh-answer">
     <h1>{{ title }}</h1>
     <b class="sh-due" :class="{past:expired(task)}" v-if="questionStatus&&task?.stage==='follow'&&!notice">{{dueLabel(task)}}</b>
     <p v-if="!(onPhone&&task&&questionStatus&&guidance.length>46&&!notice)" >{{guidance}}</p>
     <template v-else>
      <p class="sh-short">{{guidance.slice(0,36)}}…</p>
      <details class="sh-full"><summary>完整要求</summary><p>{{guidance}}</p></details>
     </template>
     <div v-if="detailFilter" class="sh-story">
      <details v-for="e in [...timeline].reverse()" :key="e.id">
       <summary>{{wall(e.at,site.zone)}} · {{actionName[e.type]}} · {{team[e.profile||'desk']}}{{e.assignee?' → '+team[e.assignee]:''}}</summary><p>{{mask(e.text)}}</p>
      </details>
     </div>
     <div v-if="viewingReports&&!notice" class="sh-story">
      <label>交班人 <select v-model="handoverFilter"><option value="">全部可见身份</option><option value="desk">控制台</option><option v-if="!onPhone||profile==='a'" value="a">巡站 A</option><option v-if="!onPhone||profile==='b'" value="b">巡站 B</option></select></label>
      <details v-for="e in handoverList" :key="e.id">
       <summary>{{wall(e.at,site.zone)}} · {{team[e.profile||'desk']}} · 已保存 #{{e.id}}</summary><p>{{mask(e.text)}}</p>
      </details>
      <details v-if="savedReport&&(!handoverFilter||handoverFilter===profile)"><summary>当前草稿 · {{savedAt}}</summary><p>{{mask(savedReport)}}</p></details>
      <button class="sh-btn" @click="send('生成交班记录')">{{savedReport?'续写草稿':'起草交班'}}</button>
     </div>
     <div class="sh-actions" v-if="paidBreakdown&&!notice">
      <button class="sh-btn" @click="route('market')">核对账单明细</button>
      <button class="sh-btn" v-if="!onPhone" @click="route('activity')">查看操作时间线</button>
     </div>
     <button class="sh-link" v-if="onPhone&&notice&&/延期|撤回/.test(notice)" @click="copyText(mask(question))">复制申请说明</button>
     <div v-if="notice&&stationChoices.length" class="sh-story">
      <div class="sh-row" v-for="target in stationChoices" :key="target.id">
       <button class="sh-btn" @click="singleStation(target)">查看 #{{target.id}} · {{target.name}}</button>
       <span role="status">{{stationResults[target.id]}}</span>
      </div>
     </div>
     <div class="sh-actions" v-if="notice"><button v-for="q in suggestions" :key="q" class="sh-btn" @click="send(q)">{{q}}</button><button class="sh-link" @click="send('首页')">回到当班</button></div>
     <div class="sh-actions" v-if="screen==='actions'&&pendingTool">
      <button v-if="!onPhone||summaryTools.includes(pendingTool)||jumpStation" class="sh-btn sh-primary" :disabled="blocked" @click="route(pendingTool,jumpStation?.id)">{{jumpStation?'切换到 '+jumpStation.name:'打开'+toolLabel(pendingTool)}} <ArrowRight :size="15"/></button>
      <p v-else>此操作仅在控制台提供。</p>
     </div>
    </div>
    <div class="sh-actions sh-lead" v-if="pendingIntent&&!notice&&sameTask&&task">
     <button class="sh-btn sh-primary" :disabled="!writeable" @click="startAction(pendingIntent)">核对{{pendingIntent==='cancel'?'撤回':'延期'}} · #{{task.id}}</button>
    </div>
    <div class="sh-actions sh-lead" v-else-if="!notice&&reassignTo&&task?.stage==='open'&&sameTask">
     <button class="sh-btn sh-primary" :disabled="!writeable" @click="startAction('reassign')">核对改派 · #{{task.id}} → {{team[reassignTo]}}</button>
    </div>
    <div class="sh-actions sh-lead" v-else-if="dispatchMode&&!notice&&!onPhone">
     <button class="sh-btn sh-primary" :disabled="!writeable||current==null" @click="startAction('dispatch')">核对派单 · {{data.code}} {{assignedHint?team[assignedHint]:''}}</button>
    </div>
    <div class="sh-actions sh-lead" v-else-if="!notice&&questionStatus&&canAct&&nextAction&&nextAction!=='dispatch'&&task">
     <button class="sh-btn sh-primary" @click="startAction(nextAction==='resolve'?'reschedule':nextAction)"><ClipboardCheck :size="17"/>{{sameTask?(task.stage==='follow'?(onPhone?'补交复测':'调整跟进'):verbs[nextAction]):'定位原单'}} · #{{task.id}}<span class="sh-device">{{task.code}}</span></button>
     <small>{{basis}}</small>
    </div>
    <div v-else-if="!notice&&screen==='brief'&&alert&&!simul&&!(task&&onPhone)" class="sh-actions sh-lead">
      <button class="sh-btn sh-primary" @click="send('告警依据')">核对 {{alert.deviceCode}} 告警 <ArrowRight :size="16"/></button>
      <button v-if="!onPhone" class="sh-link" @click="send('派发现场核查')">准备巡站核查</button>
    </div>
    <div v-else-if="!notice&&!readOnlyQuery&&screen==='alarm'&&alert" class="sh-actions sh-lead">
      <button class="sh-btn" @click="send('原始记录')">核对相邻采样</button>
      <button v-if="!onPhone" :disabled="!writeable" class="sh-btn sh-primary" @click="startAction('dispatch')">派发现场核查</button>
    </div>
    <form class="sh-compose" @submit.prevent="send(input)">
     <Search :size="18"/>
     <input aria-label="询问 ONF" maxlength="180" v-model="input" ref="composer" :disabled="blocked" autocomplete="off" :placeholder="onPhone?'问站况、看明细、回传核查…':'问本站，例如「电池温度什么时候升高的？」或「这会影响结算吗？」'"/>
     <button type="button" class="sh-ico" :aria-expanded="showHistory" @click="showHistory=!showHistory" aria-label="查看追问记录" title="最近追问"><History :size="18"/></button>
     <button type="submit" class="sh-send" aria-label="发送问题" :disabled="blocked||!input.trim()"><ArrowUp :size="21"/></button>
    </form>
    <div class="sh-chips" v-if="showHistory">
      <button v-for="q in turns" :key="q" :disabled="blocked" @click="showHistory=false;send(q)">{{q}}</button>
      <small v-if="!turns.length">此站暂无追问。最近 7 条仅在当前标签页保留。</small>
      <button v-else @click="clearTurns">清空追问</button>
    </div>
    <div class="sh-chips" v-else>
     <button v-for="(q,i) in askButtons" :key="q" :disabled="blocked" @click="send(q)" :aria-pressed="q===question">
       <component :is="[ListChecks,Bell,ChartNoAxesCombined,ClipboardCheck,FileText][i]" :size="15"/>{{q}}
     </button>
     <button class="sh-plan" @click="planner?.open()" aria-label="定时任务"><CalendarClock :size="16"/>定时任务</button>
     <button v-if="unread" class="sh-inbox" @click="planner?.open('收件箱')"><Bell :size="16"/>{{unread}} 条新提醒</button>
    </div>
   </div>
   <template v-if="!notice">
   <button class="sh-btn" v-if="!questionStatus&&inboxTasks.length&&!simul" @click="send('我还有几项待办')">查看当班清单 · {{inboxTasks.length}} 项核查 →</button>
   <div v-if="questionStatus&&!simul" class="sh-box sh-queue">
    <div class="sh-row"><h2><ListChecks :size="19"/>当班清单</h2><span class="sh-pale">{{queueText}}</span></div>
    <div class="sh-work">
     <button v-if="data.pending||data.active" @click="send('告警依据')" :disabled="blocked"><Bell :size="17"/><span><b>{{data.pending?'核对告警':'跟踪未恢复告警'}}</b><small>{{data.active}} 条未恢复 · {{data.pending}} 条待确认</small></span><ChevronRight :size="16"/></button>
     <button v-for="t in sortedWork" :key="t.id" :aria-pressed="task?.id===t.id" :disabled="blocked" @click="inspectTask(t)"><ClipboardCheck :size="17"/><span><b>{{stages[t.stage]}} · {{team[t.assigned]}}</b><small>{{detail(t)}}</small><small v-if="t.due" :class="{past:expired(t)}">{{dueLabel(t)}} · 提前 {{t.lead??15}} 分钟提醒</small></span><ChevronRight :size="16"/></button>
     <button v-for="r in upcoming" :key="r.title+r.next" @click="planner?.open()"><CalendarClock :size="17"/><span><b>自动计划 · {{r.title}}</b><small>下次 {{wall(r.next,site.zone)}} · {{site.zone}}</small></span><ChevronRight :size="16"/></button>
     <button v-if="!howMany&&!data.active" @click="send('生成交班记录')"><FileText :size="17"/><span><b>暂无待办</b><small>核对本班摘要</small></span><ChevronRight :size="16"/></button>
    </div>
   </div>
   <p class="sh-info" v-if="info" role="status">{{info}} <button aria-label="收起消息" @click="info=''"><X :size="15"/></button></p>
   <div v-if="screen==='handover'" class="sh-box sh-special">
     <div class="sh-row"><h2>交班草稿</h2><span class="sh-pale">{{savedReport?'已暂存 '+savedAt:'依据更新于 '+syncedAt}} · 需人工核对</span></div>
     <p class="sh-report">{{mergedReport}}</p>
     <details v-if="changedReport"><summary>已更新清单，查看原暂存稿</summary><p class="sh-report">{{savedReport}}</p></details>
     <div class="sh-actions"><button v-for="q in ['告警依据','原始记录','影响结算吗','现场核查']" :key="q" class="sh-link" @click="showEvidence(q)">{{q}}</button></div>
     <div class="sh-actions"><button class="sh-btn sh-primary" @click="startAction('handover')" :disabled="!writeable">编辑并核对</button>
       <button class="sh-btn" @click="copyReport()"><Copy :size="15"/>复制草稿</button><button class="sh-link" v-if="savedReport" @click="dropNote()">丢弃暂存</button></div>
     <details v-if="lastHandover"><summary>上次保存 · {{onPhone?team[profile]:'全站'}} · {{logTime(lastHandover.at)}}</summary><p class="sh-report">{{lastHandover.text}}</p></details>
    <details v-if="!onPhone&&book?.reports"><summary>巡站个人交班</summary>
     <p class="sh-report" v-for="who in (['a','b'] as const)" :key="who">{{team[who]}} · {{book?.reports?.[who]?.text||'暂无记录'}}</p>
    </details>
   </div>
   <div v-if="screen==='trade'" class="sh-box sh-special">
     <div class="sh-row"><h2>模拟结算依据</h2><span class="sh-pale">{{onPhone?'巡站只读':'未执行报单'}}</span></div>
     <p>{{data.day}} · {{data.ess||'无储能设备'}} · {{moneyGrid.count}} / 96 个有效功率点</p>
     <div class="sh-strip" aria-label="96 个计量时点">
      <button v-for="h in 24" :key="h" :aria-label="'选择 '+(h-1)+' 点'" :aria-pressed="Math.floor(pointer/4)===h-1" :disabled="blocked" @click="movePoint((h-1)*4+pointer%4)">
       {{String(h-1).padStart(2,'0')}}<span><i v-for="q in 4" :key="q" :class="{blank:moneyGrid.values[(h-1)*4+q-1]===null,hot:pointer===(h-1)*4+q-1}"></i></span>
      </button>
     </div>
     <div class="sh-quarters">
      <button v-for="i in 4" :key="i" :aria-label="'定位 '+time(Math.floor(pointer/4)*4+i-1)" :aria-pressed="pointer%4===i-1" :disabled="blocked" @click="movePoint(Math.floor(pointer/4)*4+i-1)">{{time(Math.floor(pointer/4)*4+i-1)}}</button>
     </div>
     <div ref="moneyPoint" class="sh-point">
      <button class="sh-btn" @click="movePoint(pointer-1)" :disabled="pointer===0" aria-label="上一个计量时点">−15 分</button>
      <input aria-label="输入计量时刻" type="time" step="900" :value="atTime" :key="atTime" @change="stepTime(($event.target as HTMLInputElement).value)"/>
      <button class="sh-btn" @click="movePoint(pointer+1)" :disabled="pointer===95" aria-label="下一个计量时点">+15 分</button>
     </div>
     <div class="sh-row sh-sample" aria-live="polite"><b>{{time(pointer)}} · {{moneyGrid.values[pointer]===null?'缺测':num(moneyGrid.values[pointer])+' kW'}}</b><button class="sh-link" @click="selectMoney">查看明细 ↓</button></div>
     <p v-if="data.market"><b v-if="simul">原始回放 · 未重算 · </b>申报版本 v{{data.market.version}} · 计划 {{num(data.market.estimate)}} 元 · 结算 {{data.market.amount==null?'尚无结果':num(data.market.amount)+' 元'}} · 计量来源 {{data.market.source||'未指定'}}</p>
     <div class="sh-actions"><button class="sh-btn sh-primary" :disabled="blocked" @click="route('market')">{{onPhone?'查看只读账单':'打开交易工作台'}}<ArrowRight :size="15"/></button><button class="sh-btn" :disabled="blocked" @click="send('功率原始记录')">核对时点</button></div>
   </div>
   <div class="sh-grid" :class="{priority:screen==='patrol'||onPhone&&pendingTask}">
    <div ref="evidenceBox" class="sh-box sh-evidence">
     <div class="sh-row"><h2><ChartNoAxesCombined :size="19"/>研判依据</h2>
      <button class="sh-link" @click="route('overview')" :disabled="blocked">{{onPhone?'设备快照':'完整回放'}} <ChevronRight :size="15"/></button>
     </div>
     <div class="sh-pickers">
       <select aria-label="核对设备" :value="data.code" :disabled="blocked||!data.devices.length" @change="selectDevice(($event.target as HTMLSelectElement).value)">
        <option v-if="!data.devices.length" value="">没有设备</option><option v-for="d in data.devices" :key="d.code" :value="d.code">{{d.code}} · {{d.name}}</option>
       </select>
       <select aria-label="核对指标" :value="metric" :disabled="blocked" @change="scope='';question='';screen='power';chooseMetric(($event.target as HTMLSelectElement).value as Metric)">
        <option v-for="m in metrics" :key="m" :value="m">{{kinds[m][0]}}</option>
       </select>
     </div>
     <div class="sh-row sh-key">
       <span>{{time(pointer)}} <strong>{{num(current)}}<small v-if="current!==null"> {{unit}}</small></strong></span>
       <small>有效 {{grid.count}} / 96 点</small>
     </div>
     <div class="sh-plot" v-if="grid.count" @click="clickPlot">
       <svg viewBox="0 0 900 158" preserveAspectRatio="none" role="img" :aria-label="name+'变化，最低 '+num(grid.min)+'，最高 '+num(grid.max)+' '+unit">
        <path v-for="y in [16,58,100,142]" :key="y" :d="'M0 '+y+'H900'" stroke="#dae4eb" stroke-dasharray="4 4" fill="none"/>
        <rect v-for="i in grid.gaps" :key="'hole'+i" :x="i*900/95-4.74" y="6" width="9.49" height="146" fill="#fee6ce"/>
        <path :d="chart.path" stroke="currentColor" fill="none" stroke-width="2.7" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>
        <path :d="'M'+pointer*900/95+' 0V158'" stroke="#7c97ad" stroke-dasharray="4 4" vector-effect="non-scaling-stroke"/>
       </svg>
       <i v-if="current!==null" :style="{left:(pointer/95*100)+'%',top:(chart.y(current)/158*100)+'%'}"></i>
       <span v-if="grid.gaps.length&&current===null" class="sh-hole">此处缺测</span>
     </div>
     <p class="sh-empty" v-else>无有效{{name}}采样，不能视为 0 {{unit}}。</p>
     <div v-if="grid.count" class="sh-axis"><span v-for="i in [0,24,48,72,95]" :key="i">{{time(i)}}</span></div>
     <input v-if="grid.count" aria-label="核对采样时点" class="sh-range" type="range" min="0" max="95" :value="pointer" @input="movePoint(Number(($event.target as HTMLInputElement).value))"/>
     <div class="sh-stat" v-if="grid.count"><span>最低 {{num(grid.min)}} {{unit}}</span><span>最高 {{num(grid.max)}} {{unit}}</span></div>
     <p v-if="simul||!playback||grid.count!==96" class="sh-pale">{{evidence}}</p>
     <button class="sh-link" v-if="!grid.count&&data.rows.length&&preferred(device?.kind)!==metric" @click="chooseMetric(preferred(device?.kind))">切换到{{kinds[preferred(device?.kind)][0]}}</button>
     <div class="sh-row sh-details">
       <button class="sh-link" @click="showRows=!(showRows||screen==='records');if(screen==='records')screen='power';page=Math.floor(pointer/12)" :aria-expanded="showRows||screen==='records'">{{showRows||screen==='records'?'收起明细':'逐点核对'}}</button>
       <button class="sh-link" :disabled="blocked" @click="send(playback?'换昨天':'回到回放日')">{{playback?'换昨天':'回到回放日'}}</button>
     </div>
     <div v-if="showRows||screen==='records'" class="sh-table">
       <button v-if="screen==='trade'" class="sh-link" @click="moneyPoint?.scrollIntoView({block:'center'})">↑ 返回计量选择</button>
       <p>{{data.day}} · {{data.code}} · {{name}}（{{unit}}）</p>
       <button v-for="i in rowRange" :key="i" :aria-current="pointer===i?'true':undefined" @click="movePoint(i)"><span>{{time(i)}}</span><b>{{values[i]==null?'无读数':num(values[i])}}</b></button>
       <div class="sh-row"><button class="sh-link" :disabled="page===0" @click="page--">上一页</button><small>{{page+1}} / 8</small><button class="sh-link" :disabled="page===7" @click="page++">下一页</button></div>
     </div>
     <div class="sh-source">数据源 · 本机演示服务，15 分钟采样。{{latest?'设备最近采样 '+siteTime(latest.ts)+'。':''}}未提供网关接收时刻。</div>
    </div>
    <div class="sh-rail">
     <div class="sh-box sh-task">
      <div class="sh-row"><h2><Smartphone :size="18"/>现场核查</h2><span class="sh-tag">{{task?stageLabel:'未派发'}}</span></div>
      <template v-if="task">
       <p class="sh-sub">{{basis}} · {{team[task.assigned]}}</p><p>{{task.text}}</p>
       <p v-if="task.alert" class="sh-pale">关联告警 #{{task.alert}} · {{task.code}}</p>
       <p v-if="task.amendment">{{actionName[task.amendment.type]}} · {{task.amendment.text}}</p>
       <p v-if="task.stage==='follow'" class="sh-warn">{{task.owner}} · {{dueText(task.due)}} 前跟进 · 提前 {{task.lead??15}} 分钟及到期时提醒</p>
       <p v-if="compareReadings(task)" class="sh-warn">{{compareReadings(task)}}</p>
       <p v-if="task.report" class="sh-report"><b>{{task.report.result==='match'?'已核对':'需跟进'}} · </b>{{task.report.text}}</p>
       <p v-if="task.closing" class="sh-report">复核 · {{task.closing.text}}</p>
      </template>
      <p v-else>{{onPhone?'当前站暂无派发任务。可以查看设备读数和告警，等待控制台派发。':'将 '+(data.code||'本站')+' 的采样和待核实问题发送到巡站端。'}}</p>
      <div class="sh-actions">
       <button v-if="!onPhone" class="sh-btn sh-primary" @click="startAction('dispatch')" v-show="!readOnlyQuery" :disabled="!writeable||!data.code||current==null"><Send :size="16"/>{{tasks.length?'另派核查':'派发手机核查'}}</button>
       <button v-if="nextAction&&nextAction!=='dispatch'&&!questionStatus" class="sh-btn sh-primary" @click="startAction(nextAction)" :disabled="!canAct">{{sameTask?verbs[nextAction]:'返回任务设备并核查'}}</button>
       <template v-if="task&&!onPhone&&writeable">
        <button v-if="!sameTask&&!nextAction" class="sh-link" @click="inspectTask(task)">定位任务设备</button>
        <template v-if="sameTask&&task.stage==='open'">
         <button class="sh-btn" @click="startAction('reassign')">改派</button>
         <button v-if="!task.report" class="sh-btn" @click="startAction('cancel')">撤回</button>
        </template>
        <button v-if="sameTask&&task.stage==='follow'&&questionStatus" class="sh-btn" @click="startAction('resolve')">值班代录解决依据</button>
        <button v-if="sameTask&&task.stage==='follow'&&!questionStatus" class="sh-btn" @click="startAction('reschedule')">调整跟进</button>
        <button v-if="sameTask&&task.stage==='checked'" class="sh-btn" @click="startAction('return')">退回补充</button>
       </template>
      </div>
      <OfflinePack v-if="onPhone&&task" :site="site" :actor="profile" :task="task" :disabled="!writeable"/>
      <a class="sh-link" v-if="!onPhone" :href="mobileLink" target="_blank" rel="noopener">打开本站手机巡站 ↗</a>
      <p v-if="onPhone&&task?.stage==='checked'" class="sh-pale">回执已送达，等待控制台复核。</p>
     </div>
     <div class="sh-box sh-alert">
       <div class="sh-row"><h2><Bell :size="18"/>{{scope||'本站'}}告警</h2><button class="sh-link" @click="route('incidents')" :disabled="blocked">全部 {{data.total}} <ChevronRight :size="15"/></button></div>
       <div class="sh-count"><b>{{liveAlerts}}</b> 未恢复 <i></i> <b>{{pendingAlerts}}</b> 待确认</div>
       <div v-if="alert" class="sh-alert-line"><CircleAlert :size="18"/><div><b>{{alert.deviceCode}} · {{incidentName(alert)}}</b><p>{{siteDate(alert.openedMs)}} {{siteTime(alert.openedMs)}} · {{num(alert.reading)}} {{kinds[alertMetric(alert)][1]}} · {{alert.ackMs?'已确认':'待确认'}}</p></div></div>
       <p v-else>本次查询未发现需优先核对的告警。</p>
       <button v-if="focusWarning" class="sh-link" :disabled="blocked||!writeable" @click="route('ack')">核对并填写处置记录 <ArrowRight :size="15"/></button>
       <p v-if="alert" class="sh-pale">确认仅记录处置，恢复状态由采样决定。</p>
     </div>
    </div>
   </div>
   <div class="sh-box sh-journal">
    <div class="sh-row"><h2><History :size="18"/>协作记录</h2><button class="sh-link" @click="send('生成交班记录')" :disabled="blocked"><FileText :size="16"/>交班</button></div>
    <details v-for="entry in book?.entries" :key="entry.id">
      <summary>#{{entry.id}} · {{entry.type==='resolve'?'值班代录解决':actionName[entry.type]}} · {{entry.code}} <small>{{logTime(entry.at)}}</small></summary>
      <small v-if="entry.snapshot">{{entry.profile?team[entry.profile]:''}} · {{entry.taskId?'核查 #'+entry.taskId+' · ':''}}依据版本 {{entry.snapshot.slice(0,10)}}</small>
      <p class="sh-report">{{mask(entry.text)}}</p>
    </details>
    <p v-if="!book?.entries.length" class="sh-pale">派发、回传、复核和交班后显示在这里。仅保存在本机。</p>
   </div>
   </template>
   <div class="sh-tail">
    <span>按需打开</span><button v-for="t in summaryTools" :key="t" class="sh-link" :disabled="blocked" @click="route(t)">{{toolLabel(t)}}</button>
   </div>
  </template>
 </template>
 <dialog ref="dialog" class="sh-dialog" @cancel.prevent="protect">
  <form v-if="action&&staged" @submit.prevent="submit">
   <div class="sh-row"><h2>{{verbs[action]}}</h2><button type="button" aria-label="关闭核对" class="sh-ico" @click="protect" :disabled="sending"><X :size="18"/></button></div>
   <div class="sh-review">#{{site.id}} {{site.name}} · {{staged.code}}<br/>{{staged.day}}<span v-if="action==='dispatch'"> · {{time(pointer)}} · {{name}} {{current===null?'缺测':num(current)+' '+unit}}</span> · 协作版本 v{{staged.book.rev}}</div>
   <template v-if="task&&!['dispatch','handover'].includes(action)">
    <p v-if="action==='check'&&task.reason" class="sh-warn">本次需补充 · {{task.reason}}</p>
    <details :open="action!=='check'||!task.reason" class="sh-review"><summary>原任务 {{basis}} · {{team[task.assigned]}}</summary>
     <p>{{mask(task.text)}}</p><p v-if="task.report">{{mask(task.report.text)}}</p>
     <p class="sh-warn" v-if="action==='close'&&requiresReason(task)">原记录与现场复测的日期或时段可能不同。请核对测量条件，填写可比性及结单依据。证据不足可取消并退回补充。</p>
    </details>
    <p v-if="compareReadings(task)" class="sh-warn">{{compareReadings(task)}}</p>
    <label v-if="action==='return'" class="sh-agree"><input type="checkbox" :checked="retest||mustRetest" :disabled="mustRetest" @change="retest=!retest;confirmed=false"/>要求重新测量，必填时间和读数</label>
   </template>
   <p v-if="action==='dispatch'&&dispatchRequest" class="sh-review">原始要求 · {{dispatchRequest}}</p>
   <p v-if="action==='dispatch'&&/分钟|时限|截止|点前|小时|期限|前完成/.test(dispatchRequest)" class="sh-warn">首次派单将保留时限原文，不自动催办。请核实时间并另设提醒。</p>
   <p v-if="action==='reschedule'&&task?.due" class="sh-review">原期限 {{dueText(task.due)}}</p>
   <label v-if="action==='dispatch'||action==='reassign'">接收人<select v-model="assignee" required @change="confirmed=false"><option value="" disabled>请选择接收人</option><option v-for="v in (['a','b'] as const)" :key="v" :value="v" :disabled="action==='reassign'&&task?.assigned===v">{{team[v]}}</option></select></label>
   <template v-if="action==='reschedule'||action==='close'&&task?.report?.result==='follow'">
    <p class="sh-warn">复核后进入待跟进清单，提交解决依据后才会结束。</p>
    <label>跟进人<select v-model="owner" required @change="confirmed=false"><option value="a">巡站 A</option><option value="b">巡站 B</option></select></label>
    <label>提前提醒<select v-model.number="lead" @change="confirmed=false"><option v-for="n in [0,5,15,30,60]" :key="n" :value="n">{{n?n+' 分钟及到期时':'仅到期时'}}</option></select></label>
    <label>跟进期限（本机时间）<input v-model="deadline" type="datetime-local" required @input="confirmed=false"/></label>
   </template>
   <p v-if="deadline" class="sh-review">站点期限 {{dueText(deadline)}} · 应用内提醒</p>
   <p v-if="action==='resolve'" class="sh-warn">将以值班代录销项，请填写复测来源和解决依据。</p>
   <template v-if="action==='check'&&task&&shouldMeasure(task)">
    <label>复测时间（本机时间）<input type="datetime-local" required v-model="measured" @input="confirmed=false"/></label>
    <label>复测读数（{{unit}}）<input type="number" required step="any" v-model.number="reading" @input="confirmed=false"/></label>
   </template>
   <p class="sh-warn" v-if="reading!=null&&measurementIssue">{{measurementIssue}}</p>
   <template v-if="action==='handover'">
    <details v-if="pinReview||changedReport" class="sh-warn"><summary>资料已更新，已按单号重新整理。查看旧稿</summary><p class="sh-report">{{savedReport}}</p></details>
    <p class="sh-report">{{handover}}</p>
   </template>
   <p>{{action==='handover'?'保存后同站两端可查看。':'只更新本次演示的现场核查记录，不会确认告警。'}}</p>
   <label v-if="action==='check'">核对结果<select required v-model="outcome" :disabled="sending" @change="confirmed=false"><option value="">请选择</option><option value="match">已核对记录</option><option value="follow">需继续跟进</option></select></label>
   <label>{{action==='close'&&requiresReason(task)?'复测条件与结单依据':action==='dispatch'?'核查要求':action==='handover'?'人工补充（选填）':action==='resolve'?'解决依据':['reassign','return','cancel'].includes(action)?'原因':'核查说明'}}
    <textarea :rows="action==='handover'?8:4" :maxlength="action==='handover'?36000:1200" :required="action!=='handover'" v-model="draft" @input="confirmed=false" :disabled="sending" placeholder="请填写本次核查的实际观察"></textarea>
   </label>
   <p class="sh-pale">提交后本站团队可见，请勿填写联系方式。</p>
   <div class="sh-warn" v-if="mask(draft)!==draft">检测到联系方式。<button type="button" class="sh-btn" @click="draft=mask(draft);confirmed=false;submitError=''">一键遮盖</button></div>
   <label class="sh-agree"><input type="checkbox" v-model="confirmed" :disabled="missingReason||sending||action!=='handover'&&!draft.trim()||action==='check'&&(!outcome||!!measurementIssue||task&&shouldMeasure(task)&&!measured)||mask(draft)!==draft||action==='dispatch'&&!assignee"/>我已核对电站、设备和内容</label>
   <p v-if="submitError" class="sh-warn" role="alert">{{submitError}} <button type="button" class="sh-btn" v-if="action==='check'" @click="copyText(mask(draft));submitError='请保留现场记录。'+info">复制我的记录</button></p>
   <p v-if="stale" role="alert">网络中断，保留当前输入。恢复后请重新核对。</p>
   <div class="sh-actions">
     <button type="button" class="sh-btn" @click="protect" :disabled="sending">{{action==='handover'?'暂存并返回':'取消'}}</button>
     <button class="sh-btn sh-primary" :disabled="!confirmed||!writeable||sending||!!submitError&&obsolete"><Check :size="16"/>{{sending?'等待回执…':'确认'+actionName[action]}}</button>
   </div>
  </form>
 </dialog>
</div>
</template>
<style scoped src="./shift.css"></style>
