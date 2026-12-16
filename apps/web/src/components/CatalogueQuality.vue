<template>
  <details class="catalogue-audit">
    <summary>{{ t('publication.audit') }}</summary>
    <p>{{ t('publication.auditHint') }}</p>
    <div class="controls">
      <button v-if="!running" type="button" @click="scan">{{ t('publication.scan') }}</button>
      <button v-else type="button" @click="cancel">{{ t('publication.stop') }}</button>
      <span v-if="running || done" role="status">{{ t('publication.progress', { n: checked, m: issues.length }) }}</span>
      <button v-if="done && issues.length" type="button" @click="download">{{ t('publication.exportIssues') }}</button>
    </div>
    <p v-if="failed" role="alert">{{ t('publication.scanFailed') }}</p>
    <template v-if="done && issues.length">
      <ul>
        <li v-for="item in issues.slice(offset, offset + limit)" :key="item.id">
          <router-link :to="'/papers/' + encodeURIComponent(item.id)">{{ item.title }}</router-link>
          <div>{{ t(item.conflict ? 'publication.conflict' : 'publication.missing') }} · {{ labels(item) }}</div>
        </li>
      </ul>
      <div v-if="issues.length > limit" class="controls">
        <button type="button" :disabled="offset === 0" @click="offset -= limit">{{ t('bibliography.previous') }}</button>
        <span>{{ offset / limit + 1 }} / {{ Math.ceil(issues.length / limit) }}</span>
        <button type="button" :disabled="offset + limit >= issues.length" @click="offset += limit">{{ t('bibliography.next') }}</button>
      </div>
    </template>
  </details>
</template>

<script setup lang="ts">
import { onBeforeUnmount, ref, shallowRef } from 'vue'
import { useI18n } from 'vue-i18n'
import { scanCatalogue, type CatalogueIssue } from '@/api/bibliography'

const props = defineProps<{ slug: string }>()
const { t } = useI18n()
const issues = shallowRef<CatalogueIssue[]>([])
const checked = ref(0)
const running = ref(false)
const failed = ref(false)
const done = ref(false)
const limit = 10
const offset = ref(0)
let controller: AbortController | undefined
const labels = (item: CatalogueIssue): string => item.fields.map(field => t('publication.field.' + field)).join(' / ')
const cancel = (): void => controller?.abort()
onBeforeUnmount(cancel)
const scan = async (): Promise<void> => {
  if (running.value) return
  controller = new AbortController()
  const { signal } = controller
  running.value = true
  done.value = false
  failed.value = false
  checked.value = 0
  offset.value = 0
  issues.value = []
  let cursor: string | null = null
  try {
    do {
      const page = await scanCatalogue(props.slug, cursor, signal)
      if (signal.aborted) return
      if (page.next && cursor && page.next <= cursor) throw Error('Unexpected cursor')
      checked.value += page.checked
      issues.value.push(...page.items)
      cursor = page.next
    } while (cursor)
    done.value = true
  } catch {
    failed.value = !signal.aborted
  } finally {
    running.value = false
  }
}
const download = (): void => {
  const blob = new Blob([JSON.stringify(issues.value, null, 2)], { type: 'application/json' })
  const link = document.createElement('a')
  const url = URL.createObjectURL(blob)
  link.href = url
  link.download = 'publication-issues.json'
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
</script>

<style scoped>
.catalogue-audit { padding: 14px 16px; border: 1px solid var(--scholar-divider); border-radius: 10px; overflow-wrap: anywhere; }
summary { cursor: pointer; font-weight: 600; color: var(--scholar-text-1); }
p, li div { color: var(--scholar-text-2); font-size: 14px; line-height: 1.6; margin: 6px 0; }
ul { margin: 14px 0; padding: 0; list-style: none; }
li { border-top: 1px solid var(--scholar-divider); padding: 10px 0; }
a { color: var(--scholar-primary); }
.controls { display: flex; align-items: center; gap: 8px 16px; flex-wrap: wrap; }
button { background: var(--color-fill-2); color: var(--scholar-primary); padding: 6px 12px; border-radius: 6px; border: 0; cursor: pointer; }
button:disabled { opacity: 0.55; cursor: default; }
</style>
