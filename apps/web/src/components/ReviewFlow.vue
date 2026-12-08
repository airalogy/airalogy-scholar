<template>
  <section ref="flowRoot" class="review-flow" :aria-label="t('reviewProgress.title')">
    <p v-if="preview" class="preview-label">{{ t('reviewProgress.preview') }}</p>
    <div class="flow-toolbar">
      <div class="view-switch">
        <a-button :type="view === 'graph' ? 'primary' : 'secondary'" :aria-pressed="view === 'graph'" @click="chooseView('graph')">{{ t('reviewProgress.graph') }}</a-button>
        <a-button :type="view === 'list' ? 'primary' : 'secondary'" :aria-pressed="view === 'list'" @click="chooseView('list')">{{ t('reviewProgress.list') }}</a-button>
      </div>
      <div v-if="view === 'graph' && !compact" class="canvas-tools">
        <a-button :aria-label="t('reviewProgress.zoomOut')" @click="zoomOut()">−</a-button>
        <a-button :aria-label="t('reviewProgress.zoomIn')" @click="zoomIn()">+</a-button>
        <a-button @click="fitView({ padding: 0.15, maxZoom: 1 })">{{ t('reviewProgress.fit') }}</a-button>
      </div>
    </div>
    <p class="flow-hint">{{ t(preview ? 'reviewProgress.previewHint' : compact ? 'reviewProgress.linearHint' : 'reviewProgress.graphHint') }}</p>
    <ol v-if="view === 'graph' && compact" class="stage-track" :aria-label="t('reviewProgress.graph')">
      <li v-for="(stage, index) in stages" :key="stage.id" class="track-stop" :class="tone(stage.status)">
        <div class="track-top"><span class="track-number">{{ String(index + 1).padStart(2, '0') }}</span><span class="track-state">{{ preview ? t('reviewProgress.projected') : statusLabel(stage.status) }}</span></div>
        <h3>{{ stage.label }}</h3>
        <p v-if="stage.detail" class="track-detail">{{ stage.detail }}</p>
        <component :is="task.selectable ? 'button' : 'div'" v-for="task in stage.tasks" :key="task.id" class="track-task" @click="task.selectable && emit('select', task.id)">
          <strong>{{ task.label !== stage.label ? task.label : t('reviewProgress.details') }}</strong>
          <span v-if="task.selectable" aria-hidden="true">→</span>
          <small>{{ task.alert || task.detail }}</small>
        </component>
      </li>
    </ol>
    <div v-else-if="view === 'graph'" ref="canvas" class="flow-canvas">
      <VueFlow :id="flowId" :nodes="diagram.nodes" :edges="diagram.edges" :nodes-draggable="false" :nodes-connectable="false" :edges-updatable="false" :elements-selectable="false" :zoom-on-scroll="false" :prevent-scrolling="false" :min-zoom="0.1" :max-zoom="1.5" fit-view-on-init>
        <template #node-review="{ data }">
          <Handle type="target" :position="Position.Left" class="flow-handle" />
          <component :is="data.selectable ? 'button' : 'div'" class="flow-node nodrag" :class="[tone(data.alert ? 'blocked' : data.status), { 'stage-node': data.stage }]" :title="`${data.label}\n${data.detail}`" @click="data.selectable && emit('select', data.id)">
            <span class="node-status">{{ data.alert || statusLabel(data.status) }}</span>
            <strong>{{ data.label }}</strong>
            <span class="node-detail">{{ data.detail }}</span>
          </component>
          <Handle type="source" :position="Position.Right" class="flow-handle" />
        </template>
      </VueFlow>
    </div>
    <ol v-else class="flow-list">
      <li v-for="stage in stages" :key="stage.id" class="list-stage" :class="tone(stage.status)">
        <h3>{{ stage.label }} <span>{{ preview ? t('reviewProgress.projected') : statusLabel(stage.status) }}</span></h3>
        <p>{{ stage.detail }}</p>
        <ul v-if="stage.tasks.length">
          <li v-for="task in stage.tasks" :key="task.id">
            <component :is="task.selectable ? 'button' : 'div'" class="list-task" @click="task.selectable && emit('select', task.id)">
              <strong>{{ task.label }}</strong><span>{{ task.alert || statusLabel(task.status) }}</span><p>{{ task.detail }}</p>
            </component>
          </li>
        </ul>
      </li>
    </ol>
  </section>
