<template>
  <section class="paper-bibliography">
    <p v-if="loading" role="status">{{ $t('common.loading') }}</p>
    <p v-if="failed" role="alert">{{ $t('paperBibliography.loadFailed') }} <button type="button" @click="load">{{ $t('common.retry') }}</button></p>
    <section v-if="facts.length || alternateTitles.length">
      <h2>{{ t('paperDetail.information') }}</h2>
      <dl class="bibliography-facts">
        <template v-for="fact in facts" :key="fact.key">
          <dt>{{ fact.label }}</dt>
          <dd>{{ fact.value }}</dd>
        </template>
        <template v-for="title in alternateTitles" :key="`${title.language}:${title.kind}`">
          <dt>{{ languageName(title.language) }} <span v-if="title.kind === 'machine_translated'">{{ t('paperBibliography.machineTranslated') }}</span></dt>
          <dd :lang="title.language">{{ title.title }}</dd>
        </template>
      </dl>
    </section>
    <template v-if="data">
      <section v-if="data.authors.length">
        <h2>{{ $t('paperBibliography.authorship') }}</h2>
        <ol class="author-list">
          <li v-for="author in data.authors" :key="author.id" :value="author.order">
            <span>{{ author.name }}</span>
            <span v-if="author.corresponding === true" class="fact-badge">{{ $t('paperBibliography.corresponding') }}</span>
            <span v-if="author.equal_contribution === true" class="fact-badge">{{ $t('paperBibliography.equalContribution') }}</span>
            <span v-if="!author.order_verified" class="fact-note">{{ $t('paperBibliography.orderUnverified') }}</span>
            <span v-if="author.orcid" class="fact-note">ORCID {{ author.orcid }}</span>
            <div v-for="affiliationId in author.affiliation_ids" :key="affiliationId" class="fact-note">{{ affiliationsById.get(affiliationId) }}</div>
          </li>
        </ol>
      </section>
      <section v-if="data.affiliations.length">
        <h2>{{ $t('paperBibliography.affiliations') }}</h2>
        <ul><li v-for="affiliation in data.affiliations" :key="affiliation.id">{{ affiliation.raw_name }}</li></ul>
      </section>
      <section v-if="data.funding.length">
        <h2>{{ $t('paperBibliography.funding') }}</h2>
        <ul><li v-for="fund in data.funding" :key="fund.id">{{ fund.raw_text }}<span v-if="fund.award_number && !fund.raw_text.includes(fund.award_number)" class="fact-note"> · {{ fund.award_number }}</span></li></ul>
      </section>
      <section v-if="data.sources.length">
        <h2>{{ $t('paperBibliography.provenance') }}</h2>
        <ul><li v-for="source in data.sources" :key="source.provider">{{ source.provider }}<span v-if="source.external_id"> · {{ source.external_id }}</span><span v-if="source.collected_on"> · {{ $t('paperBibliography.collectedOn', { date: source.collected_on }) }}</span></li></ul>
      </section>
    </template>
    <PaperBibliometrics :paper-id="paperId" />
  </section>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { getPaperBibliography, type PaperBibliography } from '@/api/paper-bibliography'
import { useAuth } from '@/composables/useAuth'
import PaperBibliometrics from './PaperBibliometrics.vue'

