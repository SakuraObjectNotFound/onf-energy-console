// SPDX-FileCopyrightText: 2026 object not found
// SPDX-License-Identifier: MIT
// 同一标签页在 AI 和常规栏目之间共用订阅，身份退出由 clearQuestions 清理。
export function channel(actor:string,site:number){
 const key='onf:notify:'+actor+':'+site
 function enabled(){
  try{return !!sessionStorage.getItem(key)&&'Notification' in window&&Notification.permission==='granted'}catch{return false}
 }
 function toggle(on:boolean,latest?:string){
  if(on)sessionStorage.setItem(key,latest||'-')
  else sessionStorage.removeItem(key)
 }
 function deliver(items:{id:string;unread:boolean}[],open:()=>void){
  if(!items.length||!enabled())return
  const previous=sessionStorage.getItem(key)
  const id=items[0].id
  if(previous===id)return
  const stop=items.findIndex(m=>m.id===previous)
  const count=items.slice(0,stop<0?items.length:stop).filter(m=>m.unread).length
  if(!count){toggle(true,id);return}
  const n=new Notification('ONF 储能 · 新提醒',{body:'有 '+count+' 条新提醒，请在应用内查看。',tag:id})
  n.onclick=()=>{window.focus();if(enabled())open();n.close()}
  toggle(true,id)
 }
 return {enabled,toggle,deliver}
}
