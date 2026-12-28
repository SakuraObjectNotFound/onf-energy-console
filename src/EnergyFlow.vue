<!--
  SPDX-FileCopyrightText: 2026 object not found
  SPDX-License-Identifier: MIT
-->

<script setup lang="ts">
import {computed,ref,onMounted,onBeforeUnmount} from 'vue'
import {reading, type Sample} from './api'
const props=defineProps<{s:Sample}>()
const canvas=ref<SVGSVGElement>()
const pad=ref(0),scale=ref(1)
function font(min:number,base:number,max:number){
  return Math.min(max,Math.max(min,base*scale.value))/scale.value
}
const labels=computed(()=>{
  const {gridKw:g,powerKw:p}=props.s
  return ['光伏出力',g==null?'电网':g<0?'余电上网':'电网购电','厂区负荷',
    p==null?'储能':p<0?'储能充电':p>0?'储能放电':'储能待机']
})
let observer:ResizeObserver|undefined
onMounted(()=>{
  // 加长横向连线，保持设备图标和文字的原始比例。
  observer=new ResizeObserver(([{contentRect:{width,height}}])=>{
    scale.value=width&&height?Math.min(width/708,height/316):1
    pad.value=height?Math.max(0,Math.round(width*158/height-354)):0
  })
  observer.observe(canvas.value!)
})
onBeforeUnmount(()=>observer?.disconnect())
const spread=computed(()=>Math.round(pad.value*.7))
const lines=computed(()=>{
  const x=spread.value
  return [
    {d:'M'+(174-x)+' 79 H250 Q265 79 265 94 V136 Q265 151 280 151 H330',v:props.s.pvKw,c:'#ce7a04'},
    {d:'M'+(174-x)+' 229 H250 Q265 229 265 214 V166 Q265 151 280 151 H330',v:props.s.gridKw,c:'#3167ce'},
    {d:'M'+(534+x)+' 79 H458 Q443 79 443 94 V136 Q443 151 428 151 H378',v:props.s.loadKw==null?null:-props.s.loadKw,c:'#6c60b8'},
    {d:'M'+(534+x)+' 229 H458 Q443 229 443 214 V166 Q443 151 428 151 H378',v:props.s.powerKw,c:'#00796c'}
  ].map((line,i)=>({...line,x:i<2?208-x/2:500+x/2,y:i%2?229:79,left:i<2}))
})
function val(n:number|null){return n==null?'—':reading(Math.abs(n))}
</script>
<template>
<svg ref="canvas" :viewBox="(-pad)+' 0 '+(708+2*pad)+' 316'" class="flow" role="img" :aria-label="'光伏 '+val(s.pvKw)+'，电网 '+reading(s.gridKw)+'，负荷 '+val(s.loadKw)+'，储能放电为正 '+reading(s.powerKw)+' 千瓦'">
 <defs>
  <pattern id="dots" width="17" height="17" patternUnits="userSpaceOnUse"><circle cx="8" cy="8" r="0.9" fill="#cedde9"/></pattern>
  <linearGradient id="sky" x2="0" y2="1"><stop stop-color="#84b9e6"/><stop offset="1" stop-color="#38649d"/></linearGradient>
  <linearGradient id="metal" x2="1" y2="1"><stop stop-color="#f8fcff"/><stop offset="1" stop-color="#bed1e4"/></linearGradient>
 </defs>
 <rect :x="-pad" :width="708+pad*2" height="316" fill="#f7fafc"/><rect :x="-pad" :width="708+pad*2" height="316" fill="url(#dots)"/>
 <g v-for="line in lines" :key="line.d" fill="none" :stroke="line.c">
  <path :d="line.d" stroke-width="4" opacity=".24"/>
  <path v-if="line.v" :d="line.d" stroke-width="3.5" stroke-dasharray="9 12" stroke-linecap="round" class="wire" :style="{animationDirection:line.v>0?'normal':'reverse'}"/>
  <circle v-if="line.v" :cx="line.x" :cy="line.y" r="10" fill="#fff" stroke-width="1.7"/>
  <path v-if="line.v" :transform="'translate('+(line.x)+','+(line.y)+') scale('+((line.left===(line.v>0))?1:-1)+' 1)'" d="M-2.5 -4 L2.5 0 L-2.5 4" stroke-linecap="round" stroke-linejoin="round" stroke-width="2.3"/>
 </g>
 <g transform="translate(354 151)">
  <circle r="39" fill="#e4edf6"/><circle r="31" fill="#183c62" stroke="#fff" stroke-width="4"/>
  <path d="M4-18 -10 2 H-2 L-5 17 11-3 H3Z" fill="#fff"/>
 </g>
 <!-- Distributed rooftop array -->
 <g :transform="'translate('+(70-spread)+' 17)'" stroke-linejoin="round">
  <circle cx="83" cy="18" r="15" fill="#ffca61"/><path d="M83 0V-6 M102 18H109 M97 4L102-1 M67 4L62-1" stroke="#ed9c27" stroke-width="2.5"/>
  <path d="M5 67l57 12 55-16-56-13Z" fill="#dbe6ef"/>
  <path d="M26 43V66M84 48V67M53 52V72" stroke="#6883a2" stroke-width="4"/>
  <path d="M0 49l67 13 36-37-67-12Z" fill="url(#sky)" stroke="#315e8c" stroke-width="2"/>
  <path d="M17 52l35-36m-18 40 35-37M50 59l36-37M12 37l67 13M24 25l67 13" stroke="#d3e8f9" fill="none" stroke-width="1.3"/>
  <path d="M0 49v4l67 13 36-37v-4L67 62Z" fill="#31577f"/>
 </g>
 <!-- Factory -->
 <g :transform="'translate('+(540+spread)+' 13)'" stroke-linejoin="round">
  <path d="M-9 60l65 23 60-19-59-19Z" fill="#dbe6ef"/>
  <path d="M62 40L66 6h13l3 31M30 40l2-26h12l1 31" fill="#b4c6df" stroke="#657ba3" stroke-width="1.4"/>
  <path d="M66 12h13M32 20h12" stroke="#ed9669" stroke-width="6"/>
  <path d="M-1 33l28-9 15 5 20-6 15 6 25-5v36L56 75-1 58Z" fill="url(#metal)" stroke="#637ca1" stroke-width="1.4"/>
  <path d="M56 47l46-23v36L56 75" fill="#8fa9cd"/>
  <path d="M-1 33l46-14v9l-26 10 45-14v8L39 45l45-17 18-4-46 23Z" fill="#486997" stroke="#42638e" stroke-width="1.5"/>
  <path d="M6 46l41 12m-41-4 41 12m17-11 31-14" stroke="#35557f" stroke-width="5" stroke-dasharray="7 3"/>
 </g>
 <!-- Grid -->
 <g :transform="'translate('+(73-spread)+' 165)'">
  <path d="M0 65l60 18 55-16-59-15Z" fill="#dbe6ef"/>
  <g stroke="#54779f" stroke-linejoin="round" stroke-linecap="round" stroke-width="2.6" fill="none">
   <path d="M23 71 50 0 77 71M35 39H65L24 71M65 39 76 70 36 39M34 18H66L15 31H85L34 18M28 18H72L50 5Z"/>
   <path d="M13 31v9m73-9v9M28 18v6m44-6v6" stroke="#3179c6" stroke-width="4"/>
   <path d="M-8 34q12 6 21 6m73 0q10 0 25-6M1 17q11 7 27 7m44 0q14 1 29-6" stroke-width="1.5"/>
  </g>
 </g>
 <!-- Storage cabinet -->
 <g :transform="'translate('+(539+spread)+' 168)'" stroke-linejoin="round">
  <path d="M-5 57l59 22 66-22-64-18Z" fill="#dbe6ef"/>
  <path d="M1 15l44-14 59 15-43 15Z" fill="#f9fcff" stroke="#6b91ad" stroke-width="1.5"/>
  <path d="M1 15l60 16v43L1 57Z" fill="url(#metal)" stroke="#6b91ad" stroke-width="1.5"/>
  <path d="M61 31l43-15v44L61 74Z" fill="#93b1ca" stroke="#6b91ad" stroke-width="1.5"/>
  <path d="M21 21v41M41 27v41M69 31v36m6-38v36m6-38v36m6-38v36m6-38v36" stroke="#6d8fa9" stroke-width="1.7"/>
  <path d="M1 47l60 17 43-15" stroke="#169680" stroke-width="6" fill="none"/>
  <path d="M6 23l9 3m11 3 9 3m11 3 9 3" stroke="#426789" stroke-width="4"/>
  <path d="M35 35 26 44l5 1-1 8 7-10-5-1Z" fill="#007768"/>
 </g>
 <g v-for="(v,i) in [s.pvKw,s.gridKw,s.loadKw,s.powerKw]" :key="i" text-anchor="middle" :transform="'translate('+(i<2?123-spread:592+spread)+','+(i%2?266:115)+')'">
  <text :font-size="font(13,17,20)" fill="#496179">{{labels[i]}}</text>
  <text y="28" font-weight="700"  :font-size="font(15,24,30)" fill="#162e4c">{{val(v)}}<tspan font-weight="500" :font-size="font(12,16,18)"> kW</tspan></text>
 </g>
