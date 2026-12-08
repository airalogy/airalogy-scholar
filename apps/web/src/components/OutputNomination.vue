<template>
  <details class="ws-card claim-disclosure">
    <summary>{{ t(admin ? 'outputs.nominate' : 'outputs.self') }}</summary>
    <p>{{ t('outputs.nomHint') }}</p>
    <form class="person-search output-search" @submit.prevent="find">
      <label
        >{{ t('outputs.findMaterial') }}<input required v-model.trim="q" maxlength="160" /></label
      ><button :disabled="busy">{{ t('outputs.find') }}</button>
    </form>
    <p v-if="searched && !papers.length">{{ t('outputs.empty') }}</p>
    <div v-if="papers.length" class="nomination-fields">
      <label
        >{{ t('outputs.material')
        }}<select v-model="paper" required @change="author = ''">
          <option v-for="x in papers" :key="x.claimId" :value="x">
            {{ x.title }} · {{ x.doi || '—' }}
          </option>
        </select></label
      >
      <label
        >{{ t('outputs.byline')
        }}<select v-model="author" required>
          <option value="" disabled>—</option>
          <option v-for="a in paper?.authors" :key="a.id" :value="a.id">{{ a.name }}</option>
        </select></label
      >
    </div>
    <IdentityPersonPicker
      v-if="papers.length && admin"
      :slug="slug"
      :selected-id="person"
      @select="person = $event.id"
    />
    <form v-if="papers.length" @submit.prevent="send">
      <label
        >{{ t('governance.reason') }}<input required v-model.trim="notes" maxlength="500" /></label
      ><button
        class="ws-primary"
        :disabled="busy || !notes || !author || !paper || (admin && !person)"
      >
        {{ t('outputs.send') }}
      </button>
    </form>
    <p v-if="msg" role="status">{{ msg }}</p>
  </details>
</template>
<script setup lang="ts">
import { ref, onUnmounted } from 'vue'
import { useI18n } from 'vue-i18n'
import IdentityPersonPicker from './IdentityPersonPicker.vue'
import { outputsGet, outputsPost, type Material } from '@/api/outputClaims'
const props = defineProps<{ slug: string; admin: boolean }>(),
  emit = defineEmits<{ changed: [] }>(),
  { t } = useI18n(),
  ctrl = new AbortController()
const q = ref(''),
  papers = ref<Material[]>([]),
  paper = ref<Material | null>(null),
  author = ref(''),
  person = ref(''),
  notes = ref(''),
  msg = ref(''),
  busy = ref(false),
  searched = ref(false)
const find = async (): Promise<void> => {
  if (busy.value) return
  busy.value = true
  msg.value = ''
  papers.value = []
  paper.value = null
  author.value = ''
  person.value = ''
  try {
    papers.value = await outputsGet(
      props.slug,
      '/materials',
      { q: q.value, mode: props.admin ? 'admin' : 'own' },
      ctrl.signal,
    )
    paper.value = papers.value[0] ?? null
    searched.value = true
  } catch (e) {
    msg.value = String(e)
  } finally {
    busy.value = false
  }
}
const send = async (): Promise<void> => {
  if (busy.value || !notes.value || !author.value || !paper.value || (props.admin && !person.value))
    return
  busy.value = true
  try {
    await outputsPost(
      props.slug,
      props.admin ? '/suggest' : '/self',
      {
        claimId: paper.value.claimId,
        authorId: author.value,
        ...(props.admin ? { personId: person.value } : {}),
        notes: notes.value,
      },
      ctrl.signal,
    )
    msg.value = t('outputs.sent')
    papers.value = []
    searched.value = false
    notes.value = ''
    emit('changed')
  } catch (e) {
    msg.value = String(e)
  } finally {
    busy.value = false
  }
}
onUnmounted(() => ctrl.abort())
</script>