interface PaperInfo {
  doi?: string | null
  language?: string
  keywords?: string[]
  published?: string
  citations?: number | null
  pages?: string | null
  type?: string
}
const props = defineProps<{ paperId: string; info?: PaperInfo }>()
const { t, te, locale } = useI18n()
const { token } = useAuth()
const data = ref<PaperBibliography | null>(null)
const loading = ref(false)
const failed = ref(false)
let controller: AbortController | undefined
const alternateTitles = computed(() => data.value?.titles.filter(title => !title.is_primary) ?? [])
const identifiers = computed(() => [...(data.value?.identifiers.filter(item => item.scheme !== 'doi') ?? []), ...(data.value?.journal?.identifiers ?? [])])
const affiliationsById = computed(() => new Map(data.value?.affiliations.map(item => [item.id, item.raw_name])))
const languageName = (tag: string): string => {
  try { return new Intl.DisplayNames([locale.value], { type: 'language' }).of(tag) ?? tag } catch { return tag }
}
const codeLabel = (group: string, value: string): string => te(`paperBibliography.${group}.${value}`) ? t(`paperBibliography.${group}.${value}`) : value
const displayValue = (value: null | string | number | boolean | string[]): string => {
  if (value === null) return t('journals.unknown')
  if (typeof value === 'boolean') return t(value ? 'journals.yes' : 'journals.no')
  return Array.isArray(value) ? value.join(' · ') : String(value)
}
interface PaperFact { key: string; label: string; value: string }
const facts = computed((): PaperFact[] => {
  const info = props.info
  const bib = data.value
  const rows: PaperFact[] = []
  const add = (key: string, value: string | number | null | undefined, label: string): void => {
    if (value == null || !String(value).trim()) return
    rows.push({ key, label, value: String(value).trim() })
  }
  add('doi', info?.doi || bib?.identifiers.find(item => item.scheme === 'doi')?.value, 'DOI')
  add('language', bib?.language_tags.map(languageName).join(' · ') || info?.language, t('paperDetail.languageLabel'))
  add('keywords', info?.keywords?.filter(word => word.trim()).join(' · '), t('paperDetail.keywordsLabel'))
  add('date', info?.published, t('paperDetail.publishDateLabel'))
  add('pages', info?.pages, t('paperDetail.pagesLabel'))
  add('citations', info?.citations, t('paperDetail.citationCountLabel'))
  if (!bib) return rows
  if (bib.document_type) {
    const type = codeLabel('documentTypes', bib.document_type)
    if (type !== info?.type) add('type', type, t('paperBibliography.documentType'))
  }
  if (bib.publication_status) {
    add('status', codeLabel('publicationStatuses', bib.publication_status), t('paperBibliography.publicationStatus'))
  }
  for (const item of identifiers.value) {
    add(`id:${item.scheme}:${item.value}`, item.value, item.scheme.toUpperCase())
  }
  const institution = bib.institution
  add('owningUnits', institution.owning_units.join(' · '), t('paperBibliography.owningUnits'))
  add('secondaryUnits', institution.secondary_units.join(' · '), t('paperBibliography.secondaryUnits'))
  add('signatureType', institution.signature_type, t('paperBibliography.signatureType'))
  add('affiliationCount', institution.reported_affiliation_count, t('paperBibliography.affiliationCount'))
  const cooperation = [institution.cooperation_types.join(' · '), institution.cooperation_description].filter(Boolean)
  add('cooperation', cooperation.join(' — '), t('paperBibliography.cooperation'))
  for (const field of institution.custom_fields) {
    const label = locale.value.startsWith('en') ? field.label_en || field.label : field.label
    add('custom:' + field.key, displayValue(field.value), label)
  }
  return rows
})
const load = async (): Promise<void> => {
  controller?.abort()
  const current = new AbortController()
  controller = current
  data.value = null
  failed.value = false
  loading.value = true
  try {
    const result = await getPaperBibliography(props.paperId, current.signal)
    if (!current.signal.aborted) data.value = result
  } catch { if (!current.signal.aborted) failed.value = true } finally { if (!current.signal.aborted) loading.value = false }
}
watch([() => props.paperId, token], load, { immediate: true, flush: 'sync' })
onBeforeUnmount(() => controller?.abort())
</script>

<style scoped>
.paper-bibliography { margin-top: 24px; color: var(--scholar-text-1); font-size: 14px; line-height: 1.7; overflow-wrap: anywhere; }
.paper-bibliography section { margin: 24px 0; }
.bibliography-facts { margin: 0; }
h2 { font-size: 18px; line-height: 1.55; margin: 0 0 12px; color: #10233e; }
.bibliography-facts { display: grid; grid-template-columns: minmax(90px, 130px) minmax(0, 1fr); gap: 10px 18px; }
dt, .fact-note { color: var(--scholar-text-2); }
dd { margin: 0; }
ul, ol { padding-left: 24px; }
li { margin: 8px 0; }
.fact-badge { display: inline-block; margin-left: 8px; border-radius: 4px; background: var(--scholar-bg-2, #f5f6f8); padding: 0 6px; font-size: 12px; }
.fact-note { font-size: 12px; margin-left: 8px; }
button { cursor: pointer; color: var(--scholar-primary, #165dff); background: transparent; border: 0; }
@container paper-reader (max-width: 540px) { .bibliography-facts { grid-template-columns: 28% minmax(0, 1fr); gap: 10px 12px; } }
</style>
