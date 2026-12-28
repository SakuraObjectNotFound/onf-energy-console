<!--
  SPDX-FileCopyrightText: 2026 object not found
  SPDX-License-Identifier: MIT
-->

<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue'
import { startTime, type Version } from './MarketData'

defineProps<{
  lines: NonNullable<Version['settlement']>['lines']
  plan: Version['plan']
}>()

const money = new Intl.NumberFormat('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const list = ref<HTMLElement>()
let anchor: HTMLDetailsElement | undefined

// 短横屏由外层滚动。跨过断点时忽略已失效滚动区的复位事件。
function scrollerOf(root: HTMLElement) {
  return root.parentElement?.classList.contains('quote-body') && getComputedStyle(root).overflowY === 'visible'
    ? root.parentElement : root
}

function remember(event: Event) {
  const root = list.value
  if (!root) return
  const scroller = scrollerOf(root)
  if (event.target !== scroller || !scroller.clientHeight) return
  const bounds = scroller.getBoundingClientRect()
  const top = root.firstElementChild!.getBoundingClientRect().bottom
  const active = document.activeElement?.closest('details')
  if (active && root.contains(active)) {
    const label = active.firstElementChild!.getBoundingClientRect()
    if (label.top >= top - 1 && label.bottom <= bounds.bottom + 1) {
      anchor = active
      return
    }
  }
  if (scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop < 2) {
    anchor = root.lastElementChild as HTMLDetailsElement
    return
  }
  const row = document.elementFromPoint(bounds.left + 12, top + 2)?.closest('details')
  anchor = row && root.contains(row) ? row : undefined
}

const resize = new ResizeObserver(() => {
  if (anchor && list.value?.contains(anchor)) reveal(anchor)
})
let body: HTMLElement | undefined
onMounted(() => {
  const root = list.value
  if (!root) return
  resize.observe(root)
  if (root.parentElement?.classList.contains('quote-body')) {
    body = root.parentElement
    resize.observe(body)
    body.addEventListener('scroll', remember, { passive: true })
  }
})
onUnmounted(() => {
  resize.disconnect()
  body?.removeEventListener('scroll', remember)
})

// 在滚动区底部展开时，把所选时刻和明细一起带到列标题下方。
function reveal(item: HTMLDetailsElement) {
  const root = item.parentElement!
  const scroller = scrollerOf(root)
  if (scroller.scrollHeight > scroller.clientHeight) {
    const bounds = scroller.getBoundingClientRect()
    const row = item.getBoundingClientRect()
    const top = bounds.top + root.firstElementChild!.clientHeight + 1
    if (row.bottom > bounds.bottom || row.top < top) scroller.scrollTop += row.top - top
  } else if (item.open && (item.getBoundingClientRect().bottom > window.innerHeight || item.getBoundingClientRect().top < 0)) {
    item.scrollIntoView({ block: 'center' })
  }
}
function toggle(event: Event) {
  const row = event.currentTarget as HTMLDetailsElement
  if (row.open) {
    anchor = row
    reveal(row)
  }
}
</script>

<template>
  <section ref="list" class="breakdown" aria-label="逐段核对" @scroll.passive="remember">
    <div class="labels">
      <span>时刻</span>
      <span class="bid">申报 kW</span><span class="bid">申报单价</span>
      <span class="bid">计划 kWh</span><span class="bid">段末 SOC</span>
      <span class="calc">计划 / 元</span><span class="meter">实测 kW</span>
      <span class="calc">偏差 kWh</span><span class="meter">偏差单价</span>
      <span>偏差 / 元</span><span>合计 / 元</span>
    </div>
    <details v-for="line in lines" :key="line.slot" @toggle="toggle">
      <summary>
        <span>{{ startTime(line.slot - 1) }}</span>
        <span class="bid">{{ plan.points[line.slot - 1].powerKw }}</span>
        <span class="bid">{{ plan.points[line.slot - 1].price }}</span>
        <span class="bid">{{ plan.points[line.slot - 1].kwh }}</span>
        <span class="bid">{{ plan.points[line.slot - 1].endSoc }}%</span>
        <span class="calc">{{ money.format(plan.points[line.slot - 1].amount) }}</span>
        <span class="meter">{{ line.actualKw }}</span>
        <span class="calc">{{ line.deviationKwh }}</span>
        <span class="meter">{{ line.deviationPrice }}</span>
        <span>{{ money.format(line.adjustment) }}</span>
        <b>{{ money.format(line.amount) }}</b>
      </summary>
      <dl>
        <dt>实测功率</dt><dd>{{ line.actualKw }} kW</dd>
        <dt>偏差电量</dt><dd>{{ line.deviationKwh }} kWh</dd>
        <dt>偏差单价</dt><dd>{{ line.deviationPrice }} 元/kWh</dd>
        <dt>计划金额</dt><dd>{{ money.format(plan.points[line.slot - 1].amount) }} 元</dd>
        <dt>申报功率</dt><dd>{{ plan.points[line.slot - 1].powerKw }} kW</dd>
        <dt>申报单价</dt><dd>{{ plan.points[line.slot - 1].price }} 元/kWh</dd>
        <dt>计划电量</dt><dd>{{ plan.points[line.slot - 1].kwh }} kWh</dd>
        <dt>段末 SOC</dt><dd>{{ plan.points[line.slot - 1].endSoc }}%</dd>
      </dl>
    </details>
  </section>
</template>

<style scoped>
.breakdown { container-type: inline-size; border: 1px solid var(--line); border-radius: 8px; font-size: 13px }
.labels, summary {
  display: grid; align-items: center; gap: 4px;
  grid-template-columns: 56px; grid-auto-flow: column; grid-auto-columns: minmax(0,1fr);
  padding: 8px; text-align: right; overflow-wrap: anywhere;
}
.meter, .calc, .bid { display: none }
@container (min-width: 460px) {
  .meter { display: block }
}
@container (min-width: 650px) {
  .calc { display: block }
}
@container (min-width: 970px) {
  .bid { display: block }
}
.labels { position: sticky; top: 0; background: #eff5f8; color: #41566c; font-weight: 600; z-index: 1 }
.labels span:first-child, summary span:first-child { text-align: left }
summary { min-height: 44px; cursor: pointer; list-style: none; scroll-margin-top: 36px }
summary::-webkit-details-marker { display: none }
summary span:first-child::before { content: '▸'; display: inline-block; width: 12px; color: var(--accent) }
details[open] summary span:first-child::before { content: '▾' }
details + details { border-top: 1px solid var(--line) }
details[open] { background: var(--soft) }
summary:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px }
dl { display: grid; grid-template-columns: auto minmax(0,1fr); gap: 6px; margin: 0; padding: 0 8px 12px }
dt { color: var(--muted) }
dd { margin: 0; text-align: right; overflow-wrap: anywhere }
@container (min-width: 540px) {
  dl { grid-template-columns: repeat(2, auto minmax(0, 1fr)); column-gap: 18px; padding: 4px 16px 12px }
  summary { min-height: 38px }
}
</style>