</svg>
<dl class="compact-flow" aria-label="能量流向读数">
  <div v-for="(v,i) in [s.pvKw,s.gridKw,s.loadKw,s.powerKw]" :key="labels[i]">
    <dt><i :style="{background:lines[i].c}"></i>{{labels[i]}}</dt>
    <dd>{{val(v)}} <small>kW</small></dd>
  </div>
</dl>
</template>
<style scoped>
.flow{width:100%;aspect-ratio:708/316;display:block;border-block:1px solid var(--line);font-variant-numeric:tabular-nums}
@media(prefers-reduced-motion:no-preference){.wire{animation:run 2.4s linear infinite}}
@keyframes run{to{stroke-dashoffset:-42}}
.compact-flow{display:none}
@container (max-width:479px){
  .flow{display:none}
  .compact-flow{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:1px;background:#e0e9ef;border-block:1px solid #e0e9ef}
  .compact-flow div{background:#f7fafc;padding:12px 14px}
  dt{font-size:14px;color:#425d76;display:flex;align-items:center;gap:6px}
  i{width:8px;height:8px;border-radius:50%}
  dd{font-size:clamp(16px,4.6cqw,21px);font-weight:650;margin-top:3px;overflow-wrap:anywhere}
  dd small{font-size:12px;font-weight:500}
}
</style>
