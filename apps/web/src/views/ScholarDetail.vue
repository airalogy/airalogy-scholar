<template>
  <div class="scholar-detail-page">
    <div class="profile-nav">
      <button type="button" class="directory-back" @click="backToDirectory">
        <IconLeft aria-hidden="true" /> {{ t('scholars.title') }}
      </button>
      <ScholarBasicProfileEditor
        v-if="scholar && isLoggedIn && (adminAccess?.manage_platform || adminAccess?.manage_institutions)"
        :key="scholar.id + token"
        :scholar-id="scholar.id"
        :name="scholar.name"
        @saved="onProfileSaved"
      />
    </div>
    <div v-if="isLoading" class="profile-state" role="status">{{ t('common.loading') }}</div>
    <div v-else-if="!scholar" class="profile-state" role="alert">
      {{ t(missing ? 'scholarDetail.notFound' : 'scholarDetail.loadFailed') }}
      <button v-if="!missing" class="retry" type="button" @click="refreshKey++">{{ t('scholars.retry') }}</button>
    </div>

    <article v-else class="scholar-detail-body">
      <header class="profile-header">
        <img v-if="avatar && !avatarFailed" :src="avatar" alt="" class="portrait" referrerpolicy="no-referrer" @error="avatarFailed = true" />
        <span v-else aria-hidden="true" class="portrait initial">{{ initial }}</span>
        <div class="identity">
          <h1 class="scholar-name">{{ scholar.name }}</h1>
          <div v-if="scholar.title || units.length" class="scholar-title-badge">
            <strong v-if="scholar.title">{{ scholar.title }}</strong>
            <ul v-if="units.length" class="affiliations" :aria-label="t('scholars.unitFilter')">
              <li v-for="unit in units" :key="unit.name">
                {{ unit.name }}<span v-if="unit.role !== 'unspecified'" class="unit-role">{{ t('basicProfile.' + unit.role) }}</span>
              </li>
            </ul>
          </div>
          <div v-if="scholar.lab" class="lab">
            <router-link v-if="scholar.lab_slug" :to="'/labs/' + encodeURIComponent(scholar.lab_slug)">{{ scholar.lab }}</router-link>
            <span v-else>{{ scholar.lab }}</span>
          </div>
        </div>
        <ul v-if="subjects.length" class="subjects" :aria-label="t('scholars.subjectFilter')">
          <li v-for="subject in subjects" :key="subject">{{ subject }}</li>
        </ul>
        <dl v-if="contacts.length" class="contact-list">
          <div v-for="item in contacts" :key="item.key">
            <dt>{{ t('scholarDetail.' + item.key) }}</dt>
            <dd>{{ item.value }}</dd>
          </div>
        </dl>
      </header>

      <div class="section-nav">
        <div role="group" class="profile-sections" :aria-label="t('scholarDetail.sections')">
          <button
            v-for="section in sections" :key="section.id" type="button"
            :aria-pressed="active === section.id" :aria-controls="'profile-' + section.id"
            @click="selected = section.id"
          >
            {{ section.label }}
            <span v-if="section.id === 'papers' && publications" class="count">{{ publications.total }}</span>
          </button>
        </div>
      </div>

      <div v-if="hasOverview" v-show="active === 'overview'" id="profile-overview">
        <section v-if="scholar.bio?.trim()" class="profile-section">
          <h2>{{ t('scholarDetail.bioTitle') }}</h2>
          <p>{{ scholar.bio }}</p>
        </section>
        <section v-if="scholar.research_directions.length" class="profile-section">
          <h2>{{ t('scholarDetail.researchTitle') }}</h2>
          <dl class="research">
            <div v-for="topic in scholar.research_directions" :key="topic.name + topic.description">
              <dt>{{ topic.name }}</dt>
              <dd v-if="topic.description">{{ topic.description }}</dd>
            </div>
          </dl>
        </section>
        <section v-if="scholar.education.length" class="profile-section">
          <h2>{{ t('scholarDetail.educationTitle') }}</h2>
          <ul class="education">
            <li v-for="item in scholar.education" :key="item.school + item.period + item.degree">
              <span v-if="item.period">{{ item.period }}</span>
              <strong>{{ item.school }}</strong> {{ item.degree }}
            </li>
          </ul>
        </section>
      </div>

      <section v-show="active === 'papers'" id="profile-papers" :aria-label="t('scholarDetail.papers')">
        <div v-if="papersFailed" class="profile-state" role="alert">
          {{ t('scholarDetail.papersFailed') }}
          <button type="button" class="retry" @click="papersRetry++">{{ t('scholars.retry') }}</button>
        </div>
        <div v-else-if="!publications" class="profile-state" role="status">{{ t('common.loading') }}</div>
        <div v-else-if="!publications.items.length" class="profile-state">{{ t('scholarDetail.noPapers') }}</div>
        <template v-else>
          <div class="papers-head">
            <h2>{{ t('scholarDetail.recentPapers') }}</h2>
            <router-link :to="papersPath" class="all-papers">
              {{ t('common.viewAllPapers') }} <IconRight aria-hidden="true" />
            </router-link>
          </div>
          <ul class="publications">
            <li v-for="paper in publications.items" :key="paper.id">
              <router-link :to="'/papers/' + encodeURIComponent(paper.id)" class="paper-link">
                <span v-if="paper.publish_year" class="paper-year">{{ paper.publish_year }}</span>
                <span class="paper-details">
                  <strong>{{ paper.title }}</strong>
                  <span v-if="paper.journal_name">{{ paper.journal_name }}</span>
                </span>
                <IconRight aria-hidden="true" />
              </router-link>
            </li>
          </ul>
        </template>
      </section>
      <section v-if="hasTimeline" v-show="active === 'timeline'" id="profile-timeline" :aria-label="t('scholarDetail.achievementsTitle')">
        <ScholarTimelinePanel :scholar="scholar" :can-generate="canGenerate" />
      </section>
    </article>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { Message } from '@arco-design/web-vue'
