<!--
  SPDX-FileCopyrightText: 2026 object not found
  SPDX-License-Identifier: MIT
-->

<script setup lang="ts">
import {computed,nextTick,onMounted,onBeforeUnmount,ref,shallowRef,watch} from 'vue'
import {mask,people,type Feed} from './shift/planner'
import {actionName,team,type Journal} from './shift/analysis'
const deskLabel='〔值班控制台 · 演示〕'
const noteLimit=300-deskLabel.length
import {Plus,Search,ArrowUpRight,Upload} from 'lucide-vue-next'
import {activeIncident,ageLabel,api,ApiError,readApi,message,num,stamp,ruleName,unitName,type Device,type Sample,type Incident,type Audit,type Station} from './api'
import {alarmHint,alarmQuery,inputError,parseReceipt,readingText,recoveryChanged,sampleRow,type AlarmSearch,type BatchReceipt,kinds,ledgerPage,type LedgerState,prepareUpload,receiptText,rowSelection,searchKey,type UploadPreview} from './operations'
const props=defineProps<{station:Station;tab:string;ledger:Map<number,LedgerState>;devices:Device[];incidents:Incident[];incidentCounts?:{pending:number;active:number;total:number};writable:boolean;offline?:boolean}>()
const emit=defineEmits<{change:[];view:[code:string];reconnect:[];source:[key:string]}>()
const path='/api/stations/'+props.station.id
const latest=shallowRef(new Map<string,Sample>()),activity=shallowRef<Audit[]>([])
const saved=props.ledger.get(props.station.id)
function saveState(part:Partial<LedgerState>){
  props.ledger.set(props.station.id,{search:'',page:0,...props.ledger.get(props.station.id),...part})
}
const table=ref<HTMLTableElement>()
const search=ref(saved?.search??''),issue=ref(''),pending=ref(false),editor=ref<HTMLDialogElement>(),editorError=ref('')
const mode=ref<'new'|'upload'|'ack'>('new'),note=ref(''),record=shallowRef<Incident>()
const device=ref({code:'',name:'',kind:'ESS'}),text=ref(''),success=ref('')
const target=shallowRef<Device>(),preview=shallowRef<UploadPreview>(),checked=ref(false)
const source=ref<HTMLTextAreaElement>(),errorBox=ref<HTMLElement>(),sampleDevice=ref(''),errorRow=ref(0)
const discard=ref<HTMLDialogElement>(),noteInput=ref<HTMLTextAreaElement>()
const conflict=ref(false),copyStatus=ref(''),latestAck=shallowRef<Incident>()
const actions:Record<string,string>={STATION_CREATE:'登记电站',DEVICE_CREATE:'登记设备',TELEMETRY_INGEST:'接收遥测',TELEMETRY_BATCH:'手动录入遥测',INCIDENT_ACK:'确认告警',DEMO_DAY:'生成演示日',MARKET_SAVE:'保存申报',MARKET_CONFIRM:'确认申报',MARKET_SETTLE:'模拟结算'}
const now=ref(Date.now()),synced=ref(0)
const created=ref(props.devices.find(d=>d.code===saved?.createdCode))
const prior=ref(saved?.prior)
const registration=shallowRef<Device>(),verifyingDevice=ref(false)
const registrationMatch=computed(()=>registration.value?.name===device.value.name.trim()&&registration.value.kind===device.value.kind)
const fieldError=ref(''),formBody=ref<HTMLElement>()
const sample=ref(false),query=ref(''),batchId=ref(''),awaitingReceipt=ref(false)
const example=ref(''),batchUncertain=ref(false)
const pendingBatches=ref(saved?.batches??[])
const filtered=computed(()=>!!query.value.trim())
const firstVisible=ref(1),lastVisible=ref(1),targetList=ref<HTMLElement>()
const checkedTargets=computed(()=>{
  if(!preview.value)return []
  const term=query.value.trim().toLowerCase()
  const active=new Map<string,Set<string>>()
  for(const i of props.incidents.filter(activeIncident)){
    if(!active.has(i.deviceCode))active.set(i.deviceCode,new Set())
    active.get(i.deviceCode)!.add(i.rule)
  }
  const readings=new Map<string,{time:number;value:string;hint:string}[]>()
  for(const row of preview.value.rows){
    const code=row.deviceCode!
    if(!readings.has(code))readings.set(code,[])
    const hint=alarmHint(row,active.get(code)??new Set(),latest.value.get(code)?.ts,!!synced.value)
    readings.get(code)!.push({time:row.ts!,value:readingText(row),hint})
  }
  return preview.value.targets.filter(t=>searchKey(t.device).includes(term)).map(t=>({
    ...t,values:readings.get(t.device.code)!
  }))
})
const size=100
const indexed=computed(()=>props.devices.map(device=>({device,key:searchKey(device)})))
const matches=computed(()=>{
  const term=search.value.trim().toLowerCase()
  return term?indexed.value.filter(row=>row.key.includes(term)):indexed.value
})
const page=ref(ledgerPage(saved,matches.value,size))
function remember(returnTo?:number){
  saveState({search:search.value,page:page.value,returnTo,prior:prior.value,createdCode:created.value?.code})
}
async function locateCreated(){
  if(!created.value)return
  const at=anchor?.row.querySelector<HTMLButtonElement>('[data-view-id]')?.dataset.viewId
  prior.value={search:search.value,page:page.value,returnTo:at?Number(at):visible.value[0]?.id}
  search.value=created.value.code
  await nextTick()
  page.value=Math.max(0,Math.floor(matches.value.findIndex(x=>x.device.id===created.value?.id)/size))
  await nextTick()
  focusRow(created.value.id)
}
async function restoreSearch(){
  if(!prior.value)return
  const original=prior.value
  prior.value=undefined
  search.value=original.search
  await nextTick()
  page.value=ledgerPage(original,matches.value,size)
  remember()
  await nextTick()
  if(original.returnTo!=null)focusRow(original.returnTo)
}
function view(device:Device){
  remember(device.id)
  emit('view',device.code)
}
watch(search,()=>{page.value=0})
watch([search,page],()=>remember())
watch(matches,items=>{if(page.value*size>=items.length)page.value=Math.max(0,Math.ceil(items.length/size)-1)})
const start=computed(()=>page.value*size)
const end=computed(()=>Math.min(start.value+size,matches.value.length))
const visible=computed(()=>matches.value.slice(start.value,end.value).map(({device})=>({
  ...device,s:latest.value.get(device.code)
})))
const blankSearch=():AlarmSearch=>({filter:'all',deviceCode:'',from:'',to:'',page:1})
const alarm=ref<AlarmSearch>(saved?.alarms?{...saved.alarms}:blankSearch())
const filters=ref({...alarm.value})
const pageSize=30
type IncidentPage={items:Incident[];total:number;pending:number;active:number;maxId:number;latestId:number}
const resultPage=shallowRef<IncidentPage>(),readingPage=ref(false)
const list=computed(()=>(resultPage.value?.items??[]).map(i=>i.id===latestAck.value?.id&&!i.ackMs?latestAck.value:i))
const pageCount=computed(()=>Math.max(1,Math.ceil((resultPage.value?.total??0)/pageSize)))
const jumpPage=ref(alarm.value.page),directId=ref(''),filterError=ref(''),refreshNote=ref('')
const advancedOpen=ref(!!(alarm.value.deviceCode||alarm.value.from||alarm.value.to))
const selectedOutside=computed(()=>alarm.value.current&&!list.value.some(i=>i.id===alarm.value.current))
function rememberAlarm(id?:number){
  alarm.value.current=id
  saveState({alarms:{...alarm.value}})
}
async function listIncidents(selection:AlarmSearch,freeze=false,refreshed=false):Promise<void>{
  if(disposed)return
  filterError.value=''
  let args:string
  try{args=alarmQuery(selection,pageSize)}
  catch(e){filterError.value=(e as Error).message;return}
  request?.abort()
  request=new AbortController()
  const {signal}=request
  readingPage.value=true
  issue.value='';refreshNote.value=''
  if(freeze&&resultPage.value?.maxId!=null)args+='&maxId='+resultPage.value.maxId
  try{
    const data=await readApi<IncidentPage>(path+'/incidents/page?'+args,signal)
    if(signal.aborted)return
    const last=Math.max(1,Math.ceil(data.total/pageSize))
    if(selection.page>last)return listIncidents({...selection,page:last},freeze,refreshed)
    resultPage.value=data
    alarm.value={...selection}
    filters.value={...selection}
    saveState({alarms:{...selection}})
    jumpPage.value=selection.page
    if(refreshed){
      const row=data.items.find(i=>i.id===selection.current)
      refreshNote.value=row?'#'+row.id+' · '+(row.ackMs?'已确认':'待确认')+' · '+(row.historical?'历史补报':row.recoveredMs?'已恢复':'未恢复')
        :selection.current?'#'+selection.current+' 已不在本页，可查看原告警。':'已刷新，保留原筛选。'
    }
    await nextTick()
    const target=document.getElementById('incident-'+selection.current)
    if(refreshed&&target&&!editor.value?.open)target.scrollIntoView({block:'nearest'})
  }catch(e){
    if(signal.aborted)return
    issue.value=message(e)+(resultPage.value?'。仍显示上次读取结果。':'')
    filters.value={...alarm.value}
  }finally{if(!signal.aborted)readingPage.value=false}
}
function applyFilters(){void listIncidents({...filters.value,current:undefined,page:1})}
function changePage(n:number){
  if(!Number.isInteger(n)||n<1||n>pageCount.value)return
  void listIncidents({...alarm.value,page:n,current:undefined},true)
}
function lookup(){
  if(!/^[1-9]\d*$/.test(directId.value)){filterError.value='请输入正整数告警编号。';return}
  filterError.value=''
  void inspect(directId.value)
}
const incidentIndex=computed(()=>new Map(props.incidents.map(i=>[String(i.id),i])))
const dutyAvailable=!!document.querySelector('meta[name="onf-duty"]')
const shiftLog=shallowRef<Journal>(),scheduleLog=shallowRef<Feed>(),queryLog=ref(''),onlyShift=ref(false)
const logFailure=ref(false)
const chronology=computed(()=>{
 const recurring:Record<string,string>={add:'新建',edit:'编辑',restore:'恢复',toggle:'切换启停',remove:'删除'}
 const business=activity.value.map(a=>({at:a.ts,kind:'站内操作',source:'audit-'+a.id,by:a.who,action:actions[a.action]||a.action,detail:mask(a.detail||'')}))
 const events=(shiftLog.value?.entries||[]).map(e=>({at:e.at,kind:'值班协作',source:e.taskId?'record-'+e.taskId:'reports',by:team[e.profile||'desk'],action:actionName[e.type],detail:(e.taskId?'#'+e.taskId+' · ':'')+e.code+' · '+mask(e.text)}))
 const plans=(scheduleLog.value?.history||[]).map(e=>({at:e.at,kind:'定时任务',source:'plans',by:people[e.by],action:recurring[e.op]||e.op,detail:mask(e.title)}))
 const stamp=(ms:number)=>new Date(ms).toLocaleString('sv-SE',{timeZone:props.station.zone,hour12:false})
 const now=stamp(Date.now())
 const term=queryLog.value.trim().toLowerCase()
 return [...business,...events,...plans].filter(r=>{
  const local=stamp(r.at)
  if(onlyShift.value&&(local.slice(0,10)!==now.slice(0,10)||Math.floor(+local.slice(11,13)/8)!==Math.floor(+now.slice(11,13)/8)))return false
  if(/^#\d+$/.test(term))return r.detail.startsWith(term+' · ')
  return [r.kind,r.by,r.action,r.detail,local].join(' ').toLowerCase().includes(term)
 }).sort((a,b)=>b.at-a.at)
})
async function shiftSources(signal:AbortSignal){
 const part=async <T,>(base:string):Promise<T>=>{
  const res=await fetch('/'+base+'/'+props.station.id,{signal,headers:{'X-ONF-Energy':'1','X-ONF-Profile':'desk'},cache:'no-store'})
  if(!res.ok)throw Error()
  return res.json()
 }
 try{
  const [book,rules]=await Promise.all([part<{book:Journal}>('shift'),part<Feed>('reminders')])
  if(!signal.aborted){shiftLog.value=book.book;scheduleLog.value=rules;logFailure.value=false}
 }catch{if(!signal.aborted){logFailure.value=true;shiftLog.value=undefined;scheduleLog.value=undefined}}
}
function openSource(key:string){
 if(key.startsWith('audit-')){
  const row=document.getElementById(key)
  row?.focus()
  row?.scrollIntoView({block:'center'})
 }else emit('source',key)
}
const audits=computed(()=>activity.value.map(a=>({
  ...a,batch:a.action==='TELEMETRY_BATCH'?parseReceipt(a.detail):undefined,
  incident:a.action==='INCIDENT_ACK'?incidentIndex.value.get(a.detail):undefined
})))
const when=(v:number)=>stamp(v,props.station.zone)
const original=shallowRef<Incident>(),detailDialog=ref<HTMLDialogElement>(),detailError=ref('')
let disposed=false
let request:AbortController|undefined,detailRequest:AbortController|undefined
async function read(){
  if(disposed)return
  if(props.tab==='incidents')return listIncidents(alarm.value)
  request?.abort()
  request=new AbortController()
  const {signal}=request
  issue.value=''
  try{
    if(props.tab==='devices'){
      synced.value=0
      const samples=await readApi<Sample[]>(path+'/telemetry/latest',signal)
      if(!signal.aborted){
        latest.value=new Map(samples.map(s=>[s.deviceCode,s]))
        synced.value=Date.now()
        updateClock()
      }
    }
    if(props.tab==='activity'){
      const records=await readApi<Audit[]>(path+'/activity',signal)
      if(!signal.aborted)activity.value=records
      if(dutyAvailable&&!signal.aborted)await shiftSources(signal)
    }
  }catch(e){if(!signal.aborted)issue.value=message(e)}
}
watch(()=>props.devices,()=>{
  if(props.tab==='devices'){
    const state=props.ledger.get(props.station.id)
    created.value=props.devices.find(d=>d.code===state?.createdCode)
    prior.value=state?.prior
    void read()
  }
})
watch(()=>props.writable,allowed=>{if(!allowed)checked.value=false})
watch(()=>props.incidents,()=>{
  if(props.tab==='incidents')void listIncidents(alarm.value,false,true)
  if(props.tab==='activity')void read()
})
const batchDetails=ref<Record<string,BatchReceipt>>({})
const batchError=ref<Record<string,string>>({})
const batchBusy=ref<Record<string,boolean>>({})
async function readBatch(id:string){
  if(batchBusy.value[id]||batchDetails.value[id])return
  batchBusy.value[id]=true;batchError.value[id]=''
  try{
    const receipt=await api<BatchReceipt>(path+'/telemetry/receipts/'+encodeURIComponent(id))
    if(receipt.batchId!==id)throw Error()
    batchDetails.value[id]=receipt
  }catch(e){batchError.value[id]=message(e)}
  finally{batchBusy.value[id]=false}
}
async function inspect(id:string){
  detailRequest?.abort()
  detailRequest=new AbortController()
  const {signal}=detailRequest
  detailError.value=''
  original.value=undefined
  detailDialog.value?.showModal()
  try{
    const item=await readApi<Incident>(path+'/incidents/'+encodeURIComponent(id),signal)
    if(!signal.aborted){
      original.value=item
      if(props.tab==='incidents')rememberAlarm(item.id)
    }
  }catch(e){
    if(!signal.aborted)detailError.value=message(e)
  }
}
function show(m:typeof mode.value,incident?:Incident,pinned?:Device){
  editorError.value='';fieldError.value='';success.value='';mode.value=m;record.value=incident;note.value=''
  sample.value=false;example.value='';batchId.value='';awaitingReceipt.value=false;batchUncertain.value=false
  verifyingDevice.value=false;registration.value=undefined
  if(incident)rememberAlarm(incident.id)
  conflict.value=false;copyStatus.value='';detailError.value=''
  if(m==='new')device.value={code:'',name:'',kind:'ESS'}
  if(m==='upload'){
    target.value=pinned
    text.value='';sampleDevice.value=pinned?.code||''
    preview.value=undefined;checked.value=false;errorRow.value=0
  }
  void nextTick(()=>{editor.value?.showModal();formBody.value?.scrollTo(0,0)})
}
function loadExample(){
  if(!sampleDevice.value||text.value.trim())return
  const d=props.devices.find(d=>d.code===sampleDevice.value)
  if(!d)return
  sample.value=true
  text.value=example.value=JSON.stringify([sampleRow(d,Date.now())],null,2)
  editorError.value='';errorRow.value=0
  source.value?.focus()
}
function editSource(){
  batchId.value='';checked.value=false;editorError.value='';errorRow.value=0
  if(!text.value.trim())sample.value=false
}
function selectError(){
  const area=source.value
  if(!area)return
  const range=rowSelection(text.value,errorRow.value)
  if(range){
    // 压缩成一行的 JSON 在窄屏会折成很多行。按相同宽度测量前缀，保留原文和撤销记录。
    const probe=area.cloneNode() as HTMLTextAreaElement
    probe.removeAttribute('name')
    probe.removeAttribute('placeholder')
    probe.setAttribute('aria-hidden','true')
    probe.value=area.value.slice(0,range[0])
    Object.assign(probe.style,{
      position:'absolute',visibility:'hidden',height:'0',width:area.offsetWidth+'px',
      overflowY:area.scrollHeight>area.clientHeight?'scroll':'hidden'
    })
    area.after(probe)
    const offset=probe.scrollHeight
    probe.remove()
    area.focus({preventScroll:true})
    area.setSelectionRange(...range)
    area.scrollTop=Math.max(0,offset-parseFloat(getComputedStyle(area).lineHeight)*1.75)
  }
}
async function backToInput(error=''){
  preview.value=undefined;checked.value=false;editorError.value=error
  errorRow.value=Number(/^第 (\d+) 条/.exec(error)?.[1]||0)
  await nextTick()
  if(errorRow.value)selectError()
  else source.value?.focus({preventScroll:true})
  if(error)errorBox.value?.scrollIntoView({block:'nearest'})
}
const draftName=computed(()=>mode.value==='upload'?'遥测记录':mode.value==='new'?'设备信息':'处置记录')
function hasDraft(){
  if(!editor.value?.open||success.value||registrationMatch.value)return false
  if(mode.value==='upload')return !!text.value.trim()&&(!sample.value||example.value!==text.value)
  if(mode.value==='ack')return !!note.value
  return !!(device.value.code||device.value.name||device.value.kind!=='ESS')
}
function finish(refresh=true){
  if(batchUncertain.value&&batchId.value){
    pendingBatches.value=props.ledger.get(props.station.id)?.batches??[]
  }
  discard.value?.close()
  editor.value?.close()
  detailRequest?.abort()
  preview.value=undefined;text.value='';note.value=''
  if(refresh&&(success.value||conflict.value||registration.value))emit('change')
}
function closeEditor(){
  if(pending.value)return
  if(hasDraft())discard.value?.showModal()
  else finish()
}
// 浏览器前进、后退需同步决定是否保留当前路由。
function allowLeave(){
  if(!editor.value?.open)return true
  if(pending.value)return false
  if(hasDraft()&&!window.confirm(exitMessage.value+' 确定离开？选择“取消”继续核对。'))return false
  finish(false)
  return true
}
defineExpose({allowLeave,reviewAlert:(incident:Incident)=>{
  if(props.tab==='incidents'&&props.writable&&!props.offline&&props.incidents.includes(incident)&&!incident.ackMs)show('ack',incident)
}})
const exitMessage=computed(()=>{
  if(mode.value==='upload'&&batchUncertain.value)return '批号 '+batchId.value+' 可能已写入。本站会话保留批号，可稍后回查。离开会清除原文。'
  if(mode.value==='new'&&verifyingDevice.value)return '登记结果待核实，离开会清除本次填写的信息。'
  if(mode.value==='ack'&&conflict.value)return record.value?.ackMs?'将清除本地草稿，已保存的处置保持不变。':'处置结果尚未核实，离开会清除本地草稿。'
  if(sample.value)return '修改仅用于预演，离开会清除原文。'
  return draftName.value+'尚未提交，放弃后无法恢复。'
})
function protectDraft(e:BeforeUnloadEvent){
  if(hasDraft()||pending.value){e.preventDefault();e.returnValue=true}
}
async function readAck(){
  const item=record.value
  if(!item)return
  detailRequest?.abort()
  detailRequest=new AbortController()
  const {signal}=detailRequest
  detailError.value=''
  try{
    const current=await readApi<Incident>(path+'/incidents/'+item.id,signal)
    if(signal.aborted)return
    if(current.ackMs){latestAck.value=current;record.value=current}
    else if(recoveryChanged(item,current))reviewState(current)
    else{
      record.value=current;conflict.value=false
      editorError.value='尚未查到已保存的处置，草稿已保留。请重新核对后再提交。'
    }
  }catch(e){if(!signal.aborted)detailError.value=message(e)}
}
async function copyDraft(){
  const raw=mode.value==='upload'?text.value:note.value
  const area=mode.value==='upload'?source.value:noteInput.value
  try{
    await navigator.clipboard.writeText(raw)
    copyStatus.value='已复制'+(mode.value==='upload'?'原文':'我的草稿')
  }catch{
    if(!area?.isConnected){copyStatus.value='复制失败，请返回修改后手动复制。';return}
    area.focus();area.select()
    copyStatus.value='已选中草稿，请手动复制。'
  }
}
function reviewState(current:Incident){
  record.value=current
  latestAck.value=current
  conflict.value=false
  editorError.value='告警状态已变，已保留草稿。请重新核对恢复时间，再确认。'
  void nextTick(()=>formBody.value?.scrollTo(0,0))
}
async function invalidField(name:string,reason:string){
  fieldError.value=name
  editorError.value=reason
  await nextTick()
  const input=formBody.value?.querySelector<HTMLElement>('[name="'+name+'"]')
  input?.focus({preventScroll:true})
  input?.closest('label')?.scrollIntoView({block:'nearest'})
}
function result(receipt:Pick<BatchReceipt,'accepted'|'duplicates'>){
  resolveBatch()
  awaitingReceipt.value=false
  editorError.value=''
  success.value='新增 '+receipt.accepted+' 条，跳过重复 '+receipt.duplicates+' 条。'
}
function resolveBatch(){
  batchUncertain.value=false
  pendingBatches.value=pendingBatches.value.filter(id=>id!==batchId.value)
  saveState({batches:pendingBatches.value})
}
function holdBatch(){
  batchUncertain.value=true
  if(!pendingBatches.value.includes(batchId.value)){
    saveState({batches:[...pendingBatches.value,batchId.value]})
  }
}
async function checkStored(id:string){
  await readBatch(id)
  if(disposed||!batchDetails.value[id])return
  pendingBatches.value=pendingBatches.value.filter(v=>v!==id)
  saveState({batches:pendingBatches.value})
  void read()
}
async function verifyBatch(){
  awaitingReceipt.value=true
  editorError.value=''
  try{
    const receipt=await api<BatchReceipt>(path+'/telemetry/receipts/'+batchId.value)
    if(receipt.batchId!==batchId.value)throw Error('回执批号不符')
    result(receipt)
  }catch(e){
    if(e instanceof ApiError&&e.status===404){
      awaitingReceipt.value=false
      checked.value=false
      editorError.value='暂未查到回执，已保留原文和批号。请重新核对后重试。'
    }else{
      holdBatch()
      editorError.value='未能核实写入结果。请重查回执，勿另建批次。'
    }
  }
}
async function verifyRegistration(){
  verifyingDevice.value=true
  try{
    const items=await api<Device[]>(path+'/devices')
    registration.value=items.find(d=>d.code===device.value.code)
    if(!registration.value){
      verifyingDevice.value=false
      editorError.value='尚未查到该编码，已保留输入。请核对后再试。'
    }else{
      editorError.value=''
      if(registrationMatch.value)saveState({createdCode:device.value.code,prior:undefined})
    }
  }catch{editorError.value='登记结果待核实。已保留输入，请先查询登记。'}
}
function changeRegistration(){
  verifyingDevice.value=false;registration.value=undefined;editorError.value=''
}
async function submit(explicit=false){
  if(pending.value||success.value||conflict.value)return
  if(!props.writable&&!awaitingReceipt.value&&!verifyingDevice.value&&!sample.value)return
  if(mode.value==='upload'&&preview.value&&(!explicit||sample.value||(!awaitingReceipt.value&&filtered.value)))return
  editorError.value='';fieldError.value=''
  if(mode.value==='upload'&&!preview.value){
    try{
      query.value=''
      preview.value=prepareUpload(text.value,props.devices,target.value)
      checked.value=false
      await nextTick()
      formBody.value?.scrollTo(0,0)
      updateRange()
    }catch(error){await backToInput((error as Error).message)}
    return
  }
  if(mode.value==='new'){
    const {code,name}=device.value
    const reason=inputError(code,'设备编码',64)
    if(reason)return invalidField('code',reason)
    if(!/^[A-Z0-9][A-Z0-9._:-]*$/.test(code))return invalidField('code','请核对设备编码格式。')
    const title=inputError(name,'显示名称',100)
    if(title)return invalidField('name',title)
  }
  if(mode.value==='ack'){
    const reason=mask(note.value)!==note.value?'请先遮盖联系方式。':inputError(note.value,'处置记录',noteLimit)
    if(reason)return invalidField('note',reason)
  }
  pending.value=true
  let sendingAck=false
  try{
    if(mode.value==='new'){
      if(verifyingDevice.value){await verifyRegistration();return}
      const item=await api<Device>(path+'/devices','POST',{...device.value,name:device.value.name.trim()})
      saveState({search:search.value,page:page.value,createdCode:item.code,prior:undefined})
    }
    if(mode.value==='ack'){
      const item=record.value!
      const url=path+'/incidents/'+item.id
      const current=await api<Incident>(url)
      if(current.ackMs){
        latestAck.value=current;record.value=current;conflict.value=true
        await nextTick()
        formBody.value?.scrollTo(0,0)
        return
      }
      if(recoveryChanged(item,current)){reviewState(current);return}
      if(!props.writable)return
      sendingAck=true
      await api(url+'/ack','POST',{note:deskLabel+note.value.trim(),expectedRecoveredMs:item.recoveredMs??0})
    }
    if(mode.value==='upload'){
      if(sample.value)return
      if(awaitingReceipt.value){await verifyBatch();return}
      const batch=preview.value
      if(!batch||!checked.value)return
      if(!batchId.value)batchId.value=crypto.randomUUID()
      const receipt=await api<BatchReceipt>(path+'/telemetry?batchId='+batchId.value,'POST',batch.rows)
      result(receipt)
      return
    }
    finish(false);emit('change')
  }catch(e){
    if(mode.value==='upload'){
      if(e instanceof ApiError&&e.status===409){
        await verifyBatch()
        if(!success.value&&!awaitingReceipt.value){resolveBatch();await backToInput(message(e))}
      }else if(e instanceof ApiError&&e.status>=400&&e.status<500){
        await backToInput(message(e))
      }else{
        awaitingReceipt.value=true;holdBatch()
        editorError.value='未能核实写入结果。已保留原文和批号，请先查询回执。'
      }
    }else if(mode.value==='ack'&&sendingAck&&(!(e instanceof ApiError)||e.status===409||e.status>=500)){
      conflict.value=true
      await nextTick()
      formBody.value?.scrollTo(0,0)
      await readAck()
    }else if(mode.value==='new'&&(!(e instanceof ApiError)||e.status===409||e.status>=500)){
      await verifyRegistration()
      await nextTick()
      formBody.value?.scrollTo(0,0)
    }else editorError.value=message(e)
  }finally{pending.value=false}
}
let clock=0
function updateClock(){
  window.clearTimeout(clock)
  if(disposed||document.hidden)return
  now.value=Date.now()
  let next=now.value+60_000
  for(const row of latest.value.values()){
    const start=row.ts-30_000,expire=row.ts+900_001
    if(start>now.value)next=Math.min(next,start)
    else if(expire>now.value)next=Math.min(next,expire)
  }
  clock=window.setTimeout(updateClock,next-now.value)
}
// 列表变宽或变矮后，仍让同一台设备的同一条采样留在可读区中间。
let viewed:HTMLElement|undefined,rangeWidth=0,rangeHeight=0
function updateRange(){
  const ul=targetList.value
  if(!ul||ul.clientWidth!==rangeWidth||ul.clientHeight!==rangeHeight)return
  const {top,bottom}=ul.getBoundingClientRect()
  const visible=Array.from(ul.children).filter(el=>{
    const b=el.getBoundingClientRect()
    return b.bottom>top&&b.top<bottom
  })
  firstVisible.value=Number((visible[0] as HTMLElement)?.dataset.index)||0
  lastVisible.value=Number((visible.at(-1) as HTMLElement)?.dataset.index)||0
  viewed=undefined
  const center=(top+bottom)/2
  for(const group of visible){
    const head=group.querySelector('div')?.offsetHeight??0
    const y=center+head/2
    for(const row of group.querySelectorAll('p')){
      const box=row.getBoundingClientRect()
      if(box.top<=y&&box.bottom+5>=y){viewed=row;return}
    }
  }
}
const ranges=new ResizeObserver(()=>{
  const ul=targetList.value
  if(!ul)return
  rangeHeight=ul.clientHeight;rangeWidth=ul.clientWidth
  if(viewed?.isConnected&&ul.scrollTop>0){
    const head=viewed.parentElement?.querySelector('div')?.offsetHeight??0
    const rect=viewed.getBoundingClientRect()
    ul.scrollTop+=rect.top-ul.getBoundingClientRect().top-head-Math.max(0,(rangeHeight-head-rect.height)/2)
  }
  updateRange()
})
watch(targetList,el=>{ranges.disconnect();viewed=undefined;if(el)ranges.observe(el)})
watch(query,async()=>{checked.value=false;viewed=undefined;await nextTick();targetList.value?.scrollTo(0,0);updateRange()})
function focusRow(id:number){
  const button=table.value?.querySelector<HTMLButtonElement>('[data-view-id="'+id+'"]')
  button?.focus({preventScroll:true})
  button?.scrollIntoView({block:'center'})
}
// 在重排前按设备 ID 保存视野中部的行。侧栏展开时，宽一像素也可能切为卡片。
let anchor:{row:HTMLTableRowElement;offset:number}|undefined
let width=0
// 945px 容器断点两侧可能取整为同一个 clientWidth。
function tableWidth(){return table.value?.getBoundingClientRect().width??0}
function captureRow(){
  const body=table.value?.tBodies[0]
  if(!body||width!==tableWidth())return
  anchor=undefined
  if(window.scrollY<2||editor.value?.open)return
  const center=innerHeight/2
  const selected=document.activeElement?.closest('tr')
  for(const row of body.rows){
    const r=row.getBoundingClientRect()
    if(row===selected&&r.bottom>60&&r.top<innerHeight){
      anchor={row,offset:r.top}
      break
    }
    if(r.top<=center&&r.bottom>center)anchor={row,offset:r.top}
  }
}
const layout=new ResizeObserver(()=>{
  const el=table.value
  if(!el||width===tableWidth())return
  width=tableWidth()
  if(anchor?.row.isConnected&&!editor.value?.open){
    const r=anchor.row.getBoundingClientRect()
    const top=Math.max(62,Math.min(anchor.offset,innerHeight-r.height-8))
    window.scrollBy(0,r.top-top)
  }
  captureRow()
})
onMounted(()=>{
  window.addEventListener('beforeunload',protectDraft)
  void read()
  if(table.value){
    if(created.value)remember()
    layout.observe(table.value)
    document.addEventListener('visibilitychange',updateClock)
    window.addEventListener('focus',updateClock)
    window.addEventListener('scroll',captureRow,{passive:true})
    table.value.addEventListener('focusin',captureRow)
  }
  if(props.tab==='devices'&&saved?.returnTo!=null){
    remember()
    requestAnimationFrame(()=>focusRow(saved.returnTo!))
  }
})
onBeforeUnmount(()=>{
  window.removeEventListener('beforeunload',protectDraft)
  layout.disconnect();ranges.disconnect()
  window.removeEventListener('scroll',captureRow)
  document.removeEventListener('visibilitychange',updateClock)
  window.removeEventListener('focus',updateClock)
  window.clearTimeout(clock)
  disposed=true;request?.abort();detailRequest?.abort()
})
</script>
<template>
<section class="panel records">
  <p role="alert" v-if="issue">{{issue}}</p>
  <template v-if="tab==='devices'">
    <div class="bar">
      <label class="find"><Search :size="18"/><input v-model="search" name="search" aria-label="查找设备" placeholder="名称、编码或类型…" type="search" @input="prior=undefined"/></label>
      <div class="actions" v-if="writable">
        <button class="btn" v-if="devices.length" @click="show('upload')"><Upload :size="15"/>批量录入</button>
        <button class="btn primary" @click="show('new')"><Plus :size="16"/>登记设备</button>
      </div>
    </div>
    <div class="registered" v-if="created">
      <span role="status">已登记 {{created.code}} · {{created.name}} · {{kinds[created.kind]}}</span>
      <button v-if="prior" class="link" @click="restoreSearch">返回原筛选</button>
      <button v-else class="link" @click="locateCreated">查看新设备</button>
    </div>
    <div class="registered" v-for="id in pendingBatches" :key="id">
      <span>写入待核实 · 批号 {{id}}</span>
      <button class="link" :disabled="batchBusy[id]" @click="checkStored(id)">查询回执</button>
      <small role="alert" v-if="batchError[id]">暂未核实，请稍后重查。{{batchError[id]}}</small>
    </div>
    <p class="registered" role="status" v-for="r in batchDetails" :key="r.batchId">
      已核实批号 {{r.batchId}} · 新增 {{r.accepted}} 条，跳过重复 {{r.duplicates}} 条。
    </p>
    <div v-if="devices.length>size" class="bar">
      <span role="status" aria-atomic="true">{{matches.length ? (start+1)+'–'+end+' / ' : ''}}{{matches.length}} 台设备</span>
      <div v-if="matches.length>size" class="actions" role="group" aria-label="设备分页">
        <button class="btn" aria-controls="device-table" :aria-disabled="!page" @click="page && page--">上一页</button>
        <button class="btn" aria-controls="device-table" :aria-disabled="end===matches.length" @click="end<matches.length && page++">下一页</button>
      </div>
    </div>
    <div class="scroll"><table id="device-table" ref="table">
      <thead><tr><th>设备</th><th>类型</th><th>最近采样</th><th>储能功率 kW</th><th>SOC</th><th>温度 °C</th><th>操作</th></tr></thead>
      <tbody><tr v-for="d in visible" :key="d.id">
        <td class="headline"><b>{{d.name}}</b><br><small class="muted">{{d.code}}</small></td>
        <td data-label="类型">{{kinds[d.kind]||d.kind}}</td>
        <td data-label="最近采样"><span>{{d.s?when(d.s.ts):'尚无数据'}}<br v-if="d.s"/><small class="muted" v-if="d.s">{{ageLabel(d.s.ts,now)}}</small></span></td>
        <td data-label="储能功率 kW">{{num(d.s?.powerKw,3)}}</td>
        <td data-label="SOC">{{d.s?.soc==null?'—':num(d.s.soc)+'%'}}</td>
        <td data-label="温度 °C">{{num(d.s?.temperatureC)}}</td>
        <td class="tools">
          <button v-if="writable" class="link" :aria-label="'录入遥测 · '+d.code" @click="show('upload',undefined,d)">录入遥测</button>
          <button class="link" :data-view-id="d.id" @click="view(d)">回看曲线<ArrowUpRight :size="14"/></button>
        </td>
      </tr></tbody></table></div>
    <p class="empty" v-if="!visible.length">{{search?'没有匹配的设备':'该站暂无设备'}}</p>
    <p class="fine muted"><span v-if="synced">上次同步 {{when(synced)}}。 </span>每台设备仅显示最新快照。横线表示未上报该项。功率栏只显示储能功率。</p>
  </template>
  <template v-else-if="tab==='incidents'">
    <div class="bar">
      <h2>设备告警 <small v-if="resultPage">全站 {{resultPage.pending}} 条待确认 · {{resultPage.active}} 条未恢复</small></h2>
      <form class="actions" @submit.prevent="lookup">
        <input aria-label="告警编号" v-model.trim="directId" placeholder="告警编号" inputmode="numeric" class="number-field" required/>
        <button class="btn">按编号查看</button>
      </form>
    </div>
    <div class="bar alarm-filters">
      <div class="actions" role="group" aria-label="告警状态">
        <select aria-label="告警状态" v-model="filters.filter" @change="applyFilters" :disabled="readingPage">
          <option value="all">全部状态</option><option value="pending">待确认</option>
          <option value="active">只看未恢复</option><option value="historical">历史补报</option>
        </select>
        <button class="link" :aria-expanded="advancedOpen" @click="advancedOpen=!advancedOpen">
          {{advancedOpen?'收起筛选':'设备与时间'}}{{!advancedOpen&&(alarm.deviceCode||alarm.from||alarm.to)?' · 已筛选':''}}
        </button>
        <button v-if="alarm.filter!=='all'||alarm.deviceCode||alarm.from||alarm.to||advancedOpen" class="link" :disabled="readingPage" @click="listIncidents(blankSearch())">清除筛选</button>
      </div>
      <form class="actions" aria-label="告警分页" v-if="pageCount>1" @submit.prevent="changePage(jumpPage)">
        <button type="button" class="btn" :disabled="readingPage||alarm.page<=1" @click="changePage(alarm.page-1)">上一页</button>
        <label><input aria-label="告警页码" v-model.number="jumpPage" type="number" min="1" :max="pageCount" class="page-field" required/> / {{pageCount}}</label>
        <button class="link" :disabled="readingPage">跳转</button>
        <button type="button" class="btn" :disabled="readingPage||alarm.page>=pageCount" @click="changePage(alarm.page+1)">下一页</button>
      </form>
    </div>
    <form v-show="advancedOpen" class="alarm-search" @submit.prevent="applyFilters">
      <label>设备<select v-model="filters.deviceCode">
        <option value="">本站全部设备</option><option v-for="d in devices" :key="d.id" :value="d.code">{{d.code}} · {{d.name}}</option>
      </select></label>
      <label>开始时间（本机）<input type="datetime-local" v-model="filters.from"/></label>
      <label>结束时间（本机）<input type="datetime-local" v-model="filters.to"/></label>
      <button class="btn primary" :disabled="readingPage">应用筛选</button>
    </form>
    <p role="alert" v-if="filterError">{{filterError}}</p>
    <div class="alarm-status muted" role="status">
      <span v-if="readingPage">正在读取告警…</span>
      <template v-else-if="resultPage">
        <span>共 {{resultPage.total}} 条 · 第 {{alarm.page}} 页</span>
        <span v-if="refreshNote">{{refreshNote}}</span>
        <button class="link" v-if="selectedOutside" @click="inspect(String(alarm.current))">查看原告警 #{{alarm.current}}</button>
        <button class="link" v-if="resultPage.latestId>resultPage.maxId" @click="listIncidents({...alarm,page:1})">有新告警，回到首页更新</button>
      </template>
    </div>
    <div class="scroll"><table><thead><tr><th>设备与指标</th><th>触发值</th><th>触发时间</th><th>恢复时间</th><th>处置</th></tr></thead>
      <tbody><tr v-for="i in list" :key="i.id" :id="'incident-'+i.id" :class="{selected:alarm.current===i.id}">
        <td class="headline"><b>{{ruleName(i)}}</b><br><small class="muted">{{i.deviceCode}}</small><br>
          <button class="link" :aria-label="'查看告警 #'+i.id" @click="inspect(String(i.id))">#{{i.id}}</button>
        </td>
        <td data-label="触发值">{{i.reading}} {{unitName(i)}}</td>
        <td data-label="触发时间">{{when(i.openedMs)}}</td>
        <td data-label="恢复时间"><span v-if="i.historical"><b>历史补报</b><br><small>未推断恢复时间</small></span><template v-else>{{i.recoveredMs?when(i.recoveredMs):'尚未恢复'}}</template></td>
        <td data-label="处置"><span v-if="i.ackMs" class="memo">{{i.ackBy}} 已确认 · {{i.note}}</span>
          <button v-else-if="writable" class="btn" :disabled="readingPage||!!issue" @click="show('ack',i)">确认告警</button><span v-else>待确认</span></td>
      </tr></tbody></table></div>
    <p class="empty" v-if="!list.length&&!issue&&!readingPage">没有符合条件的告警</p>
    <div v-if="pageCount>1" class="bar">
      <button class="btn" :disabled="readingPage||alarm.page<=1" @click="changePage(alarm.page-1)">上一页</button>
      <span>第 {{alarm.page}} / {{pageCount}} 页</span>
      <button class="btn" :disabled="readingPage||alarm.page>=pageCount" @click="changePage(alarm.page+1)">下一页</button>
    </div>
    <p class="fine muted">迟到的越限记录仅供回顾，不改变当前状态。确认会留下处理记录，恢复状态由后续采样决定。模拟阈值不用于设备保护。</p>
  </template>
  <template v-else>
    <div v-if="dutyAvailable" class="timeline">
     <div class="bar"><h2>值班时间线</h2>
      <label><input type="checkbox" v-model="onlyShift"/> 仅本班</label>
      <input v-model="queryLog" aria-label="筛选值班时间线" placeholder="单号、日期、操作或负责人"/>
     </div>
     <p v-if="logFailure" role="alert">协作与定时记录暂未取得，仅显示业务操作。</p>
     <small>本站 {{chronology.length}} 条可见记录 · 每班 8 小时 · 定时任务仅含本人或共享变更</small>
     <div class="events"><details v-for="(r,i) in chronology" :key="r.kind+r.at+i">
       <summary>{{when(r.at)}} · {{r.kind}} · {{r.by}} · {{r.action}}</summary>
       <p>{{r.detail}}</p>
       <button class="link" :disabled="offline" @click="openSource(r.source)">{{r.source==='plans'?'查看任务列表':r.source==='reports'?'查看交班记录':r.source.startsWith('record-')?'查看处理经过':'定位站内操作'}}</button>
     </details><p v-if="!chronology.length">没有符合条件的记录</p></div>
    </div>
    <div class="bar"><h2>站内操作 <small>最近 200 条</small></h2></div>
    <div class="scroll"><table><thead><tr><th>记录时间</th><th>操作身份</th><th>动作</th><th>对象与结果</th></tr></thead>
      <tbody><tr v-for="a in audits" :key="a.id" :id="'audit-'+a.id" tabindex="-1">
        <td data-label="记录时间">{{when(a.ts)}}</td><td data-label="操作身份">{{a.who}}</td>
        <td data-label="动作">{{actions[a.action]||a.action}}</td>
        <td data-label="对象与结果">
          <div v-if="a.action==='INCIDENT_ACK'">
            <template v-if="a.incident"><b>{{a.incident.deviceCode}} · {{ruleName(a.incident)}}</b>
              <small class="muted block">触发于 {{when(a.incident.openedMs)}}</small>
            </template>
            <button class="link" @click="inspect(a.detail)">查看原告警 #{{a.detail}}<ArrowUpRight :size="14"/></button>
          </div>
          <div v-else-if="a.batch">
            新增 {{a.batch.accepted}} 条，重复 {{a.batch.duplicates}} 条
            <small class="muted block">{{a.batch.devices.join('、')}}{{a.batch.deviceCount>a.batch.devices.length?' 等':''}} · 共 {{a.batch.deviceCount}} 台</small>
            <small class="muted block">采样 {{when(a.batch.fromMs)}}<template v-if="a.batch.fromMs!==a.batch.toMs"> 至 {{when(a.batch.toMs)}}</template></small>
            <small class="muted block">批号 {{a.batch.batchId}}</small>
            <details class="audit-detail" @toggle="($event.target as HTMLDetailsElement).open&&readBatch(a.batch.batchId)">
              <summary>查看全部设备与采样时间</summary>
              <p v-if="batchBusy[a.batch.batchId]">正在核对批号…</p>
              <div v-else-if="batchError[a.batch.batchId]" role="alert">{{batchError[a.batch.batchId]}}
                <button class="link" @click="readBatch(a.batch.batchId)">重新查询</button>
              </div>
              <ul v-else-if="batchDetails[a.batch.batchId]?.details?.length">
                <li v-for="d in batchDetails[a.batch.batchId]?.details" :key="d.deviceCode">
                  <b>{{d.deviceCode}}</b> · {{d.count}} 条
                  <small class="block">{{when(d.fromMs)}}<template v-if="d.fromMs!==d.toMs"> 至 {{when(d.toMs)}}</template></small>
                </li>
              </ul>
              <p v-else>旧批次仅有以上摘要，未保存逐台明细。</p>
            </details>
          </div>
          <template v-else-if="a.action==='TELEMETRY_INGEST'">{{receiptText(a.detail)}}</template>
          <template v-else>{{a.detail}}</template>
        </td>
      </tr></tbody></table></div>
    <p v-if="!activity.length" class="empty">暂时没有操作记录</p>
  </template>
</section>
<dialog ref="detailDialog" class="operation" aria-labelledby="original-title" @close="detailRequest?.abort()">
  <div class="entry">
    <h2 id="original-title">原告警<span v-if="original"> #{{original.id}}</span></h2>
    <p>{{station.name}}</p>
    <template v-if="original">
      <b>{{original.deviceCode}} · {{ruleName(original)}} · {{original.reading}} {{unitName(original)}}</b>
      <p>触发于 {{when(original.openedMs)}}<br>
        {{original.historical?'历史补报，未推断恢复时间':original.recoveredMs?'恢复于 '+when(original.recoveredMs):'尚未恢复'}}</p>
      <div v-if="original.ackMs" class="context">
        <small>{{original.ackBy}} 于 {{when(original.ackMs)}} 确认</small>
        <p>{{original.note}}</p>
      </div>
      <p v-else>尚未确认</p>
    </template>
    <p v-else-if="detailError" role="alert">{{detailError}}</p>
    <p v-else role="status">正在读取原告警…</p>
    <div class="actions">
      <button class="btn" @click="detailDialog?.close()">关闭</button>
      <button v-if="tab==='incidents'&&writable&&original&&!original.ackMs" class="btn primary" @click="detailDialog?.close();show('ack',original)">确认告警</button>
    </div>
  </div>
</dialog>
<dialog ref="editor" class="operation" :class="{wide:mode==='upload'}" aria-labelledby="form-title" @cancel.prevent="closeEditor">
  <form class="edit-entry" @submit.prevent="submit()" novalidate @input="fieldError && (fieldError=editorError='')">
    <div class="batch-head" v-if="preview">
      <h2 id="form-title">{{success?'写入结果':sample?'样例预演':'核对写入目标'}}</h2>
      <div class="batch-meta">
        <b :title="station.name">#{{station.id}} · {{station.name}}</b>
        <span>{{preview.targets.length}} 台设备 · {{preview.rows.length}} 条记录</span>
      </div>
      <template v-if="!success">
        <span v-if="sample" class="rehearsal">仅预演，未写入采样或更改告警。</span>
        <div v-if="preview.targets.length>1" class="batch-filter">
          <input type="search" aria-label="筛选核对设备" placeholder="搜编码或名称" v-model="query" @keydown.enter.prevent :disabled="pending||awaitingReceipt"/>
          <span role="status">{{firstVisible}}–{{lastVisible}} / {{checkedTargets.length}} 台</span>
        </div>
      </template>
    </div>
    <div ref="formBody" class="entry fields" :class="{review:preview&&!success}">
    <template v-if="mode==='new'">
      <h2 id="form-title">登记设备</h2>
      <p>#{{station.id}} · {{station.name}}</p>
      <div v-if="registration" class="context" role="status">
        <b>{{registrationMatch?'已查到一致的登记记录，无需重复保存。':'本站已有同码设备，名称或类型不同。'}}</b>
        <p>台账 · {{registration.code}} · {{registration.name}} · {{registration.kind}} · {{kinds[registration.kind]}}</p>
        <p v-if="!registrationMatch">本次 · {{device.name}} · {{device.kind}} · {{kinds[device.kind]}}</p>
      </div>
      <label>设备编码<input name="code" v-model="device.code" :disabled="pending||verifyingDevice" placeholder="例如 ESS-02" aria-describedby="code-hint" :spellcheck="false" required/>
        <small v-if="fieldError==='code'||device.code.length>64" role="alert">{{fieldError==='code'?editorError:inputError(device.code,'设备编码',64)}}</small>
      </label>
      <small class="muted hint" id="code-hint">以大写字母或数字开头，最多 64 个字符。其余位置还可用点、下划线、冒号和短横线。</small>
      <label>显示名称<input name="name" required v-model="device.name" :disabled="pending||verifyingDevice"/>
        <small v-if="fieldError==='name'||device.name.length>100" role="alert">{{fieldError==='name'?editorError:inputError(device.name,'显示名称',100)}}</small>
      </label>
      <label>类型<select v-model="device.kind" name="type" :disabled="pending||verifyingDevice"><option v-for="(n,key) in kinds" :value="key" :key="key">{{key}} · {{n}}</option></select></label>
    </template>
    <template v-else-if="mode==='upload'">
      <template v-if="success">
        <p class="tag" role="status">{{success}}</p>
        <small>批号 {{batchId}}</small>
      </template>
      <template v-else-if="preview">
        <ul class="targets" aria-label="写入设备" ref="targetList" @scroll="updateRange">
          <li v-for="(item,i) in checkedTargets" :key="item.device.id" :data-index="i+1">
            <div class="target-header"><span><b>{{item.device.code}}</b><span :title="item.device.name">· {{item.device.name}}</span></span><span>{{item.count}} 条</span></div>
            <p v-for="(v,k) in item.values" :key="k">
              <small class="muted block">{{when(v.time)}}</small>
              {{v.value}} <b class="warning" v-if="v.hint">{{v.hint}}</b>
            </p>
          </li>
          <li v-if="!checkedTargets.length">没有匹配的设备，清空搜索可查看全部。</li>
        </ul>
      </template>
      <template v-else>
        <h2 id="form-title">{{target?'录入遥测':'批量录入遥测'}}</h2>
        <div class="context">
          <b>#{{station.id}} · {{station.name}}</b>
          <p v-if="target">{{target.name}} · {{target.code}}</p>
          <p v-else>可录入本站多台设备，提交前需核对每台设备及对应条数。</p>
        </div>
        <p class="muted">每批 1 至 500 条。deviceCode 填本站设备编码，ts 填 Unix 毫秒时间戳，至少提供一项读数。</p>
        <div class="sample-actions" v-if="!text.trim()">
          <select v-if="!target" v-model="sampleDevice" aria-label="样例设备">
            <option value="" disabled>选择样例设备</option>
            <option v-for="d in devices" :key="d.id" :value="d.code">{{d.code}} · {{d.name}}</option>
          </select>
          <button type="button" class="btn" :disabled="!sampleDevice" @click="loadExample">载入样例</button>
        </div>
        <p v-if="sample" class="rehearsal">样例及其修改仅用于预演。录入实测数据前请清空样例。</p>
        <label>JSON 数组<textarea ref="source" v-model="text" rows="8" name="telemetry" class="telemetry" :spellcheck="false" required
          placeholder="粘贴设备采样数据，或先载入样例再修改" :aria-invalid="!!editorError"
          @input="editSource"/></label>
      </template>
    </template>
    <template v-else>
      <h2 id="form-title">{{conflict?'最新处置':'确认告警'}} · {{record?.deviceCode}}
        <small v-if="record" class="state">{{record.historical?'历史补报':record.recoveredMs?'已恢复':'尚未恢复'}}</small>
      </h2>
      <p v-if="editorError&&!fieldError" role="alert">{{editorError}}</p>
      <p v-if="record" class="context">#{{station.id}} · {{station.name}} · {{ruleName(record)}}<br>{{when(record.openedMs)}} · {{record.reading}} {{unitName(record)}}
        <template v-if="record.recoveredMs"><br>恢复于 {{when(record.recoveredMs)}}</template>
      </p>
      <small class="muted" v-if="record?.historical">历史补报仅供回顾，确认不改变设备当前状态和未恢复计数。</small>
      <small class="muted" v-else-if="!record?.recoveredMs">确认后保留原告警，恢复由遥测状态决定。</small>
      <template v-if="conflict">
        <p v-if="!record?.ackMs" role="alert">处置结果待核实，已保留草稿。</p>
        <p v-else role="status">{{record.note===deskLabel+note.trim()?'已保存的处置与草稿一致，无需重复提交。':'已保存的处置与草稿不同，首次处置已保留。'}}</p>
        <div v-if="record?.ackMs" class="context" role="status">
          <b>{{record.ackBy}} 于 {{when(record.ackMs)}} 确认</b>
          <p>{{record.note}}</p>
        </div>
        <div v-else-if="detailError" role="alert">{{detailError}}
          <button type="button" class="link" @click="readAck">重新查看最新处置</button>
        </div>
        <p v-else role="status">正在查看最新处置…</p>
      </template>
      <label>{{conflict?'我的草稿':'处置记录'}}<textarea v-model="note" ref="noteInput" :readonly="conflict||pending" name="note" rows="4" required></textarea>
        <p v-if="mask(note)!==note">团队可见。<button type="button" @click="note=mask(note)">遮盖联系方式</button></p>
        <small v-if="fieldError==='note'||note.length>noteLimit" role="alert">{{fieldError==='note'?editorError:inputError(note,'处置记录',noteLimit)}}</small>
        <small v-else class="muted">{{note.length}} / {{noteLimit}} 字 {{deskLabel}}</small>
      </label>
      <small v-if="copyStatus" role="status">{{copyStatus}}</small>
    </template>
    <div v-if="editorError&&!fieldError&&mode!=='ack'&&!preview" ref="errorBox" role="alert">{{editorError}}
      <button type="button" class="link" v-if="errorRow" @click="selectError">定位第 {{errorRow}} 条</button>
    </div>
    </div>
    <div class="edit-actions">
      <div v-if="offline&&!success&&!sample" role="status" class="connection">
        <span>暂停写入，草稿已保留。恢复连接后请重新核对。</span>
        <button type="button" class="link" :disabled="pending" @click="emit('reconnect')">重连</button>
      </div>
      <p class="connection" v-else-if="!writable&&!success&&!sample">当前身份只读，草稿已保留。</p>
      <template v-if="preview&&!success">
        <p v-if="editorError" role="alert">{{editorError}}</p>
        <small v-if="awaitingReceipt">批号 {{batchId}}</small>
        <template v-else-if="filtered">
          <button type="button" class="link clear-filter" @click="query=''">回到全部核对（{{preview.targets.length}} 台 · {{preview.rows.length}} 条）</button>
        </template>
        <template v-else-if="!sample">
          <small class="muted">重复跳过，冲突拒收。写入可能影响告警。</small>
          <label class="check verify"><input type="checkbox" v-model="checked" :disabled="pending||!writable"/>已核对电站及本批 {{preview.targets.length}} 台 · {{preview.rows.length}} 条</label>
        </template>
      </template>
      <div class="actions">
        <button type="button" class="btn" :disabled="pending" @click="closeEditor">{{registrationMatch?'查看台账':success?'刷新台账':conflict?'关闭并刷新':'取消'}}</button>
        <button v-if="conflict" type="button" class="btn primary" @click="copyDraft">复制我的草稿</button>
        <button v-if="preview&&!success&&!awaitingReceipt" type="button" class="btn" :disabled="pending" @click="backToInput()">返回修改</button>
        <button v-if="preview&&sample" type="button" class="btn primary" @click="closeEditor">结束预演</button>
        <button v-else-if="preview&&!success" type="button" class="btn primary" @click="submit(true)" :disabled="pending||(!awaitingReceipt&&(!writable||!checked||filtered))">
          {{awaitingReceipt?'查询回执':pending?'正在写入…':'确认写入'}}
        </button>
        <button v-else-if="registration&&!registrationMatch" type="button" class="btn primary" @click="changeRegistration">返回修改</button>
        <button v-else-if="!success&&!conflict&&!registration" class="btn primary" :disabled="pending||(!writable&&!sample&&!verifyingDevice)">
          {{pending?'正在核实…':mode==='new'?(verifyingDevice?'查询登记':'保存设备'):mode==='ack'?'保存确认':sample?'预演样例':'核对目标'}}
        </button>
      </div>
    </div>
  </form>
</dialog>
<dialog ref="discard" class="operation" aria-labelledby="discard-title">
  <div class="entry">
    <h2 id="discard-title">放弃{{draftName}}草稿？</h2>
    <p>{{exitMessage}}</p>
    <small v-if="copyStatus" role="status">{{copyStatus}}</small>
    <div class="actions">
      <button type="button" class="btn primary" autofocus @click="discard?.close()">{{conflict?'保留草稿':'继续编辑'}}</button>
      <button type="button" v-if="mode==='upload'" class="btn" @click="copyDraft">复制原文</button>
      <button type="button" class="btn" @click="finish()">{{batchUncertain?'保留批号并关闭':'放弃草稿'}}</button>
    </div>
  </div>
</dialog>
</template>

<style scoped>
.records { container-type:inline-size }
.alarm-status { display:flex; flex-wrap:wrap; align-items:center; gap:5px 14px; padding:6px 20px 10px; font-size:14px }
.alarm-search { display:grid; grid-template-columns:minmax(160px,1fr) repeat(2,232px) auto; gap:10px; padding:8px 20px; align-items:end; background:var(--soft) }
.alarm-search label { display:grid; gap:4px; min-width:0; font-size:14px }
.alarm-search select,.alarm-search input { width:100%; min-height:42px }
.alarm-filters { padding-block:4px; min-height:48px }
.number-field { width:130px }
.page-field { width:76px }
.records .selected { background:var(--soft); scroll-margin:78px 0 }
.records .audit-detail summary { cursor:pointer; color:var(--accent); padding-block:6px; font-weight:550 }
.records .audit-detail ul { list-style:none; padding:0; max-height:44dvh; overflow:auto; overscroll-behavior:contain; margin:0 }
.records .audit-detail li { padding:5px 0; border-top:1px solid var(--line) }
@container (max-width: 875px) {
  .alarm-search { grid-template-columns:repeat(2,minmax(0,1fr)) }
}
@container (max-width: 540px) {
  .alarm-search { grid-template-columns:minmax(0,1fr); padding-inline:12px }
  .alarm-status { padding-inline:12px }
  .alarm-filters .actions { gap:6px }
  .alarm-filters .btn { padding-inline:7px }
  .alarm-filters .page-field { padding-inline:5px; width:56px }
}
.records td { white-space:normal; overflow-wrap:anywhere }
.records .headline { min-width:96px; max-width:255px }
.records .memo { min-width:0 }
.records .tools { min-width:117px }
.tools .link { margin-inline-end:10px; white-space:nowrap }
.block { display:block }
.operation { overflow-wrap:anywhere; max-height:calc(100dvh - 20px) }
.records tr:has([data-view-id]:focus) { background:var(--soft) }
.operation .state { display:inline-block; padding:3px 8px; font-size:14px; border-radius:5px; background:var(--soft) }
.operation.wide { width:590px }
.operation .entry { grid-template-columns:minmax(0,1fr); gap:13px }
.registered,.batch-meta,.batch-filter,.targets li>div { display:flex; align-items:center; justify-content:space-between; gap:10px }
.connection { display:flex; align-items:center; gap:6px; color:#8a4016; font-size:13px }
.connection .link { min-height:26px; flex-shrink:0 }
.registered { padding:9px 20px; flex-wrap:wrap; background:var(--soft); overflow-wrap:anywhere }
.edit-entry { max-height:calc(100dvh - 24px); display:flex; flex-direction:column }
.operation .fields { overflow:auto; overscroll-behavior:contain; padding:18px; scroll-padding:8px }
.operation .fields.review { display:flex; flex-direction:column; overflow:hidden; padding:0 16px; min-height:0 }
.edit-actions,.batch-head { flex:none; padding:10px 16px; background:var(--paper) }
.edit-actions { border-top:1px solid var(--line) }
.edit-actions .actions { justify-content:flex-end }
.edit-actions .verify { display:flex; margin:5px 0 }
.operation [role=alert] { padding:5px 9px; font-size:14px }
.batch-head { border-bottom:1px solid var(--line) }
.batch-meta b { overflow:hidden; white-space:nowrap; text-overflow:ellipsis }
.batch-meta span,.batch-filter span { white-space:nowrap; flex:none }
.batch-filter { margin-top:6px }
.batch-filter input { padding:5px 9px }
.rehearsal { color:#005d53; font-size:14px }
.warning { color:#8a4016 }
.hint { margin-top:-8px }
.context { padding:12px 14px; border-radius:8px; background:var(--soft) }
.context b { color:#005d53 }
.context p { margin-top:3px }
.operation .verify,.sample-actions { display:flex; align-items:center; gap:8px }
.sample-actions select { flex:1 }
.targets { list-style:none; padding:0; margin:0; max-height:48dvh; overflow:auto; overscroll-behavior:contain; font-size:14px }
.targets li p { margin-top:5px }
.targets li { justify-content:space-between; padding:10px 2px; border-bottom:1px solid var(--line) }
.target-header { position:sticky; top:0; background:var(--paper); border-bottom:1px solid var(--line); padding:3px 0 }
.target-header>span:last-child { flex-shrink:0 }
.target-header>span:first-child { min-width:0; display:flex; align-items:center; gap:4px }
.target-header>span:first-child>b { flex:none; max-width:100% }
.target-header>span:first-child>span { overflow:hidden; text-overflow:ellipsis; white-space:nowrap }
.targets { overflow-anchor:none }
.clear-filter { min-height:26px }
.operation textarea.telemetry { font:14px/1.55 ui-monospace,Consolas,monospace }

.operation [role=alert] button { display:block; color:inherit; text-decoration:underline }
@container (max-width: 945px) {
  .records table,.records tbody,.records .headline { display:block; width:100%; max-width:none }
  .records thead { position:absolute; width:1px; height:1px; overflow:hidden; clip-path:inset(50%) }
  .records tr { display:grid; grid-template-columns:minmax(0,1fr); padding:10px 15px; border-top:1px solid var(--line) }
  .records td { display:grid; grid-template-columns:6.8em minmax(0,1fr); gap:8px; align-items:baseline; border:0; padding:4px 0 }
  .records td[data-label]::before { content:attr(data-label); color:var(--muted); font-size:13px }
  .records .headline small { font-size:13px }
  .records .tools { display:flex; justify-content:space-between; padding-top:8px }
  .records td button { justify-self:start; min-height:40px }
  .records .memo { max-width:none }
}
@media(max-width:430px),(max-height:500px) {
  .operation .entry { gap:9px; padding:12px }
  .operation .actions { gap:6px }
  .operation .actions .btn { padding-inline:9px }
  .operation textarea { max-height:34dvh }
}
@media(max-width:430px),(max-height:400px) {
  .batch-head,.edit-actions { padding:6px 10px }
  .edit-actions .verify { margin:3px 0 }
  .batch-head h2 { font-size:15px }
  .batch-meta,.batch-filter { font-size:13px }
  .operation .edit-actions .btn { font-size:13px; padding-inline:7px }
  .operation .fields label { gap:3px }
}
@media(max-height:360px) {
  .batch-head h2 { position:absolute; width:1px; height:1px; overflow:hidden; clip-path:inset(50%) }
  .batch-filter input[type=search] { padding:3px 7px }
  .batch-filter { margin-top:2px }
  .operation .entry { gap:7px }
  .operation .fields label { font-size:13px }
  .edit-actions .verify { font-size:13px }
  .operation [role=alert] { font-size:13px; padding:3px 6px }
  .edit-actions small { font-size:12px }
}
@media(max-height:270px){
  .batch-head,.edit-actions { padding-block:3px }
  .batch-head { line-height:1.35 }
  .edit-actions small { line-height:1.2; display:block }
  .edit-actions .verify { margin:1px 0; min-height:20px }
  .edit-actions .btn { padding-block:4px; min-height:32px }
  .targets li { padding-block:4px; line-height:1.3 }
  .targets li p { margin:2px 0 }
  .operation .fields.review { padding-inline:10px }
  .operation .fields.review .targets { min-height:36px; font-size:13px }
  .operation .edit-actions .btn { min-height:28px; padding-block:3px }
  .edit-actions .verify input { margin-block:0 }
  .target-header { padding-block:1px }
  .targets li p small { display:inline; margin-right:6px }
  .batch-filter input[type=search] { padding-block:1px; font-size:13px }
  .operation .fields.review { padding-inline:5px }
  .edit-actions small.muted { font-size:11px }
}
.timeline{margin-bottom:20px;overflow-wrap:anywhere}
.timeline input:not([type=checkbox]){max-width:100%;width:min(100%,280px);padding:9px}
.timeline .events{max-height:38dvh;overflow:auto;margin-top:10px}
.timeline .events summary{padding:10px 0;cursor:pointer;color:var(--accent);border-top:1px solid var(--line)}
.timeline p{white-space:pre-line}
</style>
