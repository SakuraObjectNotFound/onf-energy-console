<!-- SPDX-FileCopyrightText: 2026 object not found
     SPDX-License-Identifier: MIT -->
<script setup lang="ts">
import {computed,nextTick,onMounted,onBeforeUnmount,ref,watch} from 'vue'
import {CalendarClock,Mail,Plus,ChevronLeft,X,Inbox,Bell,Clock3} from 'lucide-vue-next'
import {channel} from './notifications'
import {people,labels,cycles,names,parts,week,inquiry,scheduleLookup,dateChoices,acknowledgement,untilDue,splitPlans,suggest,sensitive,estimate,planProblem,nextTime,wall,period,ranges,mask,type Person} from './planner'
import type {Rule,Notice,Feed,Config} from './planner'
import type {Site} from './analysis'
const props=defineProps<{site:Site;baseDay?:string;profile:Person;locked:boolean;online:boolean}>()
const emit=defineEmits<{task:[id:number];unread:[n:number];schedule:[list:{title:string;next:number}[]]}>()
const box=ref<HTMLDialogElement>()
const tab=ref<'list'|'inbox'|'form'|'review'>('list')
const feed=ref<Feed>(),draft=ref<Config>(suggest()),old=ref<Rule>()
const addr=ref(''),problem=ref(''),tip=ref(''),busy=ref(false),allow=ref(false)
const confirm=ref<{op:string;text:string;id:string}>()
const inbox=computed(()=>feed.value?.items||[]),rules=computed(()=>feed.value?.list||[])
const excludedLabels=computed(()=>(Object.keys(parts) as Config['topics']).filter(t=>!draft.value.topics.includes(t)).map(t=>parts[t]).join('、'))
const unread=computed(()=>inbox.value.filter(i=>i.unread).length)
const canChange=computed(()=>!!feed.value&&props.online&&!props.locked&&!busy.value&&!stale.value)
const external=computed(()=>draft.value.channel!=='app')
const previous=computed(()=>old.value?.ready&&old.value.channel===draft.value.channel?old.value.hint:'')
const taskUrl='/reminders/'+props.site.id
const headers={'X-ONF-Energy':'1','X-ONF-Profile':props.profile}
const conflict=ref<Rule>(),verification=ref('')
const fields={startDate:'开始日期',stopDate:'结束日期',atDate:'执行日期',extraTimes:'其他时刻',moreDays:'其他星期',endMonth:'月末',span:'统计周期',title:'任务名称',note:'附言',time:'执行时间',topics:'汇总项',recipient:'接收范围',channel:'提醒方式',freq:'周期',kind:'任务类型',weekday:'星期',monthday:'日期',basis:'数据范围'}
const keys=Object.keys(fields) as (keyof Config)[]
function fieldValue(r:Rule|Config,k:keyof Config){
 if(k==='span')return ranges[r.span||'auto']
 if(k==='moreDays')return (r.moreDays||[]).map(i=>'周'+week[i-1]).join('、')||'无'
 if(k==='endMonth')return r.endMonth?'是':'否'
 if(k==='channel')return labels[r.channel]
 if(k==='recipient')return people[r.recipient]
 if(k==='freq')return cycles[r.freq]
 if(k==='topics')return r.topics.map(t=>parts[t]).join('、')
 if(k==='kind')return r.kind==='summary'?'值班汇总':'提醒'
 if(k==='basis')return r.basis==='demo'?'回放':'完整周期'
 return String(r[k]||'空')
}
const proposals=ref<string[]>([])
const picks=ref<Partial<Record<keyof Config,'mine'|'other'>>>({})
const changeFields=computed(()=>old.value?keys.filter(k=>fieldValue(draft.value,k)!==fieldValue(old.value!,k)):[])
const both=computed(()=>conflict.value?changeFields.value.filter(k=>fieldValue(old.value!,k)!==fieldValue(conflict.value!,k)&&fieldValue(conflict.value!,k)!==fieldValue(draft.value,k)):[])
const unresolved=computed(()=>both.value.some(k=>!picks.value[k]))
function merge(){
 const current=conflict.value,base=old.value
 if(!current||!base||unresolved.value)return
 const merged={...current}
 for(const k of keys)if(changeFields.value.includes(k)&&picks.value[k]!=='other')Object.assign(merged,{[k]:draft.value[k]})
 if(current.channel!==base.channel||picks.value.channel==='other')addr.value=''
 draft.value=merged;initial=JSON.stringify([current,'',false]);old.value=current;allow.value=false
 revision=feed.value!.rev;conflict.value=undefined;problem.value='';tip.value='已按选择合并，外发授权须重新核对。'
}
async function copyDraft(){
 try{await navigator.clipboard.writeText(keys.map(k=>fields[k]+' · '+fieldValue(draft.value,k)).join('\n'));tip.value='已复制任务内容，不含接收账号。'}catch{invalid('浏览器暂不允许复制。')}
}
const stale=ref(false)
const notices=channel(props.profile,props.site.id)
const notify=ref(notices.enabled())
const calendar=ref<string[]>([]),preview=ref<string[]>([]),reportDates=ref(''),countSeven=ref(0)
const edits=ref(''),matched=ref<Rule[]>([])
let poll=0,seq=0,removed=false
let initial='',revision=-1
const clock=(ms:number)=>new Date(ms).toLocaleString('zh-CN',{timeZone:props.site.zone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false})
function runWindow(r:Config){
 return r.freq==='once'?'':(r.startDate?' · 从 '+r.startDate:'')+(r.stopDate?' 至 '+r.stopDate+'（含）':' · 持续执行')
}
function previewScope(r:Rule){
 if(r.kind!=='summary')return '只写入我的收件箱。'
 const range=(at:number)=>{
  const p=period({...r,zone:props.site.zone},at,props.baseDay||wall(at,props.site.zone).slice(0,10))
  return p.start+(p.start===p.end?'':' 至 '+p.end)
 }
 return '按现在试算 '+range(Date.now())+'。'+(r.next?'下次正式统计 '+range(r.next)+'，未结束的日期可能缺数据。':'')+'仅本人可见。'
}
const schedule=(r:Config)=>cycles[r.freq]+(r.freq==='once'?' '+r.atDate:r.freq==='weekly'?[r.weekday,...r.moreDays||[]].sort().map(i=>week[i-1]).join('、'):r.freq==='monthly'?(r.endMonth?'最后一天':r.monthday+' 日'):'')+' '+[r.time,...r.extraTimes||[]].sort().join('、')
const daysChosen=computed({
 get:()=>[draft.value.weekday,...draft.value.moreDays||[]].filter(Boolean),
 set:(v:number[])=>{const list=v.slice().sort();draft.value.weekday=list.shift()||0;draft.value.moreDays=list}
})
const logNames:Record<string,string>={add:'新建',edit:'修改',toggle:'切换启停',remove:'删除',restore:'恢复'}
function defaults(r:Rule):Rule{return {startDate:'',stopDate:'',atDate:'',moreDays:[],extraTimes:[],span:'auto',endMonth:false,...(r as Partial<Rule>)} as Rule}
const copy=()=>JSON.stringify([draft.value,addr.value,allow.value])
const changed=()=>['form','review'].includes(tab.value)&&initial!==copy()
function apply(data:Feed){
 data.list=data.list.map(defaults)
 feed.value=data
 emit('unread',unread.value)
 emit('schedule',data.list.filter(r=>r.enabled&&!r.muted&&r.recipient!==undefined&&(r.recipient===props.profile||r.recipient==='all')).sort((a,b)=>a.next-b.next).map(r=>({title:r.title,next:r.next})))
 try{
  notices.deliver(data.items.filter(n=>!n.manual),()=>{if(!removed&&!box.value?.open)void open('收件箱')})
 }catch{notify.value=false;notices.toggle(false);tip.value='当前环境仅支持应用内提醒。'}
}
async function sync(){
 if(!props.online||busy.value||removed)return
 const id=++seq
 try{
  const r=await fetch(taskUrl,{headers,cache:'no-store',signal:AbortSignal.timeout(8000)})
  if(!r.ok)throw Error()
  const data=await r.json()
  if(removed||id!==seq)return
  apply(data)
  stale.value=false
  if(problem.value.startsWith('无法同步'))problem.value=''
 }catch{if(!removed&&id===seq){stale.value=true;problem.value='无法同步任务。当前只读，请稍后刷新。'}}
}
function visible(){
 if(!removed&&!document.hidden&&!busy.value&&(!box.value?.open||!changed()&&!confirm.value&&['list','inbox'].includes(tab.value)))void sync()
}
function protect(e:BeforeUnloadEvent){if(changed()||busy.value){e.preventDefault();e.returnValue=''}}
onMounted(()=>{
 void sync()
 poll=window.setInterval(()=>{if(notify.value&&!box.value?.open)void sync();else visible()},8000)
 document.addEventListener('visibilitychange',visible)
 window.addEventListener('beforeunload',protect)
})
onBeforeUnmount(()=>{
 removed=true;seq++;clearInterval(poll)
 document.removeEventListener('visibilitychange',visible)
 window.removeEventListener('beforeunload',protect)
})
watch(()=>props.online,ok=>{if(!ok){stale.value=true;confirm.value=undefined;allow.value=false}else visible()})
watch(()=>props.locked,lock=>{if(lock)confirm.value=undefined})
function top(){void nextTick(()=>{if(box.value)box.value.scrollTop=0})}
function navigate(view:'list'|'inbox'|'close'){
 if(busy.value)return
 if(changed()&&!window.confirm('放弃还未保存的定时任务？'))return
 conflict.value=undefined;verification.value='';confirm.value=undefined;addr.value='';allow.value=false;draft.value=suggest();old.value=undefined
 tip.value='';problem.value='';edits.value='';matched.value=[];tab.value=view==='close'?'list':view
 if(view==='close')box.value?.close()
 else {top();void sync()}
}
function cancel(){
 if(confirm.value){confirm.value=undefined;return}
 if(tab.value==='review'){tab.value='form';top();return}
 navigate('close')
}
function edit(q='',existing?:Rule){
 tab.value='form';addr.value='';conflict.value=undefined;tip.value='';problem.value=''
 confirm.value=undefined;old.value=existing
 matched.value=[];edits.value=''
 draft.value=estimate(q,props.profile,props.site.zone,Date.now(),existing)
 picks.value={}
 if(q&&existing)tip.value='已定位原任务。仅修改指定内容，保存前核对变化。'
 allow.value=!!(existing?.allow&&existing.verified)
 initial=copy();revision=feed.value?.rev??-1
 if(q&&existing&&changeFields.value.length)initial=JSON.stringify([existing,'',allow.value])
 top()
}
async function open(q=''){
 if(!box.value)return
 tip.value='';problem.value='';confirm.value=undefined;matched.value=[];edits.value=''
 proposals.value=[]
 const lookup=scheduleLookup(q),viewing=!lookup&&inquiry(q)
 tab.value=viewing?'inbox':'list'
 if(!box.value.open)box.value.showModal()
 top()
 await sync()
 if(!box.value?.open||!canChange.value)return
 if(viewing||lookup)return
 const problemText=planProblem(q)
 if(problemText){
  proposals.value=splitPlans(q)
  if(!/改|调整|编辑|移除|删除/.test(q)){
   const singles=dateChoices(q,props.site.zone)
   if(singles.length){proposals.value=singles;tip.value='这些是单次候选日期，请核对起始周、节假日和调休。'}
   const month=q.match(/每月\s*(\d{1,2})[号日](?:和|、|及)(月底|月末|最后一天|\d{1,2}[号日])/)
   if(month)proposals.value=['每月'+month[1]+'日',month[2].startsWith('月')?'每月最后一天':'每月'+month[2]].map(s=>q.replace(month[0],s))
   const channels=q.match(/(邮件|邮箱|微信|QQ)(?:和|、|及)(邮件|邮箱|微信|QQ)/i)
   if(channels)proposals.value=channels.slice(1).map(s=>q.replace(channels[0],s))
   const interval=q.match(/每隔(\d{1,2})小时/)
   if(interval&&Number(interval[1])>=2&&24%Number(interval[1])===0&&!/点|:|：/.test(q)){
    const step=Number(interval[1])
    proposals.value=[q.replace(interval[0],'每日'+Array.from({length:24/step},(_,i)=>String(i*step).padStart(2,'0')+':00').join('、'))]
   }
  }
  return invalid(problemText)
 }
 if(q&&/编辑|修改|改为|改到|改成|更改|调整|换成|改下|改一下|变更|改时间/.test(q)){
  const editable=rules.value.filter(r=>r.editable)
  const named=editable.filter(r=>q.includes(r.title))
  const found=named.length?named:editable.filter(r=>Object.values(names).some(n=>q.includes(n)&&r.title.includes(n)))
  if(found.length===1){edit(q,found[0]);return}
  edits.value=q;matched.value=found.length?found:editable
  return invalid(found.length?'找到多个同名任务，请选要改的那一条。':'没有精确匹配，请选择原任务。未新建计划。')
 }
 if(q&&/暂停|停用|恢复/.test(q)){
  const results=rules.value.filter(r=>r.editable&&q.includes(r.title))
  if(results.length===1){
   const r=results[0]
   if(r.enabled===/恢复/.test(q))return invalid('任务已是所需状态。')
   return request('toggle',r.id,(r.enabled?'暂停':'恢复')+'「'+r.title+'」？')
  }
  return invalid('请选择要调整的原任务。')
 }
 if(q&&!/取消|暂停|删除|不要|别发|查看任务|收件箱|收到|提醒记录|清空|关闭|停止|有哪些|列表|管理/.test(q)){
  if(/每天|每日|每早|每晚|每个?周|每个?星期|每个?月|[日周月]报|工作日|新建|创建|添加|设置|提醒|明天|后天/.test(q)){
   edit(q);tip.value='已起草，核对周期、时间和内容后再保存。'
  }
 }
}
defineExpose({open,editing:()=>!!box.value?.open||busy.value})
function takeProposal(q:string){
 if(planProblem(q))return invalid(planProblem(q))
 edit(q)
 draft.value.title=(draft.value.title+' · '+(draft.value.freq==='once'?draft.value.atDate:draft.value.freq==='monthly'?(draft.value.endMonth?'月末':draft.value.monthday+'日'):people[draft.value.recipient]+' · '+labels[draft.value.channel])).slice(0,40)
 proposals.value=proposals.value.filter(item=>item!==q)
 tip.value='仅核对当前这一份，其他草案可在任务列表单独选择。'
}
function invalid(message:string){problem.value=message;top()}
function cycleChanged(){
 const f=draft.value
 if(f.freq==='once'){f.extraTimes=[];f.endMonth=false;f.startDate='';f.stopDate=''}
 if(f.freq!=='weekly'){f.weekday=1;f.moreDays=[]}
 if(Object.values(names).some(n=>f.title==='值班'+n))f.title=f.freq==='once'?'值班汇总':'值班'+names[f.freq]
}
const delayMinutes=ref(0)
function review(){
 const f=draft.value
 if(!canChange.value)return
 if(conflict.value)return invalid('请先确认冲突字段。')
 if(f.startDate&&f.stopDate&&f.startDate>f.stopDate)return invalid('结束日期不能早于开始日期。')
 if(f.freq==='weekly'&&!daysChosen.value.length)return invalid('至少选择一个星期。')
 if(f.freq==='once'&&(!f.atDate||f.extraTimes.length))return invalid('一次性任务请指定日期和一个时刻。')
 if(new Set([f.time,...f.extraTimes]).size!==1+f.extraTimes.length||f.extraTimes.some(t=>!t))return invalid('每个时刻需完整且不重复。')
 if(!f.title.trim()||!f.time)return invalid('填写任务名称和执行时间。')
 if(sensitive(f.title+' '+f.note))return invalid('联系方式请填在接收账号栏。')
 if(f.kind==='summary'&&!f.topics.length)return invalid('至少选一项汇总内容。')
 if(external.value&&!addr.value.trim()&&!previous.value)return invalid('请填写接收账号。')
 if(revision!==feed.value?.rev)return invalid('其他页面已更新列表。请返回并重新核对。')
 const plan={...f,zone:props.site.zone}
 const start=Date.now()
 let due=nextTime(plan,start)
 if(!due)return invalid('执行时间已过，请修改日期或时间。')
 delayMinutes.value=Math.ceil((due-start)/60000)
 reportDates.value=''
 if(f.kind==='summary'){
  const p=period(plan,due,props.baseDay||wall(start,plan.zone).slice(0,10))
  reportDates.value=p.start+(p.start===p.end?'':' 至 '+p.end)
 }
 preview.value=[];countSeven.value=0;calendar.value=[]
 for(let n=0;n<100&&due;n++){
  if(preview.value.length<3)preview.value.push(wall(due,plan.zone))
  if(due<=start+604800000){countSeven.value++;calendar.value.push(wall(due,plan.zone).slice(5))}
  else if(preview.value.length===3)break
  due=nextTime(plan,due)
 }
 problem.value='';tip.value='';tab.value='review';top()
}
function request(op:string,id:string,text:string){
 verification.value=''
 const r=rules.value.find(r=>r.id===id)
 if(r&&['remove','toggle'].includes(op))text+=' 影响范围：'+people[r.recipient]+'。'+(op==='remove'?'24 小时内可恢复为暂停，账号将解除。':'')
 confirm.value={op,id,text};problem.value='';tip.value='';top()
}
async function post(op:string,id?:string){
 if(!canChange.value||!feed.value)return
 const save=op==='edit'||op==='add'
 busy.value=true;seq++;problem.value='';tip.value=''
 try{
  const body={op,id,code:op==='verify'?verification.value:undefined,session:feed.value.session,rev:save?revision:feed.value.rev,confirmed:true,...(save?{form:draft.value,contact:addr.value,allow:allow.value}:{})}
  const r=await fetch(taskUrl,{method:'POST',headers:{...headers,'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(30000),redirect:'error'})
  const data=await r.json()
  if(!r.ok){
   if(r.status===409){
     stale.value=true;confirm.value=undefined
     busy.value=false
     await sync()
     picks.value={}
     if(save&&old.value)conflict.value=rules.value.find(x=>x.id===old.value?.id)
     if(save&&!old.value)revision=feed.value?.rev??-1
   }
   if(save)tab.value='form'
   return invalid(data.message||'操作未完成，请重新核对。')
  }
  if(removed)return
  apply(data);confirm.value=undefined;verification.value='';conflict.value=undefined
  addr.value='';old.value=undefined;allow.value=false;draft.value=suggest()
  tab.value=['run','read','clear','ack','test','retry','receipt'].includes(op)?'inbox':'list'
  tip.value=op==='sample'?'已发送应用内测试，不计入正式未读。':op==='run'?'预览仅本人可见，不计入未读，定时时间不变。':save?'任务已保存。':op==='remove'?'任务已删除，以前的提醒仍可单独删除。':''
  if(op==='bind')tip.value='请在 5 分钟内填写渠道收到的绑定码。'
  if(op==='verify')tip.value='已绑定。编辑任务并单独授权后才能定时外发。'
  if(op!=='read')top()
 }catch{stale.value=true;invalid('没有收到回执，请刷新列表核对结果。')}
 finally{busy.value=false}
}
async function permission(){
 if(!('Notification' in window)){tip.value='此浏览器仅支持应用内提醒。';return}
 try{
  if(notify.value)notify.value=false
  else notify.value=(await Notification.requestPermission())==='granted'
  notices.toggle(notify.value,inbox.value.find(i=>!i.manual)?.id)
  tip.value=notify.value?'当前页面打开期间将尝试显示浏览器通知。':'浏览器通知未开启，仍可查看应用内提醒。'
 }catch{tip.value='浏览器通知不可用，仍可查看应用内提醒。'}
}
function wipe(n:Notice){request('clear',n.id,'移除 '+clock(n.at)+' · '+acknowledgement(n)+'「'+n.title+'」的这条提醒？删除后无法恢复。')}
</script>
<template>
<dialog class="planner" ref="box" aria-labelledby="plan-heading" @cancel.prevent="cancel">
 <header>
  <div><strong id="plan-heading"><CalendarClock :size="20"/>{{tab==='form'?(old?'编辑任务':'新建任务'):'定时任务'}}</strong><small>#{{site.id}} {{site.name}} · {{site.zone}}</small></div>
  <button aria-label="关闭定时任务" :disabled="busy" @click="navigate('close')"><X :size="19"/></button>
 </header>
 <div class="content">
  <div v-if="['list','inbox'].includes(tab)" class="switcher">
   <button :aria-pressed="tab==='list'" @click="navigate('list')"><Clock3 :size="16"/>我的任务 {{rules.length}}</button>
   <button :aria-pressed="tab==='inbox'" @click="navigate('inbox')"><Inbox :size="16"/>收件箱 {{unread||''}}</button>
  </div>
  <p v-if="!online||locked||stale" class="alert">{{!online?'当前离线，任务只读。':locked?'当前只读。请在原始回放下操作。':'请刷新任务列表。'}}
   <button v-if="online" @click="sync">刷新任务</button>
  </p>
  <p v-if="problem" class="alert" role="alert">{{problem}}</p>
  <p v-if="tip" class="soft" role="status">{{tip}}</p>
  <section v-if="proposals.length&&tab==='list'">
   <b>可选草案 · 逐份核对后生效</b>
   <div class="row" v-for="q in proposals" :key="q"><button :disabled="!canChange" @click="takeProposal(q)">{{q}}</button>
     <button @click="proposals=proposals.filter(x=>x!==q)">移除草案</button>
   </div>
  </section>
  <p v-if="busy" role="status">正在核对任务…</p>
  <div v-if="edits" class="row"><button v-for="r in matched" :key="r.id" @click="edit(edits,r)">修改 {{r.title}} · {{schedule(r)}}</button></div>
  <section v-if="conflict">
   <b>其他端已修改，非冲突字段将自动合并</b>
   <label v-for="k in both" :key="k">{{fields[k]}} · 原值 {{fieldValue(old!,k)}}
    <select v-model="picks[k]" :aria-label="'处理冲突 '+fields[k]"><option disabled :value="undefined">请选择版本</option><option value="mine">我的 · {{fieldValue(draft,k)}}</option><option value="other">对方 · {{fieldValue(conflict!,k)}}</option></select>
   </label>
   <div class="row"><button @click="copyDraft">复制草稿</button><button class="primary" :disabled="unresolved" @click="merge">合并并重新核对</button></div>
  </section>
  <div v-if="confirm" class="confirm">
   <b>{{confirm.text}}</b>
   <label v-if="confirm.op==='verify'">绑定码<input v-model="verification" maxlength="32" autocomplete="off"/></label>
   <div class="row"><button :disabled="busy" @click="confirm=undefined">取消</button>
    <button :disabled="!canChange" class="primary" @click="post(confirm.op,confirm.id)">确认操作</button>
   </div>
  </div>
  <template v-else-if="tab==='list'">
   <div class="kicker">从常用任务开始</div>
   <div class="presets">
    <button v-for="(n,key) in names" :key="key" :disabled="!canChange" @click="edit(n)"><span>{{n}}</span><small>{{key==='daily'?'每日':key==='weekly'?'每周一':'每月 1 日'}} 08:00</small></button>
   </div>
   <button class="primary" :disabled="!canChange" @click="edit('提醒')"><Plus :size="17"/>自定义任务</button>
   <p>按电站时间执行。服务需保持运行，错过多次只补最近一次。每站最多 20 个任务。</p>
   <section v-for="r in rules" :key="r.id">
    <div class="row between"><b>{{r.title}}</b><small class="tag">{{r.running?'执行中':r.enabled?'已开启':r.done?'已结束':'已暂停'}}</small></div>
    <div>{{people[r.recipient||'all']}} · {{schedule(r)}}{{runWindow(r)}} · {{r.kind==='summary'?(r.basis==='demo'?'回放汇总':'完整周期汇总'):'自定义提醒'}}</div>
    <small>创建人 {{people[r.owner as Person]}} {{r.muted?' · 仅查看，已停止个人接收':r.recipient===profile||r.recipient==='all'?' · 我将收到':' · 仅管理'}}</small>
    <button v-if="r.recipient==='all'" :disabled="!canChange" @click="request('mute',r.id,'仅改变我的接收偏好，不影响团队任务。')">{{r.muted?'恢复个人接收':'我不再接收'}}</button>
    <p v-if="r.next">下次 {{clock(r.next)}}{{r.last?' · 上次执行 '+clock(r.last):''}}</p>
    <p v-if="r.channel!=='app'">{{labels[r.channel]}} {{r.hint}} · {{!r.ready?'需重新绑定，仅应用内':r.allow&&feed?.linked?'允许转交网关':'未开启外发，仅应用内'}}</p>
    <div class="row" v-if="r.editable&&r.channel!=='app'">
     <button v-if="feed?.linked&&r.ready&&!r.verified" @click="request('bind',r.id,'确认向本人账号发送绑定码？')" :disabled="!canChange">获取绑定码</button>
     <button v-if="feed?.linked&&r.ready&&!r.verified" @click="request('verify',r.id,'验证本人账号')" :disabled="!canChange">验证绑定</button>
     <button v-if="r.verified" @click="request('test',r.id,'向已验证账号发送一条测试消息？不含电站数据。')" :disabled="!canChange">发送测试</button>
     <button v-if="r.ready||r.hint" @click="request('revoke',r.id,'移除账号并停止对外提醒？应用内提醒继续。')" :disabled="!canChange">解除绑定</button>
    </div>
    <div class="row" v-if="r.editable">
     <button :disabled="!canChange||r.running||!r.enabled" @click="request('run',r.id,'预览「'+r.title+'」？'+previewScope(r))">试跑</button>
      <button v-if="r.recipient!==profile" :disabled="!canChange||r.running||!r.enabled" @click="request('sample',r.id,'将测试内容发送给'+people[r.recipient]+'？仅应用内可见。')">发测试给{{people[r.recipient]}}</button>
     <button :disabled="!canChange||r.running" @click="edit('',r)">编辑</button>
     <button v-if="!r.done" :disabled="!canChange||r.running" @click="request('toggle',r.id,(r.enabled?'暂停':'恢复')+'「'+r.title+'」？'+(r.enabled?'暂停后将不再执行。':'从下一次计划时间开始。'))">{{r.enabled?'暂停':'恢复'}}</button>
     <button class="danger" :disabled="!canChange||r.running" @click="request('remove',r.id,'删除「'+r.title+'」和接收账号？已有提醒会保留。')">删除</button>
    </div>
   </section>
   <details v-if="feed?.deleted?.length"><summary>最近删除 · 保留 24 小时</summary>
    <button v-for="r in feed.deleted" :key="r.id" :disabled="!canChange" @click="request('restore',r.id,'恢复为暂停状态？请重新核对时间、接收人和账号。')">恢复 {{r.title}} · {{schedule(r)}}</button>
   </details>
   <section v-if="feed?.acknowledgements?.length" class="soft">
    <b>团队知悉回执</b>
    <p v-for="(a,i) in feed.acknowledgements" :key="i">{{a.title}} · {{clock(a.at)}}<br/>{{people[a.by]}} 已知悉 {{a.ackAt?clock(a.ackAt):''}}</p>
   </section>
   <details v-if="feed?.receipts?.length"><summary>外发回执 · 仅状态</summary><div v-for="r in feed.receipts" :key="r.id">
    <p>{{clock(r.at)}} · {{r.title}} · {{r.status}}</p>
    <button v-if="r.delivery==='rejected'" :disabled="!canChange" @click="request('retry',r.id,'确认原渠道重试？')">重试发送</button>
    <button v-if="['unknown','pending'].includes(r.delivery||'')" :disabled="!canChange" @click="post('receipt',r.id)">查询送达回执</button>
   </div></details>
   <details v-if="feed?.history?.length"><summary>任务变更记录</summary><p v-for="(e,i) in feed.history" :key="i">{{clock(e.at)}} · {{people[e.by]}} · {{logNames[e.op]}} {{e.title}}</p></details>
  </template>
  <template v-else-if="tab==='inbox'">
   <div class="row between"><p>已读仅对本人有效。团队知悉单独记录。</p>
    <button @click="permission"><Bell :size="15"/>{{notify?'停用本页通知':'开启本页通知'}}</button>
   </div>
   <section v-if="!inbox.length" class="empty"><Mail/><b>暂无提醒</b><p>保存任务后可试跑一次。</p></section>
   <section v-for="n in inbox" :key="n.id" class="notice">
    <div class="row between"><b>{{n.title}}</b><small class="tag" v-if="n.unread">未读</small></div>
    <small>{{clock(n.at)}} · {{acknowledgement(n)}} · {{n.status}}</small>
    <p v-if="n.inactive" class="alert">提醒已失效，原安排无需执行。</p>
    <p v-else-if="n.near">刚分配{{untilDue(n)}}。</p>
    <p v-else-if="n.at-n.due>90000">补执行 · 原定 {{clock(n.due)}}</p>
    <details v-if="n.inactive"><summary>历史内容</summary>{{n.text}}</details>
    <div v-else class="message" :class="{alert:n.failed}">{{n.text}}</div>
    <button v-if="n.task&&!n.inactive" @click="navigate('close');emit('task',n.task)">查看核查单 #{{n.task}}</button>
    <p v-if="n.ackBy?.length">已知悉 · {{n.ackBy.map(v=>people[v]).join('、')}}</p>
    <div class="row" v-if="n.owner===profile&&n.delivery">
      <button v-if="['unknown','pending'].includes(n.delivery)" :disabled="!canChange" @click="post('receipt',n.id)">查询送达回执</button>
      <button v-if="n.delivery==='rejected'" :disabled="!canChange" @click="request('retry',n.id,'已确认上次发送失败，向原接收人重试？')">重试发送</button>
      <p v-if="n.delivery==='invalid'">接收账号已失效，请重新绑定。</p>
    </div>
    <div class="row">
     <button v-if="n.unread" :disabled="!canChange" @click="post('read',n.id)">标为已读</button>
     <button v-if="!n.inactive&&!n.manual&&!n.ackBy?.some(a=>a===profile)" :disabled="!canChange" @click="request('ack',n.id,'让团队知道你已查看这条提醒？不会确认告警。')">告知团队已知悉</button>
     <button class="danger" :disabled="!canChange" @click="wipe(n)">删除提醒</button>
    </div>
   </section>
  </template>
  <form v-else-if="tab==='form'&&!conflict" @submit.prevent="review" autocomplete="off">
   <div class="row"><button type="button" @click="navigate('list')"><ChevronLeft :size="16"/>任务列表</button><span class="sh-pale">核对后保存</span></div>
   <label class="plan-title">任务名称<input v-model.trim="draft.title" maxlength="40" required/></label>
   <div class="pair core">
    <label>任务类型<select v-model="draft.kind"><option value="summary">值班汇总</option><option value="reminder">自定义提醒</option></select></label>
    <label>执行周期<select v-model="draft.freq" @change="cycleChanged"><option v-for="(v,k) in cycles" :key="k" :value="k">{{v}}</option></select></label>
   </div>
   <div v-if="draft.freq==='weekly'" class="week" aria-label="每周执行日">
    <label v-for="(v,i) in week" :key="v"><input type="checkbox" v-model="daysChosen" :value="i+1"/>周{{v}}</label>
   </div>
   <label v-if="draft.freq==='monthly'" class="opt"><input type="checkbox" v-model="draft.endMonth"/>每月最后一天</label>
   <div class="pair time">
    <label v-if="draft.freq==='monthly'&&!draft.endMonth">每月几日<input type="number" v-model.number="draft.monthday" required min="1" max="31"/></label>
    <label v-if="draft.freq==='once'">执行日期<input type="date" v-model="draft.atDate" required/></label>
    <label>执行时间<input type="time" v-model="draft.time" required/></label>
   </div>
   <details v-if="draft.freq!=='once'" :open="!!draft.startDate||!!draft.stopDate">
    <summary>执行范围{{runWindow(draft)}}</summary>
    <div class="pair"><label>开始日期<input type="date" v-model="draft.startDate"/></label>
     <label>结束日期（含）<input type="date" v-model="draft.stopDate" :min="draft.startDate"/></label></div>
   </details>
   <div class="pair" v-for="(_,i) in draft.extraTimes" :key="i"><label>时刻 {{i+2}}<input type="time" required v-model="draft.extraTimes[i]"/></label><button type="button" @click="draft.extraTimes.splice(i,1)">移除时刻</button></div>
   <button v-if="draft.freq!=='once'&&draft.extraTimes.length<11" type="button" @click="draft.extraTimes.push('')">增加执行时刻</button>
   <small v-if="draft.freq==='monthly'&&!draft.endMonth">当月没有该日期时，在当月最后一天执行。</small>
   <template v-if="draft.kind==='summary'">
    <label>数据范围<select v-model="draft.basis"><option value="demo">截至演示回放日</option><option value="calendar">上一个完整周期</option></select></label>
    <label>汇总周期<select v-model="draft.span"><option v-for="(t,k) in ranges" :value="k" :key="k">{{t}}</option></select></label>
    <div class="options"><label v-for="(name,key) in parts" :key="key"><input type="checkbox" :value="key" v-model="draft.topics"/>{{name}}</label></div>
   </template>
   <details :open="draft.kind!=='summary'||!!draft.note"><summary v-if="draft.kind==='summary'">添加附言（选填）</summary><summary v-else>提醒内容</summary>
   <label>{{draft.kind==='summary'?'附言（选填）':'提醒内容'}}<textarea v-model.trim="draft.note" maxlength="160" rows="2" placeholder="例：交班前复查待核实告警"/></label></details>
   <label class="target">应用内接收人<select v-model="draft.recipient"><option v-for="(name,k) in people" :key="k" :value="k">{{name}}</option></select></label>
   <label>提醒方式<select v-model="draft.channel" @change="addr='';allow=false"><option v-for="(name,key) in labels" :key="key" :value="key">{{key==='app'?name:'应用内 + '+name}}</option></select></label>
   <template v-if="external">
    <label>{{labels[draft.channel]}}接收账号<input :type="draft.channel==='email'?'email':'text'" :required="!previous" :placeholder="previous?'留空沿用 '+previous:draft.channel==='email'?'填写自己的邮箱':draft.channel==='qq'?'5 至 12 位 QQ 号':'填写已绑定的微信号'" v-model.trim="addr" maxlength="225" autocomplete="off" @input="allow=false"/></label>
    <p>完整账号只保留在本机服务内存中，重启后需重新绑定。请勿填写密码或验证码。</p>
    <label v-if="feed?.linked&&old?.verified&&previous&&!addr" class="opt"><input type="checkbox" v-model="allow"/>授权定时向本站配置的网关转交账号与提醒正文</label>
    <p class="alert" v-else>{{feed?.linked?'保存后请在任务列表完成本人验证。':'未接入网关，仅应用内提醒。'}}</p>
   </template>
   <div v-if="sensitive(draft.title+draft.note)" class="alert">请勿添加联系方式。<button type="button" @click="draft.title=mask(draft.title);draft.note=mask(draft.note)">一键遮盖</button></div>
   <div class="sticky"><small>{{schedule(draft)}} · {{people[draft.recipient]}}</small><button class="primary" :disabled="!canChange">核对任务</button></div>
  </form>
  <template v-else-if="tab==='review'">
   <h3>核对{{old?'修改':'新任务'}}</h3>
   <section>
    <div v-if="old" class="soft"><b>本次变更</b><div v-for="k in changeFields" :key="k">{{fields[k]}} · {{fieldValue(old,k)}} → {{fieldValue(draft,k)}}</div><div v-if="!changeFields.length">保留原计划</div></div>
    <b>{{draft.title}}</b><div>{{schedule(draft)}} · {{site.zone}}{{runWindow(draft)}}</div>
    <details v-if="draft.freq!=='once'&&calendar.length"><summary>未来七天执行日历 · {{calendar.length}} 次</summary>
     <p>{{calendar.join('、')}}</p></details>
    <div v-if="draft.kind==='summary'">{{draft.basis==='demo'?'截至演示回放日':'上一个完整周期'}} · 包含 {{draft.topics.map(t=>parts[t]).join('、')}}
      <p v-if="draft.topics.length<4">排除 {{excludedLabels}}</p></div>
    <div v-if="reportDates">首次统计 {{reportDates}}</div>
    <p>下次执行 {{preview.join('、')}}<br/><span v-if="draft.freq==='once'&&preview.length">距现在约 {{delayMinutes}} 分钟 · </span>{{draft.freq==='once'?'只执行一次，完成后自动结束':'未来 7 天共 '+countSeven+' 次'}}</p>
    <div v-if="draft.note">{{draft.note}}</div>
    <div>应用内 · {{people[draft.recipient||'all']}}{{external?' + '+labels[draft.channel]+' '+(addr?addr.slice(0,1)+'•••'+addr.slice(-2):previous):''}}</div>
    <p v-if="external">{{allow&&feed?.linked?'定时执行时会转交给本机网关，请确认已绑定本人账号。':'仅应用内，未开启外发。'}}</p>
    <p v-if="old&&!old.enabled&&!old.done">修改后仍为暂停状态。</p>
   </section>
   <p>只生成提醒。不会确认告警、写入遥测或提交交易。</p>
   <div class="row sticky"><button @click="cancel" :disabled="busy">返回修改</button><button class="primary" @click="post(old?'edit':'add',old?.id)" :disabled="!canChange">确认保存任务</button></div>
  </template>
 </div>
</dialog>
</template>
<style scoped>
.planner{margin:auto;background:white;box-sizing:border-box;width:min(570px,96vw);max-width:96vw;max-height:91dvh;overflow:auto;border-radius:16px;overscroll-behavior:contain;border:1px solid var(--stroke);color:var(--ink);font-size:15px;padding:0;line-height:1.6}
.planner::backdrop{background:#0a263d78}
.planner header,.row,.planner button,.planner strong,.switcher,.planner .options label,.planner label.opt{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.planner header,.between{justify-content:space-between}
.planner header{position:sticky;top:0;background:white;z-index:3;padding:15px 20px;border-bottom:1px solid var(--stroke);height:auto}
.planner header div{flex:1}
.planner strong{font-size:18px}
.planner small,.planner p{font-size:13px;color:var(--dim)}
.planner p{margin:0}
.planner .content,.planner form,.planner section,.confirm,.planner label{display:grid;grid-template-columns:minmax(0,1fr);gap:12px}
.planner .content{padding:18px 20px 24px}
.planner section,.confirm{background:#fff;border:1px solid var(--stroke);border-radius:12px;padding:14px;gap:7px;margin:0}
.planner .confirm{border-color:#db9746}
.planner label{font-size:14px;color:var(--ink);gap:5px}
.planner .switcher{background:#f1f5f8;padding:4px;border-radius:10px;flex-wrap:nowrap}
.planner button{background:#f0f6f8;color:var(--sh);border:0;border-radius:8px;min-height:40px;font-size:14px;padding:7px 12px;justify-content:center;font-weight:600}
.planner button:hover:enabled{filter:brightness(.95)}
.planner button.primary{color:white;background:var(--sh)}
.planner button.danger{background:#fff4ed;color:#9c431c}
.planner .switcher button{flex:1;background:none;color:var(--dim);padding:6px;gap:5px}
.planner .switcher button[aria-pressed=true]{background:white;color:var(--sh);box-shadow:0 1px 3px #00183214}
.planner input:not([type=checkbox]),.planner select,.planner textarea{width:100%;border:1px solid #c2d2dc;background:white;color:var(--ink);border-radius:8px;font:inherit;font-size:16px;padding:8px;min-height:44px}
.planner input[type=checkbox]{width:17px;height:17px;accent-color:var(--sh)}
.planner .alert,.planner .soft,.tag{background:#fff5ea;color:#894915;border-radius:8px;padding:9px 12px}
.planner .soft,.planner .tag{background:var(--wash);color:var(--sh)}
.planner .tag{padding:3px 8px;font-weight:600}
.planner .presets,.pair,.options{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:9px}
.planner .presets button{flex-direction:column;align-items:start;padding:13px;gap:4px;background:var(--wash);text-align:left}
.planner .presets span{font-size:17px}
.planner .kicker{font-weight:600}
.planner .pair,.planner .options{grid-template-columns:repeat(2,minmax(0,1fr))}
.planner .options label{min-height:38px}
.planner .empty{padding:28px 10px;justify-items:center}
.planner .message{font-size:14px;line-height:1.8;white-space:pre-wrap}
@media(max-width:500px){.planner .content,.planner header{padding:12px}.planner button{min-height:44px;padding:6px 9px}.planner .presets button{padding:10px 7px}.planner .presets small{font-size:12px}.planner .row{gap:6px}.planner section{padding:10px}.planner .switcher svg{display:none}}
@media(max-height:430px){.planner header{position:static}.planner{max-height:97dvh}}
.planner .sticky{position:sticky;bottom:0;background:#fff;z-index:2;display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:6px;padding:8px 0;border-top:1px solid var(--stroke)}
.planner .sticky small{flex:1;min-width:72px;overflow-wrap:anywhere}
.planner .week{display:grid;grid-template-columns:repeat(auto-fit,minmax(55px,1fr));gap:4px}
.planner .week label{display:flex;align-items:center;justify-content:center;min-height:42px;gap:3px}
.planner :is(input,select,textarea){min-width:0;scroll-margin-block:85px}
.planner summary{cursor:pointer;min-height:40px}
.planner .content{overflow-wrap:anywhere}
.planner .content>*{min-width:0}
.planner form label{margin:0;min-width:0}
.planner form details{padding:0}
.planner .sticky small{max-height:4.5em;overflow:auto}
.planner form summary{font-size:14px;color:var(--sh);padding:6px 0}
.planner .content{scroll-padding-top:72px;scroll-padding-bottom:64px}
@media(max-height:480px){
 .planner header{padding:5px 12px;position:sticky;top:0}.planner header strong{font-size:15px}.planner header div{display:flex;align-items:center;gap:12px}.planner header small{font-size:12px}
 .planner .content,.planner form{gap:8px}.planner .content{padding:10px 12px}.planner section{padding:9px;gap:4px}
}
@media(max-height:480px){
 .planner header small{max-width:47vw;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
 .planner .content{padding-top:4px}
 .planner form{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px 10px}
 .planner form>*{grid-column:1/-1}
 .planner .pair.core,.planner .pair.time{display:contents}
 .planner .pair.core label,.planner .pair.time label,.planner form .target{grid-column:auto;order:-2}
 .planner .pair.core label:first-child{order:-1}
 .planner form>.row:first-child{order:-1}
 .planner .content:has(form) > .soft{display:none}
 .planner form .time label{min-width:0}
 .planner form label{font-size:13px;gap:2px}
 .planner :is(input,select){font-size:16px;min-height:40px}
 .planner .sticky{padding:3px 0}
}
</style>
