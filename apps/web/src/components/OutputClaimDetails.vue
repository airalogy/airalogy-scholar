<template>
  <details class="claim-details">
    <summary>{{ t('outputs.matrix') }}</summary>
    <div class="detail-grid">
      <section>
        <h4>{{ t('outputs.attribution') }}</h4>
        <dl>
          <div>
            <dt>{{ t('outputs.mine') }}</dt>
            <dd>{{ t('outputs.' + item.personal) }}</dd>
          </div>
          <div v-for="space in spaces" :key="space">
            <dt>{{ t('outputs.' + space) }}</dt>
            <dd v-if="item[space].length">
              <span v-for="(g, i) in item[space]" :key="i"
                >{{ g.label }} · {{ t('outputs.' + g.state) }}</span
              >
            </dd>
            <dd v-else>{{ t('outputs.na') }}</dd>
          </div>
        </dl>
      </section>
      <section>
        <h4>{{ t('outputs.visibility') }}</h4>
        <dl>
          <div v-for="g in visibility" :key="g[0]">
            <dt>{{ t('outputs.' + g[0]) }}</dt>
            <dd>{{ t('outputs.' + g[1]) }}</dd>
          </div>
        </dl>
      </section>
    </div>
    <div class="history-heading">
      <h4>{{ t('outputs.history') }}</h4>
      <small>{{ t('outputs.version') }} {{ item.policyRevision }}</small>
    </div>
    <ol class="claim-history">
      <li v-for="(ev, i) in item.history" :key="i">
        <time :datetime="ev.at">{{ formatTime(ev.at) }}</time>
        <div>
          <strong>{{ t('outputs.' + ev.action) }}</strong
          ><span v-if="ev.stage"> · {{ ev.stage }}</span>
          <p v-if="ev.notes">{{ ev.notes }}</p>
        </div>
      </li>
    </ol>
  </details>
</template>
<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import type { OutputItem } from '@/api/outputClaims'
const { item } = defineProps<{ item: OutputItem }>()
const { t, locale } = useI18n()
const spaces = ['lab', 'unit'] as const
const visibility = computed(() => [
  ['campus', item.campus ? 'listed' : 'notListed'],
  ['siteCatalogue', item.site ? 'listed' : 'notListed'],
  ['official', item.publicRecord ? 'published' : 'notListed'],
  ['fulltext', item.restricted ? 'restricted' : 'accessPolicy'],
])
const dateFormatter = computed(
  () => new Intl.DateTimeFormat(locale.value, { dateStyle: 'short', timeStyle: 'short' }),
)
const formatTime = (at: string): string => dateFormatter.value.format(new Date(at))
</script>