import { IconLeft, IconRight } from '@arco-design/web-vue/es/icon'
import { ApiError } from '@/api/client'
import { getScholar, type ScholarResponse, type ScholarAffiliation } from '@/api/scholars'
import { listPapers, type PaperListResponse } from '@/api/papers'
import ScholarBasicProfileEditor from '@/components/scholars/ScholarBasicProfileEditor.vue'
import ScholarTimelinePanel from '@/components/scholars/ScholarTimelinePanel.vue'
import { useAuth } from '@/composables/useAuth'
import { usePublicConfig } from '@/composables/usePublicConfig'
import { getScholarCollegeNames } from '@/utils/scholars'
import { canShowScholarTimelineGeneration } from '@/utils/scholarTimeline'
import { resolveSafeHttpUrl } from '@/utils/url'

const route = useRoute()
const router = useRouter()
const { t } = useI18n()
const { isLoggedIn, canAccessAdmin, adminAccess, token } = useAuth()
const { scholarTimeline } = usePublicConfig()
const isLoading = ref(true)
const missing = ref(false)
const scholar = ref<ScholarResponse | null>(null)
const avatarFailed = ref(false)
const avatar = computed(() => resolveSafeHttpUrl(scholar.value?.avatar))
const initial = computed(() => Array.from(scholar.value?.name.trim() ?? '')[0]?.toUpperCase())
const units = computed((): ScholarAffiliation[] => {
  if (scholar.value?.affiliations) return scholar.value.affiliations
  return [...new Set(getScholarCollegeNames(scholar.value?.college))].map(name => ({ name, role: 'unspecified' }))
})
const subjects = computed(() => [...new Set(scholar.value?.subjects.map(s => s.trim()).filter(Boolean))])
const contacts = computed(() => {
  const person = scholar.value
  return [
    { key: 'emailLabel', value: person?.email },
    { key: 'officeLabel', value: person?.office },
    { key: 'phoneLabel', value: person?.phone },
    { key: 'joinYear', value: person?.join_year },
  ].filter(item => item.value)
})
const hasOverview = computed(() => Boolean(scholar.value?.bio?.trim() ||
  scholar.value?.research_directions.length || scholar.value?.education.length))
const canGenerate = computed(() => canShowScholarTimelineGeneration(
  scholarTimeline.value.generationMode, isLoggedIn.value, canAccessAdmin.value,
))
const hasTimeline = computed(() => Boolean(scholar.value?.research_timeline.length ||
  scholar.value?.achievements.length || canGenerate.value))
