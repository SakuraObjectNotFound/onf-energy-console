<!--
  SPDX-FileCopyrightText: 2026 object not found
  SPDX-License-Identifier: MIT
-->

<script setup lang="ts">
import { ref } from 'vue'
import { Copy, X } from 'lucide-vue-next'
import { author, license, version } from '../package.json'

defineProps<{ logo: string; native?: boolean }>()
const panel = ref<HTMLDialogElement>()
const message = ref('')
defineExpose({ open: () => panel.value?.showModal() })

async function copyEmail() {
  try {
    await navigator.clipboard.writeText(author.email)
    message.value = '已复制邮箱'
  } catch {
    message.value = '请选中邮箱后复制'
  }
}
</script>

<template>
  <dialog ref="panel" class="about-onf" aria-labelledby="onf-title" @close="message = ''">
    <div class="headline">
      <img :src="logo" width="48" height="48" alt="" />
      <div translate="no">
        <h2 id="onf-title">ONF Energy</h2>
        <small>v{{ version }} · {{ license }}</small>
      </div>
      <button type="button" aria-label="关闭项目信息" @click="panel?.close()"><X :size="20" /></button>
    </div>
    <div class="contact">作者 <strong translate="no">{{ author.name }}</strong></div>
    <div class="email">
      <span v-if="native" translate="no">{{ author.email }}</span>
      <a v-else :href="'mailto:' + author.email" translate="no">{{ author.email }}</a>
      <button type="button" aria-label="复制邮箱" title="复制邮箱" @click="copyEmail"><Copy :size="17" /></button>
    </div>
    <div class="feedback" role="status">{{ message }}</div>
  </dialog>
</template>

<style scoped>
.about-onf { padding: 22px 22px max(8px, env(safe-area-inset-bottom)); background: #fff; color: #133d38; font-size: 14px }
.headline, .contact, .email { display: flex; align-items: center; gap: 12px }
.headline { border-bottom: 1px solid #dce8e4; padding-bottom: 18px }
.headline h2 { font-size: 20px; margin: 0 0 3px; line-height: 1.25 }
.headline small, .contact { color: #526c67 }
.contact { margin: 17px 0 6px }
.contact strong { color: #123f3a }
.email { gap: 4px; overflow-wrap: anywhere; user-select: text; -webkit-user-select: text }
.email a { color: #076854; text-underline-offset: 3px }
.about-onf button { margin-left: auto; display: grid; place-items: center; flex: 0 0 40px; height: 40px; border-radius: 10px }
.email button, .about-onf button:hover { color: #04604e; background: #e7f5ef }
.feedback { min-height: 20px; color: #0b6953; font-size: 12px }
</style>