</template>
<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, useId, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { VueFlow, Handle, Position, useVueFlow } from '@vue-flow/core'
import '@vue-flow/core/dist/style.css'
import '@vue-flow/core/dist/theme-default.css'
import { layoutReviewFlow, isCompactReviewPath, type ReviewFlowStage } from '@/utils/review-flow'
const props = defineProps<{ stages: ReviewFlowStage[]; preview?: boolean }>()
const emit = defineEmits<{ select: [id: string] }>()
const { t, te } = useI18n()
const flowId = `review-${useId()}`
const { fitView, zoomIn, zoomOut } = useVueFlow(flowId)
const view = ref<'graph' | 'list'>(typeof matchMedia === 'function' && matchMedia('(max-width: 760px)').matches ? 'list' : 'graph')
const canvas = ref<HTMLElement | null>(null)
const flowRoot = ref<HTMLElement | null>(null)
let manual = false
let widthObserver: ResizeObserver | undefined
const chooseView = (value: 'graph' | 'list'): void => { manual = true; view.value = value }
onMounted(() => {
  if (!flowRoot.value || typeof ResizeObserver === 'undefined') return
  widthObserver = new ResizeObserver(([entry]) => { if (!manual && entry && entry.contentRect.width > 0) view.value = entry.contentRect.width < 600 ? 'list' : 'graph' })
  widthObserver.observe(flowRoot.value)
})
const compact = computed(() => isCompactReviewPath(props.stages))
const diagram = computed(() => compact.value ? { nodes: [], edges: [] } : layoutReviewFlow(props.stages))
const statusLabel = (value: string): string => te(`reviewProgress.states.${value}`) ? t(`reviewProgress.states.${value}`) : t('reviewProgress.states.unknown')
const tone = (status: string): string => status === 'approved' ? 'is-approved' : status === 'pending' ? 'is-pending' : ['changes_requested', 'failed', 'rejected', 'blocked'].includes(status) ? 'is-blocked' : 'is-muted'
let observer: ResizeObserver | undefined
let frame = 0
const fit = (): void => {
  cancelAnimationFrame(frame)
  frame = requestAnimationFrame(() => { void fitView({ padding: 0.15, maxZoom: 1 }) })
}
watch([diagram, view], async () => { await nextTick(); if (view.value === 'graph') fit() })
watch(canvas, element => {
  observer?.disconnect()
  if (element && typeof ResizeObserver !== 'undefined') { observer = new ResizeObserver(fit); observer.observe(element) }
})
onUnmounted(() => { widthObserver?.disconnect(); observer?.disconnect(); cancelAnimationFrame(frame) })
</script>
<style scoped>
.review-flow { min-width: 0; container-type: inline-size; }
.stage-track { list-style: none; display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 205px), 1fr)); gap: 18px; margin: 14px 0 0; padding: 0; }
.track-stop { --stage-tone: #526479; position: relative; min-width: 0; padding: 16px 18px; border: 1px solid var(--scholar-divider); border-top: 3px solid var(--stage-tone); border-radius: 12px; background: #fff; }
.track-stop.is-approved { --stage-tone: #23724e; }
.track-stop.is-pending { --stage-tone: var(--scholar-primary); background: var(--scholar-primary-light); }
.track-stop.is-blocked { --stage-tone: #9d3c27; }
.track-top { display: flex; align-items: center; justify-content: space-between; gap: 8px; color: var(--stage-tone); font-size: 13px; font-weight: 650; }
.track-number { font-variant-numeric: tabular-nums; letter-spacing: .06em; }
.track-state { padding: 2px 8px; border-radius: 99px; background: #edf1f4; }
.is-approved .track-state { background: #e6f4ed; }
.is-pending .track-state { background: #dfeeff; }
.is-blocked .track-state { background: #faeae5; }
@container (min-width: 750px) { .track-stop:not(:last-child)::after { content: '→'; position: absolute; inset-inline-end: -17px; top: calc(50% - 10px); color: var(--scholar-text-2); font: 16px/20px sans-serif; } }
.track-stop h3 { font-size: 18px; line-height: 1.4; margin: 7px 0 1px; color: var(--scholar-text-1); }
.track-detail { color: var(--scholar-text-2); margin: 0; font-size: 13px; }
.track-stop .track-task { box-sizing: border-box; display: grid; grid-template-columns: 1fr auto; align-items: center; gap: 2px 10px; margin-top: 12px; padding: 10px 0 0; border: 0; border-top: 1px solid var(--scholar-divider); border-radius: 0; background: transparent; width: 100%; text-align: start; font: inherit; color: var(--scholar-text-1); }
.track-stop button.track-task { color: var(--scholar-primary); cursor: pointer; }
.track-task small { grid-column: 1/-1; color: var(--scholar-text-2); font-size: 13px; }
.flow-toolbar .view-switch { border: 1px solid var(--scholar-divider); padding: 3px; border-radius: 9px; gap: 2px; }
.flow-toolbar .view-switch :deep(button) { border-radius: 6px; height: 32px; }
.flow-hint { margin: 9px 0; }
@media (max-width: 620px) { .stage-track { grid-template-columns: 1fr; gap: 10px; } }
.flow-toolbar, .view-switch, .canvas-tools { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.flow-toolbar { justify-content: space-between; }
.flow-hint { color: var(--color-text-3); font-size: 13px; line-height: 1.6; }
.preview-label { color: var(--color-text-2); font-weight: 600; }
.flow-canvas { height: clamp(360px, 52vh, 600px); border: 1px solid var(--color-border-2); border-radius: 12px; background: var(--color-fill-1); }
.flow-node { box-sizing: border-box; width: 240px; height: 142px; border: 1px solid var(--color-border-3); border-left: 4px solid var(--color-text-4); border-radius: 10px; background: var(--color-bg-2); padding: 12px 16px; color: var(--color-text-1); text-align: left; display: flex; flex-direction: column; gap: 8px; font: inherit; }
/* Read-only Vue Flow wrappers disable pointer events; explicit task buttons remain interactive. */
button.flow-node, button.list-task { cursor: pointer; pointer-events: auto; }
.is-blocked .node-status { color: rgb(var(--danger-6)); }
button:focus-visible { outline: 3px solid rgb(var(--primary-6)); outline-offset: 3px; }
.flow-node strong, .node-detail { overflow: hidden; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow-wrap: anywhere; line-height: 1.5; }
.node-status { font-size: 12px; color: var(--color-text-2); }
.node-detail { font-size: 12px; color: var(--color-text-3); }
.stage-node { background: var(--color-fill-2); }
.flow-handle { opacity: 0; pointer-events: none; }
.is-approved { border-left-color: rgb(var(--success-6)); }
.is-pending { border-left-color: rgb(var(--primary-6)); }
.is-blocked { border-left-color: rgb(var(--danger-6)); }
.flow-list { padding-left: 24px; }
.list-stage { padding: 12px 16px; margin: 16px 0; border-left: 3px solid var(--color-border-3); background: var(--color-fill-1); border-radius: 8px; }
.list-stage.is-pending { border-left-color: rgb(var(--primary-6)); }
.list-stage.is-approved { border-left-color: rgb(var(--success-6)); }
.list-stage h3 { margin: 0; font-size: 15px; }
.list-stage h3 { display: flex; justify-content: space-between; align-items: baseline; flex-wrap: wrap; gap: 4px 10px; }
.list-stage h3 span { font-size: 12px; font-weight: 550; color: var(--scholar-text-2); }
.list-stage > p { color: var(--scholar-text-2); font-size: 13px; margin: 3px 0; }
.list-stage ul { list-style: none; padding: 0; display: grid; gap: 8px; }
.list-task { box-sizing: border-box; display: flex; flex-wrap: wrap; gap: 6px 12px; width: 100%; text-align: left; color: inherit; font: inherit; padding: 12px; border: 1px solid var(--color-border-2); border-radius: 8px; background: var(--color-bg-2); overflow-wrap: anywhere; }
.list-task span { margin-left: auto; font-size: 12px; max-width: 100%; }
.list-task p { flex: 0 0 100%; margin: 0; font-size: 13px; }
</style>
