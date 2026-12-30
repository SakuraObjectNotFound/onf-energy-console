<!-- SPDX-FileCopyrightText: 2026 object not found
     SPDX-License-Identifier: MIT -->
<script setup lang="ts">
import {ref,onMounted,onBeforeUnmount,watch} from 'vue'
import {channel} from './notifications'
import {reconcilePack} from './planner'
import {Bell} from 'lucide-vue-next'
const props=defineProps<{site:number;actor:string;offline:boolean}>()
const emit=defineEmits<{enter:[]}>()
const tasks=ref<number[]>([]),notes=ref(0)
let timer=0,seq=0
async function read(){
 const page=channel(props.actor,props.site)
 if(props.offline||document.hidden&&!page.enabled())return
 const current=++seq
 try{
  const r=await fetch('/shift/'+props.site+'/revision',{headers:{'X-ONF-Energy':'1','X-ONF-Profile':props.actor},cache:'no-store',signal:AbortSignal.timeout(4000)})
  if(!r.ok)return
  const data=await r.json()
  if(current===seq){tasks.value=data.alerts||[];notes.value=data.notices||0
   reconcilePack(props.actor,props.site,data.valid||[])
   page.deliver(data.messages||[],()=>{if(current<=seq){sessionStorage.setItem('onf:notice:'+props.actor+':'+props.site,'inbox');emit('enter')}})
  }
 }catch{}
}
function open(){
 try{sessionStorage.setItem('onf:notice:'+props.actor+':'+props.site,String(tasks.value[0]||'inbox'))}catch{}
 emit('enter')
}
watch(()=>[props.site,props.actor,props.offline],()=>{tasks.value=[];notes.value=0;seq++;void read()})
onMounted(()=>{void read();timer=window.setInterval(read,4500);document.addEventListener('visibilitychange',read)})
onBeforeUnmount(()=>{seq++;clearInterval(timer);document.removeEventListener('visibilitychange',read)})
</script>
<template>
<button type="button" v-if="tasks.length||notes" class="onf-news" :disabled="offline" @click="open">
 <Bell :size="16"/><span role="status">待我处理 · {{tasks.length}} 项核查 · {{notes}} 条新提醒</span> 查看 →
</button>
</template>
<style scoped>
.onf-news{margin:8px 0;padding:9px 12px;min-height:44px;display:flex;gap:7px;flex-wrap:wrap;align-items:center;justify-content:center;border:1px solid #cfe2dc;border-radius:10px;background:#eaf6f2;color:#086653;width:100%;font-size:14px;cursor:pointer}
</style>