const selected = ref('')
const sections = computed(() => [
  ...(hasOverview.value ? [{ id: 'overview', label: t('scholarDetail.overview') }] : []),
  { id: 'papers', label: t('scholarDetail.papers') },
  ...(hasTimeline.value ? [{ id: 'timeline', label: t('scholarDetail.achievementsTitle') }] : []),
])
const active = computed(() => sections.value.find(item => item.id === selected.value)?.id ?? sections.value[0].id)

const refreshKey = ref(0)
watch([() => route.params.id, refreshKey, token], async ([id], _, onCleanup) => {
  const controller = new AbortController()
  onCleanup(() => controller.abort())
  scholar.value = null
  avatarFailed.value = false
  selected.value = ''
  missing.value = false
  isLoading.value = true
  try {
    if (typeof id !== 'string') return
    const result = await getScholar(id, controller.signal)
    if (!controller.signal.aborted) scholar.value = result
  } catch (error) {
    if (!controller.signal.aborted) missing.value = error instanceof ApiError && error.response.status === 404
  } finally {
    if (!controller.signal.aborted) isLoading.value = false
  }
}, { immediate: true })

const papersPath = computed(() => '/scholars/' + encodeURIComponent(scholar.value?.id ?? '') + '/papers')
const publications = ref<PaperListResponse | null>(null)
const papersRetry = ref(0)
const papersFailed = ref(false)
watch([scholar, papersRetry], async ([person], _, onCleanup) => {
  publications.value = null
  papersFailed.value = false
  if (!person) return
  const controller = new AbortController()
  onCleanup(() => controller.abort())
  try {
    const result = await listPapers({
      scholar_id: person.id, scope: 'public', sort: 'latest', limit: 5,
    }, controller.signal)
    if (!controller.signal.aborted) publications.value = result
  } catch {
    if (!controller.signal.aborted) papersFailed.value = true
  }
})

