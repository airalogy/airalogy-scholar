<template>
  <details v-if="admin || units.length" class="ws-card claim-disclosure" @toggle="toggle">
    <summary>{{ t(admin ? 'outputs.unitLedger' : 'outputs.unitDesk') }}</summary>
    <div v-if="opened" class="unit-desk">
      <p>{{ t('outputs.ledgerHint') }}</p>
      <label v-if="!admin"
        >{{ t('outputs.destination')
        }}<select v-model="node" @change="reset">
          <option v-for="n in units" :key="n.id" :value="n.id">{{ n.name }}</option>
        </select></label
      >
      <section v-if="!admin && node">
        <form class="person-search output-search" @submit.prevent="find">
          <label
            >{{ t('outputs.findMaterial')
            }}<input v-model.trim="q" required maxlength="160" /></label
          ><button :disabled="busy">{{ t('outputs.find') }}</button>
        </form>
        <p v-if="searched && !papers.length">{{ t('outputs.unitEmpty') }}</p>
        <form v-if="papers.length" class="unit-assist" @submit.prevent="send">
          <label
            >{{ t('outputs.material')
            }}<select v-model="paper" @change="byline = ''">
              <option v-for="p in papers" :key="p.claimId" :value="p">{{ p.title }}</option>
            </select></label
          >
          <label
            >{{ t('outputs.byline')
            }}<select v-model="byline" required>
              <option value="" disabled>—</option>
              <option v-for="a in paper?.authors" :key="a.id" :value="a.id">{{ a.name }}</option>
            </select></label
          >
          <label
            >{{ t('outputs.identifier') }}<input v-model.trim="identifier" required maxlength="100"
          /></label>
          <label
            >{{ t('outputs.method')
            }}<select v-model="mode">
              <option value="recommend">{{ t('outputs.unitRecommend') }}</option>
              <option v-if="units.find((n) => n.id === node)?.verify" value="verify">
                {{ t('outputs.unitVerify') }}
              </option>
            </select></label
          >
          <label v-if="mode === 'verify'"
            >{{ t('outputs.evidence') }}<input v-model.trim="evidence" required maxlength="500"
          /></label>
          <label
            >{{ t('governance.reason') }}<input v-model.trim="note" required maxlength="500"
          /></label>
          <p>{{ t(mode === 'verify' ? 'outputs.verifyHint' : 'outputs.recommendHint') }}</p>
          <button class="ws-primary" :disabled="busy">
            {{ t(mode === 'verify' ? 'outputs.unitVerify' : 'outputs.unitRecommend') }}
          </button>
        </form>
      </section>
      <section>
        <header class="ws-row">
          <h4>
            {{ t('outputs.unitLedger') }} <span v-if="total !== null">· {{ total }}</span>
          </h4>
          <button :disabled="busy" @click="load(0)">{{ t('outputs.refresh') }}</button>
        </header>
        <ul v-if="rows.length">
          <li v-for="r in rows" :key="r.id">
            {{ r.title }} <small>{{ r.doi }}</small>
          </li>
        </ul>
        <p v-else-if="total === 0">{{ t('outputs.empty') }}</p>
        <nav v-if="offset || next !== null">
          <button v-if="offset" @click="load(Math.max(0, offset - 25))">
            {{ t('roster.previous') }}</button
          ><button v-if="next !== null" @click="load(next)">{{ t('roster.next') }}</button>
        </nav>
      </section>
      <p v-if="msg" role="status">{{ msg }}</p>
    </div>
  </details>
</template>
<script setup lang="ts">
import { onUnmounted, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { outputsGet, outputsPost, type DelegateUnit, type Material } from '@/api/outputClaims'
const props = defineProps<{ slug: string; admin: boolean }>(),
  emit = defineEmits<{ changed: [] }>()
const { t } = useI18n(),
  ctrl = new AbortController(),
  units = ref<DelegateUnit[]>([]),
  node = ref(''),
  opened = ref(false),
  q = ref(''),
  papers = ref<Material[]>([]),
  paper = ref<Material | null>(null),
  byline = ref(''),
  identifier = ref(''),
  mode = ref('recommend'),
  evidence = ref(''),
  note = ref(''),
  busy = ref(false),
  searched = ref(false),
  msg = ref(''),
  total = ref<number | null>(null),
  offset = ref(0),
  next = ref<number | null>(null),
  rows = ref<{ id: string; title: string; doi: string | null }[]>([])
let sequence = 0
const load = async (n: number): Promise<void> => {
  const seq = ++sequence
  try {
    const d = await outputsGet<{ total: number; items: typeof rows.value; next: number | null }>(
      props.slug,
      '/unit-ledger',
      { ...(!props.admin ? { nodeId: node.value } : {}), offset: n },
      ctrl.signal,
    )
    if (seq === sequence) {
      total.value = d.total
      rows.value = d.items
      offset.value = n
      next.value = d.next
    }
  } catch (e) {
    if (seq === sequence) {
      total.value = null
      rows.value = []
      next.value = null
      msg.value = String(e)
    }
  }
}
const toggle = (e: Event): void => {
  opened.value = (e.target as HTMLDetailsElement).open
  if (opened.value) void load(0)
}
const reset = (): void => {
  papers.value = []
  paper.value = null
  byline.value = ''
  identifier.value = ''
  evidence.value = ''
  mode.value = 'recommend'
  note.value = ''
  searched.value = false
  msg.value = ''
  rows.value = []
  total.value = null
  void load(0)
}
const find = async (): Promise<void> => {
  const n = node.value
  busy.value = true
  msg.value = ''
  papers.value = []
  paper.value = null
  byline.value = ''
  try {
    const res = await outputsGet<Material[]>(
      props.slug,
      '/unit-materials',
      { q: q.value, nodeId: n },
      ctrl.signal,
    )
    if (node.value === n) {
      papers.value = res
      paper.value = res[0] ?? null
      searched.value = true
    }
  } catch (e) {
    msg.value = String(e)
  } finally {
    busy.value = false
  }
}
const send = async (): Promise<void> => {
  if (busy.value || !paper.value) return
  busy.value = true
  try {
    await outputsPost(
      props.slug,
      '/assist',
      {
        nodeId: node.value,
        claimId: paper.value.claimId,
        authorId: byline.value,
        personIdentifier: identifier.value,
        mode: mode.value,
        notes: note.value,
        ...(mode.value === 'verify' ? { evidenceRef: evidence.value } : {}),
      },
      ctrl.signal,
    )
    reset()
    msg.value = t('outputs.assisted')
    emit('changed')
  } catch (e) {
    msg.value = String(e)
  } finally {
    busy.value = false
  }
}
onMounted(async () => {
  if (props.admin) return
  try {
    const res = await outputsGet<DelegateUnit[]>(props.slug, '/delegation', {}, ctrl.signal)
    units.value = res
    node.value = res[0]?.id ?? ''
  } catch {
    /* Optional workspace. Backend checks every action. */
  }
})
onUnmounted(() => {
  sequence++
  ctrl.abort()
})
</script>
