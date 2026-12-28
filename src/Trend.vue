<!--
  SPDX-FileCopyrightText: 2026 object not found
  SPDX-License-Identifier: MIT
-->

<script setup lang="ts">
import {computed,onBeforeUnmount, onMounted, ref, watch} from 'vue'
import {init,use,type ECharts} from 'echarts/core'
import {CanvasRenderer} from 'echarts/renderers'
import {LineChart} from 'echarts/charts'
import {GridComponent,LegendComponent,TooltipComponent} from 'echarts/components'
import {metrics,plotPoints,type Metric} from './telemetry'
import {stamp,type Sample} from './api'
use([CanvasRenderer,LineChart,GridComponent,LegendComponent,TooltipComponent])
const props=defineProps<{rows:Sample[];zone:string;offsets:boolean;at:number;active:boolean;metric?:Metric}>()
const emit=defineEmits<{pick:[n:number]}>()
const box=ref<HTMLDivElement>()
let chart:ECharts
let observer:ResizeObserver
let ratio=0,selected:Record<string,boolean>={}
let scaleQuery:MediaQueryList|undefined
const points=computed(()=>plotPoints(props.rows))
// 定位线独立于所有图例，断点也计入横轴位置。
const fraction=computed(()=>points.value.length<2 ? .5 :
  Math.max(0,points.value.findIndex(p=>p.index===props.at))/(points.value.length-1))
let rendered:{rows:Sample[];zone:string}|undefined
function paint(){
  if(!chart||!props.active||!props.rows.length)return
  if(rendered?.rows===props.rows&&rendered.zone===props.zone)return
  const series=props.metric?[[props.metric,metrics[props.metric].title,metrics[props.metric].color]] as const:[['pvKw','光伏','#d4871a'],['loadKw','负荷','#7565ba'],['gridKw','电网','#3877db'],['powerKw','储能','#007d70']] as const
  const data=points.value
  const last=props.rows[props.rows.length-1]
  const multiDay=stamp(last.ts,props.zone).slice(0,10)!==stamp(props.rows[0].ts,props.zone).slice(0,10)
  const labels=data.map(({reading:r})=>r ? stamp(r.ts,props.zone) : '间断')
  chart.setOption({
    animation:false,grid:{left:54,right:26,bottom:34,top:43},
    legend:{selected,top:2,right:14,itemHeight:8,itemWidth:13,textStyle:{color:'#3b5065'},icon:'roundRect'},
    tooltip:{trigger:'axis',confine:true,renderMode:'richText',formatter:undefined},
    xAxis:{type:'category',boundaryGap:false,axisLine:{show:false},axisTick:{show:false},
      axisLabel:{color:'#536981',hideOverlap:true,formatter:(v:string)=>v==='间断'?v:v.slice(multiDay?5:11,16)+(props.offsets?' '+v.split(' ')[2]:'')},data:labels},
    yAxis:{type:'value',axisLabel:{color:'#536981'},splitLine:{lineStyle:{color:'#e6edf5'}}},
    series:series.map(([key,name,color],i)=>({
      type:'line',name,color,showSymbol:data.length!==props.rows.length||props.rows.length<3,symbol:'circle',symbolSize:7,
      connectNulls:false,data:data.map(p=>p.reading?.[key]??null),lineStyle:{width:2.2},step:i===3?'end':false,
      areaStyle:i===0?{opacity:.08}:undefined
    }))
  })
  rendered={rows:props.rows,zone:props.zone}
}
function resize(){
  const target=box.value
  if(!props.active||!target?.clientWidth||!target.clientHeight)return
  // ECharts 在创建画布时绑定像素比。切换缩放或显示器时保留图例和采样。
  if(!chart||ratio!==pixelRatio()){
    chart?.dispose()
    rendered=undefined
    mountChart()
  }else if(target.clientWidth!==chart.getWidth()||target.clientHeight!==chart.getHeight())chart.resize()
}
function pixelRatio(){
  const memory=(navigator as Navigator & {deviceMemory?:number}).deviceMemory
  const dpr=window.devicePixelRatio||1
  const limited=memory!==undefined ? memory<=4 : window.matchMedia('(pointer:coarse)').matches
  return limited?Math.min(2,dpr):dpr
}
function watchScale(){
  scaleQuery?.removeEventListener('change',watchScale)
  scaleQuery=window.matchMedia('(resolution: '+(window.devicePixelRatio||1)+'dppx)')
  scaleQuery.addEventListener('change',watchScale)
  resize()
}
function mountChart(){
  ratio=pixelRatio()
  chart=init(box.value!,undefined,{devicePixelRatio:ratio})
  chart.on('legendselectchanged',e=>{selected={...(e as {selected:Record<string,boolean>}).selected}})
  chart.getZr().on('click',(p)=>{
    const point=[p.offsetX,p.offsetY]
    if(chart.containPixel('grid',point)){
      const idx=chart.convertFromPixel({xAxisIndex:0},p.offsetX)
      const picked=points.value[idx]
      if(picked?.reading)emit('pick',picked.index)
    }
  })
  paint()
}
onMounted(()=>{
  observer=new ResizeObserver(resize)
  observer.observe(box.value!)
  watchScale()
})
watch(()=>props.active,active=>{
  if(!active){observer?.disconnect();return}
  observer.observe(box.value!)
  resize()
  paint()
},{flush:'post'})
watch(()=>[props.rows,props.zone],paint,{flush:'post'})
onBeforeUnmount(()=>{
  scaleQuery?.removeEventListener('change',watchScale)
  observer?.disconnect()
  chart?.dispose()
})
</script>
<template>
  <div class="plot">
    <div ref="box" class="chart" role="img" :aria-label="(metric?metrics[metric].title+'趋势':'光伏、负荷、电网与储能功率曲线')+'。'+stamp(rows[at].ts,zone)+'。可用上方时间滑块查看读数。'"></div>
    <div class="marker" aria-hidden="true" :style="{left:'calc(54px + (100% - 80px) * '+fraction+')'}"></div>
  </div>
</template>
<style scoped>
.plot,.chart{width:100%;height:100%;position:relative}
.marker{position:absolute;top:43px;bottom:34px;border-left:1px dashed #416780;pointer-events:none}
</style>