const fromDirectory = (): boolean => {
  const back = router.options.history.state.back
  return typeof back === 'string' && /^\/scholars(?:[?#]|$)/u.test(back)
}
const backToDirectory = (): void => {
  if (fromDirectory()) router.back()
  else void router.push('/scholars')
}
const onProfileSaved = (): void => {
  Message.success(t('basicProfile.saved'))
  if (fromDirectory()) router.back()
  else refreshKey.value++
}
</script>

<style scoped>
.scholar-detail-page {
  max-width: 1060px;
  margin: 0 auto;
  padding: 20px clamp(16px, 3vw, 40px) 56px;
  color: var(--scholar-text-1);
  overflow-wrap: anywhere;
  container-type: inline-size;
}
.profile-nav, .section-nav, .profile-sections, .directory-back, .all-papers,
.scholar-title-badge, .affiliations, .subjects, .contact-list, .contact-list > div, .education li {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px 14px;
}
.profile-nav, .section-nav { justify-content: space-between; }
.profile-nav { min-height: 38px; margin-bottom: 18px; }
a, button { color: var(--scholar-primary); font-size: 14px; text-decoration: none; }
button { padding: 0; cursor: pointer; background: none; border: 0; }
.directory-back, .all-papers { gap: 6px; padding: 8px 0; font-weight: 600; }
.directory-back svg, .all-papers svg { font-size: 13px; }
.directory-back:hover, .all-papers:hover, .lab a:hover, .retry:hover { text-decoration: underline; }
:where(a, button):focus-visible { outline: 2px solid var(--scholar-primary); outline-offset: 3px; }
ul, dl, dd, p, h1, h2 { margin: 0; padding: 0; list-style: none; }
.profile-header {
  --portrait: clamp(88px, 14cqi, 124px);
  display: grid;
  grid-template-columns: var(--portrait) minmax(0, 1fr);
  column-gap: clamp(18px, 3cqi, 32px);
  row-gap: 14px;
  align-items: center;
  background: linear-gradient(115deg, #f0f6fc, #f8fafd);
  border: 1px solid #e3ebf4;
  border-radius: var(--scholar-radius-lg);
  padding: clamp(20px, 3.5cqi, 36px);
}
.portrait { width: var(--portrait); height: var(--portrait); object-fit: cover; object-position: center 25%; border-radius: 50%; box-shadow: 0 0 0 3px white; }
.initial { display: grid; place-items: center; font-size: calc(var(--portrait) * .4); background: #dceaf7; color: var(--scholar-primary); font-weight: 600; }
.scholar-name { font-size: clamp(24px, 4.5cqi, 34px); color: #182d48; font-weight: 650; line-height: 1.27; }
.scholar-title-badge, .lab { margin-top: 9px; font-size: 15px; line-height: 1.55; color: var(--scholar-text-2); }
.scholar-title-badge strong { color: var(--scholar-primary); }
.affiliations { gap: 2px 16px; }
.affiliations li { min-width: 0; overflow-wrap: anywhere; }
.unit-role { display: inline-block; margin-inline-start: 6px; color: var(--scholar-primary); background: var(--scholar-primary-light); padding: 1px 6px; border-radius: 5px; font-size: 12px; font-weight: 500; vertical-align: 1px; }
.subjects, .contact-list { grid-column: 1 / -1; gap: 8px 12px; }
.subjects li { color: #31577e; font-size: 13px; border-radius: 6px; background: #e6eff9; padding: 5px 10px; }
.contact-list { padding-top: 14px; border-top: 1px solid #dbe5ef; font-size: 14px; column-gap: 24px; }
.contact-list > div { gap: 2px 8px; min-width: 0; }
.contact-list dt, .education span { color: #58677c; }
.section-nav { border-bottom: 1px solid var(--scholar-divider); margin: 20px 0 22px; }
.profile-sections { gap: 0 26px; }
.profile-sections button { display: inline-flex; gap: 6px; align-items: center; font-size: 16px; color: var(--scholar-text-2); font-weight: 500; line-height: 24px; padding: 13px 0; border-bottom: 3px solid transparent; }
.profile-sections button[aria-pressed=true] { border-color: var(--scholar-primary); font-weight: 650; }
.profile-sections button:is(:hover,[aria-pressed=true]) { color: var(--scholar-primary); }
.count { border-radius: 14px; padding: 0 8px; font-size: 13px; line-height: 21px; background: #eef4fa; font-variant-numeric: tabular-nums; }
.profile-section { color: var(--scholar-text-2); font-size: 16px; line-height: 1.9; }
.profile-section + .profile-section { margin-top: 28px; padding-top: 22px; border-top: 1px solid var(--scholar-divider); }
.profile-section p, .research dd { white-space: pre-line; }
h2 { margin-bottom: 12px; color: #182d48; font-size: 19px; line-height: 1.5; }
.research > div { margin-top: 14px; }
.research dt { font-weight: 600; color: var(--scholar-primary); }
.education li + li { margin-top: 10px; }
.papers-head { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 6px 14px; }
.papers-head h2 { margin-bottom: 0; font-size: 16px; }
.publications li + li { border-top: 1px solid var(--scholar-divider); }
.paper-link { display: grid; align-items: baseline; grid-template-columns: auto minmax(0, 1fr) 16px; gap: 6px 18px; color: #1d314e; padding: 19px 0; }
.paper-year { color: var(--scholar-primary); font-weight: 600; font-variant-numeric: tabular-nums; }
.paper-details { display: grid; grid-column: 2; gap: 6px; }
.paper-details strong { font-size: 17px; font-weight: 600; line-height: 1.5; }
.paper-details span { line-height: 1.5; color: var(--scholar-text-desc); }
.paper-link svg { color: var(--scholar-text-3); align-self: center; }
.paper-link:hover strong, .paper-link:hover svg { color: var(--scholar-primary); }
.profile-state { text-align: center; color: var(--scholar-text-2); padding: 42px 0; }
.retry { padding: 10px; }
@container (max-width: 540px) {
  .profile-header { --portrait: 64px; padding: 18px 14px; column-gap: 14px; }
  .scholar-name { font-size: 21px; }
  .scholar-title-badge { gap: 3px 10px; font-size: 14px; }
  .profile-sections { gap: 0 16px; }
  .profile-sections button { font-size: 14px; padding: 10px 0; }
  .section-nav { gap: 0; margin: 12px 0 16px; }
  .all-papers { margin-left: auto; font-weight: 500; font-size: 13px; }
  .paper-link { grid-template-columns: 1fr 14px; padding: 16px 0; }
  .paper-details, .paper-year { grid-column: 1; }
  .paper-link svg { grid-area: 1 / 2; }
  .paper-details strong { font-size: 16px; }
}
</style>
