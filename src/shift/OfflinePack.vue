<!-- SPDX-FileCopyrightText: 2026 object not found
     SPDX-License-Identifier: MIT -->
<script setup lang="ts">
import {ref,onMounted,onBeforeUnmount} from 'vue'
import {kinds,num} from './analysis'
import type {Task,Site} from './analysis'
const props=defineProps<{actor:string;site?:Site;task?:Task;disabled?:boolean}>()
const saved=ref<{key:string;label:string;expires:number;at:number}[]>([]),msg=ref('')
const stamp=(n:number)=>new Date(n).toLocaleString('zh-CN',{hour12:false})
function load(){
 saved.value=[]
 try{
  for(const key of Object.keys(localStorage).filter(k=>k.startsWith('onf:pack:'+props.actor+':'))){
   const item=JSON.parse(localStorage.getItem(key)||'null')
   if(!item||item.expires<=Date.now()){localStorage.removeItem(key);continue}
   if(!props.site||key.endsWith(':'+props.site.id))saved.value.push({...item,key})
  }
 }catch{msg.value='本机存储不可用。'}
}
function store(){
 const t=props.task,s=props.site
 if(!t||!s||props.disabled||!confirm('在本浏览器保存本站当前任务的编号、指标与原读数 24 小时？将替换本站旧副本。共用设备请勿保存。'))return
 const label=s.name+' · #'+t.id+' · '+t.code+' · '+t.day+' '+String(Math.floor(t.point/4)).padStart(2,'0')+':'+String(t.point%4*15).padStart(2,'0')+' · '+kinds[t.metric][0]+' '+num(t.value)+' '+kinds[t.metric][1]
 try{localStorage.setItem('onf:pack:'+props.actor+':'+s.id,JSON.stringify({id:t.id,label,at:Date.now(),expires:Date.now()+86400000}));load()}catch{msg.value='无法保存任务包。'}
}
function remove(key:string){localStorage.removeItem(key);load()}
onMounted(()=>{load();window.addEventListener('onf-pack',load);window.addEventListener('storage',load)})
onBeforeUnmount(()=>{window.removeEventListener('onf-pack',load);window.removeEventListener('storage',load)})
</script>
<template>
<div class="pack">
 <button class="sh-link" v-if="task" :disabled="disabled" @click="store">保存只读离线任务包</button>
 <p v-else-if="!saved.length">此身份没有离线任务。样例不包含本人记录。</p>
 <div v-for="item in saved" :key="item.key"><b>历史快照 · 只读，归属待联网核验</b><p>{{item.label}}</p><small>保存于 {{stamp(item.at)}} · 到期 {{stamp(item.expires)}}</small><button class="sh-link" @click="remove(item.key)">移除副本</button></div>
 <p v-if="msg">{{msg}}</p>
</div>
</template>
<style scoped>
.pack{font-size:13px;color:#4b6564;text-align:left;overflow-wrap:anywhere;max-width:100%}
.pack div{padding:10px;background:#f3f8f7;border-radius:9px;margin:8px 0}
.pack button{min-height:44px;color:#006856;border:0;background:transparent;padding:4px 8px}
</style>
