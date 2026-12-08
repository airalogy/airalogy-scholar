<template>
  <details class="delegations" @toggle="opened = ($event.target as HTMLDetailsElement).open">
    <summary>{{ t('outputs.delegates') }}</summary>
    <p>{{ t('outputs.delegateHint') }}</p>
    <ul v-if="model?.length">
      <li v-for="(g, i) in model" :key="g.personId + g.nodeId">
        <strong>{{ g.personName || g.personId }}</strong> · {{ g.nodeName || g.nodeId }} ·
        {{ t(g.verify ? 'outputs.mayVerify' : 'outputs.recommendOnly') }}
        <button type="button" @click="model = model.filter((_, index) => index !== i)">
          {{ t('routing.remove') }}
        </button>
      </li>
    </ul>
    <IdentityPersonPicker
      v-if="opened"
      :slug="slug"
      :selected-id="person?.id"
      require-account
      @select="person = $event"
    />
    <div class="nomination-fields">
      <label
        >{{ t('outputs.destination')
        }}<select v-model="node">
          <option value="" disabled>—</option>
          <option v-for="n in nodes" :key="n.id" :value="n.id">{{ n.name }}</option>
        </select></label
      >
      <label
        >{{ t('outputs.delegatePower')
        }}<select v-model="verify">
          <option :value="false">{{ t('outputs.recommendOnly') }}</option>
          <option :value="true">{{ t('outputs.mayVerify') }}</option>
        </select></label
      >
    </div>
    <button type="button" :disabled="!person || !node" @click="add">
      {{ t('outputs.addDelegate') }}
    </button>
  </details>
</template>
<script setup lang="ts">
import { ref } from 'vue'
import { useI18n } from 'vue-i18n'
import type { Delegate } from '@/api/outputClaims'
import IdentityPersonPicker from './IdentityPersonPicker.vue'
const opened = ref(false)
const props = defineProps<{ slug: string; nodes: { id: string; name: string }[] }>()
const model = defineModel<Delegate[] | undefined>()
const { t } = useI18n(),
  person = ref<{ id: string; name: string } | null>(null),
  node = ref(''),
  verify = ref(false)
const add = (): void => {
  if (!person.value || !node.value) return
  const next = (model.value ?? []).filter(
    (g) => g.personId !== person.value!.id || g.nodeId !== node.value,
  )
  model.value = [
    ...next,
    {
      personId: person.value.id,
      personName: person.value.name,
      nodeId: node.value,
      nodeName: props.nodes.find((n) => n.id === node.value)?.name,
      verify: verify.value,
    },
  ]
  person.value = null
  node.value = ''
  verify.value = false
}
</script>
