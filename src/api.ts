// SPDX-FileCopyrightText: 2026 object not found
// SPDX-License-Identifier: MIT

export type Station = { id:number; name:string; zone:string; powerKw:number; capacityKwh:number }
export type Device = { id:number; code:string; name:string; kind:string }
export type Identity = { tenant:number; role:'operator'|'viewer'|'inspector'; actor:string; demo:boolean }
export type Sample = {
  deviceCode:string; ts:number; powerKw:number|null; soc:number|null; temperatureC:number|null
  loadKw:number|null; pvKw:number|null; gridKw:number|null
}
export type Incident = {
  id:number; deviceCode:string; rule:string; reading:number; openedMs:number; recoveredMs:number|null
  historical?:boolean; detectedThroughMs?:number|null
  ackMs:number|null; ackBy:string|null; note:string|null
}
export interface Audit { id:number; who:string; action:string; detail:string; ts:number }
let credential=''
export function authorize(value:string) {credential=value.trim()}
export class ApiError extends Error {
  readonly status:number
  constructor(status:number,message:string){super(message);this.status=status}
}
export async function api<T>(path:string, method='GET', body?:unknown, signal?:AbortSignal):Promise<T> {
  if (!path.startsWith('/api/')) throw Error('接口路径无效')
  const headers: Record<string,string>={'X-ONF-Energy':'1'}
  if (body!==undefined) headers['Content-Type']='application/json'
  if (credential) headers.Authorization='Bearer '+credential
  const identity=credential
  const request=new AbortController()
  const abort=()=>request.abort()
  if(signal?.aborted)abort()
  else signal?.addEventListener('abort',abort,{once:true})
  const timer=setTimeout(abort,20000)
  let res:Response, text:string
  try {
    res=await fetch(path,{method,headers,body:JSON.stringify(body),redirect:'error',cache:'no-store',signal:request.signal})
    text=await res.text()
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort',abort)
  }
  if (!res.ok) {
    if(res.status===401&&identity===credential&&!signal?.aborted&&path!=='/api/me'&&typeof window!=='undefined'){
      window.dispatchEvent(new Event('onf-unauthorized'))
    }
    let reason=''
    try {reason=JSON.parse(text).message} catch {}
    const fallback:Record<number,string>={400:'输入格式有误，请核对各字段',401:'请使用有效的访问令牌',403:'当前身份没有操作权限',404:'没有找到对应记录',409:'记录已更新，请刷新后重试'}
    throw new ApiError(res.status,reason || fallback[res.status] || '服务暂时不可用，请稍后重试')
  }
  return (text?JSON.parse(text):undefined) as T
}
export const readApi=<T>(path:string,signal:AbortSignal)=>api<T>(path,'GET',undefined,signal)
export const message=(e:unknown)=> e instanceof ApiError ? e.message : '连接失败，请检查服务状态后重试'
const formats=new Map<number,Intl.NumberFormat>()
export function num(v?:number|null, digits=1){
  if(v==null)return '—'
  if(!formats.has(digits))formats.set(digits,new Intl.NumberFormat('zh-CN',{maximumFractionDigits:digits}))
  return formats.get(digits)!.format(v)
}
// 接近阈值或零时保留有效位，避免四舍五入改变读数含义。
export function reading(v?:number|null,digits=1){
  if(v==null)return '—'
  if(v!==0&&Math.abs(v)<0.5*10**(-digits))return String(v)
  if([15,20,42,45].some(x=>v!==x&&Math.abs(v-x)<0.5*10**(-digits)))return String(v)
  return num(v,digits)
}
const clocks=new Map<string,Intl.DateTimeFormat>()
export function validZone(zone:string) {
  try { new Intl.DateTimeFormat('zh-CN',{timeZone:zone}); return true } catch {return false}
}
export function stamp(t:number,zone:string,short=false){
  const key=zone+(short?'/axis':'/full')
  if(!clocks.has(key))clocks.set(key,new Intl.DateTimeFormat('zh-CN',{
    timeZone:validZone(zone)?zone:'UTC',hourCycle:'h23',hour:'2-digit',minute:'2-digit',
    ...(short?{}:{year:'numeric',month:'2-digit',day:'2-digit',second:'2-digit',timeZoneName:'shortOffset'} as const)
  }))
  const parts=Object.fromEntries(clocks.get(key)!.formatToParts(t).map(p=>[p.type,p.value]))
  const hm=parts.hour+':'+parts.minute
  const sub=t%1000?'.'+String(t%1000).padStart(3,'0'):''
  return short?hm:[parts.year+'/'+parts.month+'/'+parts.day,hm+':'+parts.second+sub,parts.timeZoneName].join(' ')
}
export const activeIncident=(i:Incident)=>!i.historical&&i.recoveredMs==null
export function ageLabel(ts:number,now:number){
  return ts>now+30000?'设备时钟超前':now-ts>900000?'旧样本 · 超过 15 分钟':'最近采样'
}
export const ruleName=(i:Incident)=>i.rule==='HIGH_TEMP'?'温度偏高':'荷电状态偏低'
export const unitName=(i:Incident)=>i.rule==='HIGH_TEMP'?'°C':'%'
