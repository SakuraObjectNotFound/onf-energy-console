<!--
  SPDX-FileCopyrightText: 2026 object not found
  SPDX-License-Identifier: MIT
-->

<script setup lang="ts">
import AboutProject from './AboutProject.vue'
import StationNews from './shift/StationNews.vue'
import ShiftDesk from './shift/ShiftDesk.vue'
import {clearQuestions} from './shift/planner'
import { Sparkles } from 'lucide-vue-next'
import type { Jump } from './shift/analysis'
import { author, license } from '../package.json'

import {computed,defineAsyncComponent,nextTick,onMounted,onUnmounted,ref,shallowRef} from 'vue'
import {LayoutDashboard,Box,Bell,ChartNoAxesCombined,ScrollText,RefreshCw,Plus,PanelLeft,Smartphone,LogOut,X,ShieldCheck,ChevronsUpDown} from 'lucide-vue-next'
import {validZone,api,readApi,ApiError,authorize,message,type Device,type Station,type Incident,type Identity} from './api'
import Overview from './Overview.vue'
import Operations from './Operations.vue'
import type { LedgerState } from './operations'
const about = ref<InstanceType<typeof AboutProject>>()
const shiftDesk=ref<InstanceType<typeof ShiftDesk>>()
const Market=defineAsyncComponent(()=>import('./Market.vue'))
const dutyAvailable=!!document.querySelector('meta[name="onf-duty"]')
const nav=[
  {id:'shift',title:'AI 值班',icon:Sparkles},
  {id:'overview',title:'电站总览',icon:LayoutDashboard},
  {id:'devices',title:'设备台账',icon:Box},
  {id:'incidents',title:'告警中心',icon:Bell},
  {id:'market',title:'交易工作台',icon:ChartNoAxesCombined},
  {id:'activity',title:'操作审计',icon:ScrollText}
].filter(item=>dutyAvailable||item.id!=='shift')
const patrol=ref(false)
async function findPatrol(){
  try {
    const response=await fetch('/mobile/manifest.webmanifest',{redirect:'error'})
    patrol.value=response.ok&&(await response.json()).short_name==='ONF 储能'
  } catch { patrol.value=false }
}
const marketDirty=ref(false),marketSubmitting=ref('')
const online=ref(navigator.onLine),stale=ref(false),synced=ref('')
const refreshing=ref(false),pendingSite=ref<Station>()
const offline=computed(()=>!online.value||stale.value)
function connection(){
  online.value=navigator.onLine
  if(!online.value)stale.value=true
  else if(stale.value&&site.value&&!busy.value&&!invalid.value)void load(true)
}
const ledger=new Map<number,LedgerState>()
const operations=ref<InstanceType<typeof Operations>>()
function allowLeave(){
  if(shiftDesk.value?.editing())return false
  if(marketSubmitting.value){
    window.alert(marketSubmitting.value+'。请等本次操作完成后再离开。')
    return false
  }
  return (!marketDirty.value||window.confirm('交易有未保存的改动，确定离开？')) &&
    (operations.value?.allowLeave()??true)
}
function switchSite(e:Event){
  const input=e.target as HTMLSelectElement
  if(input.value&&!busy.value&&!offline.value&&allowLeave())navigate(active.value,'',Number(input.value))
  else input.value=String(site.value?.id??'')
}
const route=()=>new URLSearchParams(location.hash.slice(1))
const active=ref('shift'),title=computed(()=>nav.find(item=>item.id===active.value)?.title)
const selected=ref(''),user=ref<Identity>(),stations=ref<Station[]>([]),site=ref<Station>()
const patrolBill=new URLSearchParams(location.hash.slice(1)).get('readonly')==='1'
const writable=computed(()=>user.value?.role==='operator'&&!offline.value&&!patrolBill)
const devices=shallowRef<Device[]>([]),incidents=shallowRef<Incident[]>([])
type IncidentCounts={total:number;active:number;pending:number}
const incidentCounts=ref<IncidentCounts>()
const pendingCount=computed(()=>incidentCounts.value?.pending??incidents.value.filter(i=>i.ackMs==null).length)
const error=ref(''),busy=ref(false),authNeeded=ref(false),credential=ref(''),drawer=ref(false)
const create=ref<HTMLDialogElement>(),formError=ref(''),saving=ref(false)
const emptyStation=()=>({name:'',zone:'Asia/Shanghai',powerKw:1000,capacityKwh:2400})
const draft=ref(emptyStation())
const verifyStation=ref(false),foundStation=ref<Station>()
const stationLocked=computed(()=>saving.value||verifyStation.value)
const hasDraft=computed(()=>verifyStation.value||JSON.stringify(draft.value)!==JSON.stringify(emptyStation()))
function resetStation(){
  draft.value=emptyStation()
  verifyStation.value=false
  foundStation.value=undefined
  formError.value='';badField.value=''
}
function discardStation(){
  if(!saving.value&&window.confirm(verifyStation.value?'建站可能已成功。放弃本次核对信息？此操作不会删除电站。':'放弃本次填写的建站信息？')){
    resetStation()
    create.value?.close()
  }
}
function protectDraft(e:BeforeUnloadEvent){
  if(saving.value||marketSubmitting.value||hasDraft.value){e.preventDefault();e.returnValue=''}
}
const label=computed(()=>user.value?.demo?'本地演示':writable.value?'运营员':user.value?.role==='inspector'?'巡检员':'只读')
let version=0
let stationRead:AbortController|undefined
const desktop=window.matchMedia('(min-width: 1111px)')
const navButton=ref<HTMLButtonElement>()
const sidebar=ref<HTMLElement>()
const stationInfo=ref<HTMLDialogElement>()
const field=ref('')
const stationTitle=computed(()=>{
  const letters=Array.from(site.value?.name||'')
  const tail=letters.length>8?letters.splice(-4).join(''):''
  return {head:letters.join(''),tail}
})
function openDrawer(){
  drawer.value=true
  nextTick(()=>{
    const el=sidebar.value?.querySelector<HTMLElement>('a[aria-current][href]')||sidebar.value?.querySelector<HTMLElement>('button[aria-label="关闭导航"]')
    el?.focus()
  })
}
function cycleDrawer(e:KeyboardEvent){
  if(!drawer.value||!sidebar.value)return
  const buttons=Array.from(sidebar.value.querySelectorAll<HTMLElement>('a[href],button:not(:disabled)'))
    .filter(el=>el.getClientRects().length>0)
  const boundary=e.shiftKey?buttons[0]:buttons.at(-1)
  if(document.activeElement===boundary||!sidebar.value.contains(document.activeElement)){
    e.preventDefault()
    const next=e.shiftKey?buttons.at(-1):buttons[0]
    next?.focus()
  }
}
const invalid=ref<'station'|'device'|''>('')
const marketVersion=ref(''),marketDate=ref(''),readOnlyMarket=ref(false),at=ref<number>()
let currentHash=location.hash
function closeDrawer(){
  if(!drawer.value)return
  drawer.value=false
  nextTick(()=>navButton.value?.focus())
}
function resized(){
  if(desktop.matches&&drawer.value){
    drawer.value=false
    nextTick(()=>document.querySelector<HTMLElement>('nav a[aria-current]')?.focus())
  }
}
function writeRoute(params:URLSearchParams,push=false){
  const hash='#'+params
  if(push&&hash!==location.hash)history.pushState(null,'',hash)
  else if(hash!==location.hash)history.replaceState(null,'',hash)
  currentHash=hash
}
function syncRoute(push=false){
  const r=new URLSearchParams({view:active.value})
  if(site.value)r.set('station',String(site.value.id))
  if(active.value==='overview'&&selected.value){
    r.set('device',selected.value)
    if(at.value!=null)r.set('at',String(at.value))
    if(field.value)r.set('metric',field.value)
  }
  if(active.value==='market'){
    if(marketDate.value)r.set('date',marketDate.value)
    if(marketVersion.value)r.set('version',marketVersion.value)
    if(readOnlyMarket.value)r.set('readonly','1')
  }
  writeRoute(r,push)
  document.title=title.value+' · ONF Energy'
}
function chooseTime(ts?:number){
  if(active.value!=='overview'||busy.value||invalid.value)return
  at.value=ts
  syncRoute()
}
function chooseMetric(key:string){
  if(active.value!=='overview'||busy.value||invalid.value||field.value===key)return
  field.value=key
  syncRoute()
}
function chooseDate(day:string,revision='',push=false){
  if(active.value!=='market'||busy.value||invalid.value)return
  if(marketDate.value===day&&marketVersion.value===revision)return
  marketDate.value=day
  marketVersion.value=revision
  syncRoute(push)
}
function jump(id:string,code=''){
  if(busy.value||invalid.value||active.value!=='overview')return
  if(id!=='overview')return go(id,code)
  if(code!==selected.value)field.value=''
  selected.value=code
  syncRoute()
}
function navigate(id:string,code='',station=site.value?.id){
  if(patrolBill&&id!=='market')return
  const r=new URLSearchParams({view:id})
  if(station)r.set('station',String(station))
  if(code)r.set('device',code)
  if(id==='market'&&readOnlyMarket.value&&active.value==='market'){
    r.set('readonly','1')
    if(marketDate.value)r.set('date',marketDate.value)
  }
  writeRoute(r,true)
  if(drawer.value)closeDrawer()
  window.scrollTo(0,0)
  if(station!==site.value?.id||invalid.value||busy.value||error.value){
    void load()
    return
  }
  active.value=id;selected.value=code;at.value=undefined;field.value=''
  marketDate.value='';marketVersion.value='';readOnlyMarket.value=false
  syncRoute()
}
async function fromShift(q:Jump){
  if(!site.value||busy.value||offline.value||!allowLeave())return
  if(q.tool==='switch'){navigate('shift','',q.site);return}
  if(q.tool==='create'){openStation();return}
  if(q.tool==='ack'){
    const row=incidents.value.find(i=>i.id===q.alert&&i.deviceCode===q.code&&!i.ackMs)
    navigate('incidents')
    await nextTick()
    if(row&&writable.value)operations.value?.reviewAlert(row)
    return
  }
  navigate(q.tool,q.tool==='overview'?q.code:'')
  if(q.tool==='overview'){field.value=q.metric||'';at.value=q.at;syncRoute()}
  if(q.tool==='market'){marketDate.value=q.day||'';syncRoute()}
}
function viewDutySource(key:string){
 if(!site.value||!dutyAvailable||busy.value||offline.value||invalid.value||!allowLeave())return
 sessionStorage.setItem('onf:notice:desk:'+site.value.id,key)
 navigate('shift')
}
function go(id:string,code=''){
  if(invalid.value||busy.value||offline.value)return
  if(active.value===id&&!code){closeDrawer();return}
  if(allowLeave())navigate(id,code)
}
async function load(keep=false) {
  const n=++version,params=route()
  stationRead?.abort()
  stationRead=new AbortController()
  const {signal}=stationRead
  refreshing.value=!!(keep&&site.value&&!invalid.value&&params.get('station')===String(site.value.id)&&params.get('view')===active.value)
  stationInfo.value?.close()
  pendingSite.value=stations.value.find(o=>String(o.id)===params.get('station')&&site.value?.id!==o.id)
  busy.value=true;error.value='';invalid.value=''
  try {
    const me=await readApi<Identity>('/api/me',signal)
    if(n!==version)return
    if(user.value&&(me.tenant!==user.value.tenant||me.actor!==user.value.actor||me.role!==user.value.role)){
      clearSession()
      refreshing.value=false
    }
    const options=await readApi<Station[]>('/api/stations',signal)
    // 只有首次进入且没有指定电站时，才默认选择第一站。
    const s=params.has('station')?options.find(o=>String(o.id)===params.get('station')):options[0]
    const path='/api/stations/'+s?.id
    const [ds,ns]=s?await Promise.all([readApi<Device[]>(path+'/devices',signal),readApi<Incident[]>(path+'/incidents',signal)]):[[],[]]
    // 达到旧接口上限时再查全站总数，旧服务不可用时保留下限提示。
    let counts:IncidentCounts|undefined
    if(s&&ns.length===500){
      try{
        const {total,pending,active}=await readApi<IncidentCounts>(path+'/incidents/page?size=1',signal)
        if([total,pending,active].every(Number.isSafeInteger))counts={total,pending,active}
      }catch(e){if(!(e instanceof ApiError&&[400,404].includes(e.status)))throw e}
    }
    if(n!==version)return
    incidentCounts.value=counts
    stale.value=false
    online.value=navigator.onLine
    synced.value=new Date().toLocaleString('zh-CN',{hour12:false})
    user.value=me;authNeeded.value=false;stations.value=options;site.value=s
    devices.value=ds;incidents.value=ns
    active.value=patrolBill?'market':nav.find(o=>o.id===params.get('view'))?.id??(me.demo&&dutyAvailable?'shift':'overview')
    selected.value=active.value==='overview'?params.get('device')||'':''
    at.value=selected.value&&params.has('at')?Number(params.get('at')):undefined
    field.value=selected.value?params.get('metric')||'':''
    marketVersion.value=active.value==='market'?params.get('version')||'':''
    marketDate.value=active.value==='market'?params.get('date')||'':''
    readOnlyMarket.value=active.value==='market'&&(patrolBill||params.get('readonly')==='1')
    if(!s&&params.has('station'))invalid.value='station'
    else if(params.has('device')&&!ds.some(d=>d.code===params.get('device')))invalid.value='device'
    if(!invalid.value)syncRoute()
  }catch(e){
    if(n!==version)return
    stationRead.abort()
    if(e instanceof ApiError&&[401,403].includes(e.status)){
      if(authNeeded.value)error.value='访问令牌无效'
      expire()
    }else if(refreshing.value&&(!(e instanceof ApiError)||e.status>=500)){
      stale.value=true
    }else{error.value=message(e);site.value=undefined}
  }finally{
    if(n===version){busy.value=false;refreshing.value=false;pendingSite.value=undefined}
  }
}
function login(){authorize(credential.value);credential.value='';load()}
function clearSession(){
  clearQuestions()
  ledger.clear();resetStation();create.value?.close();stationInfo.value?.close()
  site.value=undefined;user.value=undefined;synced.value='';stale.value=false
  devices.value=[];stations.value=[];incidents.value=[];incidentCounts.value=undefined
  marketDirty.value=false;marketSubmitting.value=''
}
function expire(){
  stationRead?.abort()
  version++;busy.value=false;refreshing.value=false;pendingSite.value=undefined
  authorize('');clearSession();authNeeded.value=true;drawer.value=false
}
function logout(){
  if(!allowLeave()||(hasDraft.value&&!confirm('退出将清除本次建站草稿，继续退出？')))return
  expire()
}
const badField=ref('')
function stationError(name:string,text:string){
  formError.value=text
  badField.value=name
  nextTick(()=>{
    const input=create.value?.querySelector<HTMLInputElement>('input[name="'+name+'"]')
    input?.focus()
    input?.scrollIntoView({block:'center'})
  })
}
function openStation(){
  if(!writable.value||!allowLeave())return
  if(!hasDraft.value)resetStation()
  create.value?.showModal()
}
function enterStation(id:number){
  create.value?.close()
  resetStation()
  navigate('devices','',id)
}
async function checkStation(){
  if(saving.value||!verifyStation.value||offline.value)return
  saving.value=true
  try{
    const all=await api<Station[]>('/api/stations')
    stations.value=all
    const d=draft.value
    const match=all.find(s=>s.name===d.name)
    foundStation.value=match
    if(!match){
      verifyStation.value=false
      formError.value='暂未查到同名电站，请核对名称后再保存。'
    }else{
      const same=match.zone===d.zone&&match.powerKw===d.powerKw&&match.capacityKwh===d.capacityKwh
      formError.value=(same?'同名站参数一致':'同名站参数不同，未覆盖')+' · #'+match.id+' '+match.zone+' · '+match.powerKw+' kW · '+match.capacityKwh+' kWh'
    }
  }catch{formError.value='无法核对，请恢复连接后再查。'}
  finally{saving.value=false}
}
function editStation(){
  verifyStation.value=false
  foundStation.value=undefined
  stationError('station','请为新站填写不同的名称。')
}
async function saveStation(){
  if(stationLocked.value||!writable.value)return
  if(draft.value.name.length>100)return stationError('station','站点名称最多 100 字，请缩短后再保存')
  if(draft.value.zone.length>64)return stationError('zone','时区最多 64 字，请核对时区名称')
  if(!draft.value.name)return stationError('station','请填写站点名称')
  if(!draft.value.zone)return stationError('zone','请填写时区，如 Asia/Shanghai')
  for(const [name,label] of [['power','额定功率'],['capacity','额定容量']]){
    const input=create.value!.querySelector<HTMLInputElement>('input[name="'+name+'"]')!
    if(!input.validity.valid)return stationError(name,label+'应在 0.001 到 100000000 之间，最多 3 位小数')
  }
  badField.value=''
  saving.value=true;formError.value=''
  try{
    const result=await api<Station>('/api/stations','POST',draft.value)
    enterStation(result.id)
  }catch(e){
    if(!(e instanceof ApiError)||e.status===409||e.status>=500){
      verifyStation.value=true
      formError.value=e instanceof ApiError&&e.status===409?'同名电站已存在，请核对参数。':'保存结果待确认，请先核对是否已建站。'
      return
    }
    const msg=message(e)
    const issue=/时区/.test(msg)?'zone':/功率/.test(msg)?'power':/容量/.test(msg)?'capacity':'station'
    stationError(issue,msg)
  }
  finally{saving.value=false}
}
function reload(){if(!busy.value&&(offline.value||allowLeave()))void load(true)}
function followHistory(){
  if(location.hash===currentHash)return
  if(create.value?.open||saving.value||(offline.value&&site.value)||!allowLeave()){
    if(!saving.value)create.value?.close()
    history.pushState(null,'',currentHash)
    return
  }
  currentHash=location.hash;drawer.value=false
  void load()
}
onMounted(()=>{
  findPatrol();load()
  window.addEventListener('beforeunload',protectDraft)
  window.addEventListener('offline',connection)
  window.addEventListener('online',connection)
  window.addEventListener('onf-unauthorized',expire)
  desktop.addEventListener('change',resized)
  window.addEventListener('popstate',followHistory)
  window.addEventListener('hashchange',followHistory)
})
onUnmounted(()=>{
  ++version;stationRead?.abort()
  window.removeEventListener('beforeunload',protectDraft)
  window.removeEventListener('offline',connection)
  window.removeEventListener('online',connection)
  window.removeEventListener('onf-unauthorized',expire)
  desktop.removeEventListener('change',resized)
  window.removeEventListener('popstate',followHistory)
  window.removeEventListener('hashchange',followHistory)
})
</script>
<template>
<form v-if="authNeeded" class="login panel" @submit.prevent="login">
  <h1><button type="button" class="project-name" aria-label="关于 ONF Energy" @click="about?.open()">
    <img src="/onf.svg" alt="" width="44" height="44"/><b>ONF 储能</b>
  </button></h1>
  <label>工作台访问令牌<input type="password" name="token" v-model="credential" required autocomplete="off"/></label>
  <p class="muted">仅在当前页面内存中使用。刷新页面后需重新输入。</p>
  <p v-if="error" role="alert">{{error}}</p>
  <button class="btn primary" :disabled="busy">{{busy?'正在验证…':'进入工作台'}}</button>
</form>
<div class="app" v-else @keydown.esc="closeDrawer">
  <a v-if="!drawer" class="skip" href="#main" @click.prevent="($refs.main as HTMLElement).focus()">跳至内容</a>
  <button v-if="drawer" class="backdrop" tabindex="-1" @click="closeDrawer" aria-label="关闭侧栏"></button>
  <aside id="sidebar" ref="sidebar" :class="{open:drawer}" :role="drawer?'dialog':undefined" :aria-modal="drawer||undefined" aria-label="控制台导航" @keydown.tab="cycleDrawer">
    <div class="brand">
      <button type="button" class="project-name" title="关于 ONF Energy" aria-label="关于 ONF Energy" @click="about?.open()">
        <img src="/onf.svg" alt="" width="34" height="34"/><b translate="no">ONF 储能</b>
      </button>
      <button class="mobile" @click="closeDrawer" aria-label="关闭导航"><X/></button>
    </div>
    <nav aria-label="主导航" v-if="!patrolBill">
      <template v-for="item in nav" :key="item.id">
        <small v-if="item.id==='overview'">运行监控</small>
        <small v-if="item.id==='market'">交易与管理</small>
        <a :href="site&&!invalid?'#view='+item.id+'&station='+site.id:undefined" :aria-disabled="!!invalid||busy" :aria-current="item.id===active?'page':undefined" @click.prevent="go(item.id)">
          <component :is="item.icon" :size="19"/>{{item.title}}
          <b v-if="item.id==='incidents'&&pendingCount">{{pendingCount}}{{!incidentCounts&&incidents.length===500?'+':''}}</b>
        </a>
      </template>
      <a v-if="patrol&&site&&!invalid&&!busy" :href="'/mobile/?duty=5#station='+site.id" target="_blank" rel="noopener"><Smartphone :size="19"/>手机巡站 ↗</a>
    </nav>
    <footer>
      <span><ShieldCheck :size="17"/> {{label}}　审核版</span>
      <button type="button" class="credit" title="作者与联系方式" translate="no" @click="about?.open()">
        © 2026 {{ author.name }} · {{ license }}<br/>{{ author.email }}
      </button>
      <button v-if="user&&!user.demo" class="logout" @click="logout"><LogOut :size="16"/>退出</button>
    </footer>
  </aside>
  <div class="workspace" :inert="drawer">
    <header class="toolbar">
      <button class="mobile" v-if="!patrolBill" ref="navButton" aria-controls="sidebar" @click="openDrawer" aria-label="打开导航" :aria-expanded="drawer"><PanelLeft/></button>
      <div class="site-select" v-if="pendingSite" role="status">
        <b class="site-id">#{{pendingSite.id}}</b><span class="site-name">正在切换至 {{pendingSite.name}}</span>
      </div>
      <div class="site-select" v-else-if="site">
        <button class="site-id" type="button" :title="site.name" aria-label="查看电站全称" :disabled="busy" @click="stationInfo?.showModal()">#{{site.id}}</button>
        <div class="site-choice">
          <span class="site-name" aria-hidden="true"><span>{{stationTitle.head}}</span><b>{{stationTitle.tail}}</b></span>
          <ChevronsUpDown :size="15"/>
          <select aria-label="当前电站" :title="site.name" :value="site.id" :disabled="busy||offline||!!marketSubmitting" @change="switchSite">
            <option v-for="s in stations" :key="s.id" :value="s.id">#{{s.id}} · {{s.name}}</option>
          </select>
        </div>
      </div>
      <button v-if="writable&&!invalid&&!busy" class="addsite" @click="openStation" aria-label="新建电站" title="新建电站"><span v-if="hasDraft" aria-label="有建站草稿">续</span><Plus v-else :size="17"/></button>
      <div class="spacer"></div>
      <span class="mode" v-if="user"><i></i>{{label}}</span>
      <button v-if="active!=='market'" class="iconbtn" aria-label="刷新数据" title="刷新数据" @click="reload" :disabled="busy"><RefreshCw :size="18"/></button>
      <a v-if="patrolBill" :href="'/mobile/?duty=5#station='+site?.id+'&tab=market'">返回巡站</a>
      <button v-else class="iconbtn" aria-label="打开告警" @click="go('incidents')"><Bell :size="19"/></button>
    </header>
    <main ref="main" tabindex="-1" id="main">
      <StationNews v-if="dutyAvailable&&site&&user?.demo&&!patrolBill&&active!=='shift'" :site="site.id" actor="desk" :offline="offline||busy" @enter="go('shift')"/>
      <div v-if="active!=='shift'||!site||invalid" class="pagehead"><div><h1>{{title}}</h1>
        <p v-if="site&&!pendingSite" class="muted">{{validZone(site.zone)?site.zone:'时区不兼容，按 UTC 显示'}}　{{user?.demo?'演示回放':'站点时间'}}</p></div>
        <button v-if="site&&!invalid&&active==='overview'" class="btn primary" @click="go('market')"><ChartNoAxesCombined :size="18"/>交易工作台</button>
      </div>
      <p v-if="marketSubmitting" class="readonly-note" role="status">{{marketSubmitting}}，请稍候</p>
      <p v-if="offline&&site&&!pendingSite" class="history-note" role="status">
        <span>{{!online?'当前离线':'等待重新核对'}} · 只读 · 上次同步 {{synced}}</span>
        <button class="link" :disabled="busy||!online" @click="load(true)">{{busy?'核对中…':'重新连接'}}</button>
      </p>
      <div v-if="busy&&!refreshing" role="status" class="empty">正在读取站点数据…</div>
      <div v-else-if="error" role="alert">{{error}} <button class="btn" @click="load()">重试</button></div>
      <section v-else-if="invalid" class="panel empty">
        <p role="alert">{{invalid==='station'?'原电站不可用，请重新选择电站。':'原设备不可用，请重新选择设备或电站。'}}</p>
        <select v-if="invalid==='station'&&stations.length" aria-label="重新选择电站" @change="switchSite">
          <option disabled selected value="">选择电站</option>
          <option v-for="s in stations" :key="s.id" :value="s.id">{{s.name}}</option>
        </select>
        <select v-if="invalid==='device'&&devices.length" aria-label="重新选择设备" @change="navigate('overview',($event.target as HTMLSelectElement).value)">
          <option disabled selected value="">选择设备</option>
          <option v-for="d in devices" :key="d.id" :value="d.code">{{d.code}} · {{d.name}}</option>
        </select>
        <button v-if="invalid==='device'&&site" class="btn" @click="navigate('devices')">查看本站设备</button>
        <button class="btn" @click="load()">重新检查</button>
      </section>
      <div v-else-if="!site" class="panel empty">当前没有电站。
        <button v-if="writable" class="btn primary" @click="openStation">新建电站</button>
      </div>
      <template v-else>
        <ShiftDesk v-if="active==='shift'&&user" ref="shiftDesk" :key="'shift'+site.id" :site="site" :sites="stations" :actor="user" :offline="offline" :busy="busy" :sync="synced" :local="user.demo" @jump="fromShift" @refresh="reload"/>
        <!-- 仅在同站总览和台账间复用图表。 -->
        <KeepAlive v-if="active==='overview'||active==='devices'" :key="site.id">
          <Overview v-if="active==='overview'" :offline="offline" :refreshing="refreshing" @stale="stale=true" :at="at" :field="field" @metric="chooseMetric" @pick="chooseTime" :selected="selected" :demo="!!user?.demo" :station="site" :devices="devices" :incidents="incidents" :active-count="incidentCounts?.active" @jump="jump"/>
        </KeepAlive>
        <p class="readonly-note" v-if="readOnlyMarket" role="status">巡站账单 · 只读</p>
        <Market v-if="active==='market'" @submitting="marketSubmitting=$event" :initial-date="marketDate" :initial-version="marketVersion" @date="chooseDate" @dirty="marketDirty=$event" :station="site" :writable="user?.role==='operator'&&!readOnlyMarket" :offline="offline" :demo="!!user?.demo"/>
        <Operations v-else-if="active!=='overview'&&active!=='shift'" ref="operations" @source="viewDutySource" @reconnect="!busy&&load(true)" :offline="offline" :ledger="ledger" :key="active+':'+site.id" :tab="active" :station="site" :writable="writable||(!offline&&active==='incidents'&&user?.role==='inspector')" :devices="devices" :incidents="incidents" :incident-counts="incidentCounts" @change="reload" @view="c=>go('overview',c)"/>
      </template>
    </main>
  </div>
  <dialog ref="stationInfo" aria-labelledby="station-full">
    <div v-if="site" class="entry station-info">
      <h2 id="station-full">电站 #{{site.id}}</h2>
      <strong>{{site.name}}</strong>
      <p>{{site.zone}} · {{site.powerKw}} kW · {{site.capacityKwh}} kWh</p>
      <button class="btn" @click="stationInfo?.close()">关闭</button>
    </div>
  </dialog>
  <dialog ref="create" aria-labelledby="create-title" class="station-dialog" @cancel="saving&&$event.preventDefault()">
    <form @submit.prevent="saveStation" novalidate class="station-form">
      <h2 id="create-title">{{offline?'离线 · 暂停保存':verifyStation?'核对建站结果':'新建电站'}}</h2>
      <div class="entry station-fields">
        <label>站点名称<input required :disabled="stationLocked" name="station" v-model.trim="draft.name" :aria-invalid="badField==='station'"/></label>
        <label>时区<input required :disabled="stationLocked" name="zone" v-model.trim="draft.zone" :aria-invalid="badField==='zone'"/></label>
        <label>额定功率 kW<input required :disabled="stationLocked" min="0.001" max="100000000" step="0.001" type="number" v-model.number="draft.powerKw" name="power" aria-describedby="rated-range" :aria-invalid="badField==='power'"/></label>
        <label>额定容量 kWh<input required :disabled="stationLocked" min="0.001" max="100000000" step="0.001" type="number" v-model.number="draft.capacityKwh" name="capacity" aria-describedby="rated-range" :aria-invalid="badField==='capacity'"/></label>
        <small class="muted" id="rated-range">功率和容量均为 0.001 至 100000000，最多 3 位小数。</small>
        <button v-if="hasDraft" class="link" type="button" :disabled="saving" @click="discardStation">放弃{{verifyStation?'核对信息':'草稿'}}</button>
      </div>
      <p v-if="formError" role="alert" :class="{matched:foundStation && foundStation.zone===draft.zone && foundStation.powerKw===draft.powerKw && foundStation.capacityKwh===draft.capacityKwh}">{{formError}}</p>
      <div class="actions"><button class="btn" type="button" :disabled="saving" @click="create?.close()">{{hasDraft?'暂存并关闭':'取消'}}</button>
        <button v-if="foundStation" class="btn" type="button" @click="editStation">改名</button>
        <button v-if="foundStation" class="btn primary" type="button" :disabled="offline" @click="enterStation(foundStation.id)">打开 #{{foundStation.id}}</button>
        <button v-else-if="verifyStation" class="btn primary" type="button" :disabled="saving||offline" @click="checkStation">{{saving?'核对中…':'核对建站结果'}}</button>
        <button v-else class="btn primary" :disabled="saving||offline">{{saving?'保存中…':'保存电站'}}</button></div>
    </form>
  </dialog>
</div>
<AboutProject ref="about" logo="/onf.svg"/>
</template>
