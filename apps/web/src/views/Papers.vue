<template>
  <div class="papers-page">
    <div class="papers-container">
      <PaperLibraryNavigation v-if="isLibraryHome" active="publications" heading
        :context="currentInstitution?.name"
        :hint="features.degreeTheses ? $t('paperLibrary.publicationsScope') : pageSubtitle"
      />
      <header v-else class="scope-header">
        <h1>{{ pageTitle }}</h1>
        <p>{{ pageSubtitle }}</p>
      </header>
      <OutputCatalogueLink v-if="isLibraryHome && siteSlug" :slug="siteSlug" />
      <PaperBrowser :scope="{ resolve: buildPresetParams }">
        <details v-if="institutionQuickBrowse.colleges.length || institutionQuickBrowse.labs.length" class="browse-section">
          <summary>{{ $t('papersPage.organizedBrowseTitle') }}</summary>
          <div v-if="institutionQuickBrowse.colleges.length" class="browse-group">
            <div class="browse-label">{{ $t('papersPage.collegesLabel') }}</div>
            <div class="browse-chip-list">
              <router-link
                v-for="college in institutionQuickBrowse.colleges"
                :key="college"
                :to="{ name: 'InstitutionCollegePapers', params: { collegeSlug: college } }"
                class="browse-chip"
              >
                {{ college }}
              </router-link>
            </div>
          </div>

          <div v-if="institutionQuickBrowse.labs.length" class="browse-group">
            <div class="browse-label">{{ $t('papersPage.labsLabel') }}</div>
            <div class="browse-chip-list">
              <router-link
                v-for="lab in institutionQuickBrowse.labs"
                :key="lab.id"
                :to="{ name: 'LabPapers', params: { slug: lab.slug } }"
                class="browse-chip"
              >
                {{ lab.name }}
              </router-link>
            </div>
          </div>
        </details>
      </PaperBrowser>
    </div>
  </div>
</template>

<script setup lang="ts">
import { providePaperBookmarks } from '@/composables/usePaperBookmarks'
import { computed, ref } from 'vue'
import { useRoute } from 'vue-router'
import { useI18n } from 'vue-i18n'
import PaperBrowser from '@/components/PaperBrowser.vue'
import OutputCatalogueLink from '@/components/OutputCatalogueLink.vue'
import PaperLibraryNavigation from '@/components/PaperLibraryNavigation.vue'
import { useSiteInstitution } from '@/composables/useSiteInstitution'
import { usePublicConfig } from '@/composables/usePublicConfig'
import type { ListPapersParams } from '@/api/papers'
import {
  getInstitution,
  type InstitutionDetailResponse,
} from '@/api/institutions'
import { getLab } from '@/api/labs'

providePaperBookmarks()
const route = useRoute()
const { features } = usePublicConfig()
const { slug: siteSlug } = useSiteInstitution()
const isLibraryHome = computed(() => route.name === 'Papers')
const { t, locale } = useI18n()

type PageScope =
  | { kind: 'default' }
  | { kind: 'institution', name: string }
  | { kind: 'institutionCollege', institutionName: string, college: string }
  | { kind: 'lab', name: string }

const pageScope = ref<PageScope>({ kind: 'default' })
const currentInstitution = ref<InstitutionDetailResponse | null>(null)

const pageTitle = computed(() => {
  if (pageScope.value.kind === 'institution') {
    return t('papersPage.scopeTitles.institution', { name: pageScope.value.name })
  }

  if (pageScope.value.kind === 'institutionCollege') {
    return t('papersPage.scopeTitles.institutionCollege', {
      institution: pageScope.value.institutionName,
      college: pageScope.value.college,
    })
  }

  if (pageScope.value.kind === 'lab') {
    return t('papersPage.scopeTitles.lab', { name: pageScope.value.name })
  }

  return t('papersPage.defaultTitle')
})

const pageSubtitle = computed(() => {
  if (pageScope.value.kind === 'institution') {
    return t('papersPage.scopeSubtitles.institution')
  }

  if (pageScope.value.kind === 'institutionCollege') {
    return t('papersPage.scopeSubtitles.institutionCollege')
  }

  if (pageScope.value.kind === 'lab') {
    return t('papersPage.scopeSubtitles.lab')
  }

  return t('papersPage.defaultSubtitle')
})

const institutionQuickBrowse = computed(() => {
  const institution = currentInstitution.value
  if (!institution) {
    return {
      colleges: [] as string[],
      labs: [] as InstitutionDetailResponse['labs'],
    }
  }

  const colleges = [...new Set(
    institution.labs
      .map((lab) => lab.college?.trim() ?? '')
      .filter(Boolean),
  )].sort((left, right) => left.localeCompare(right, locale.value))

  return {
    colleges,
    labs: institution.labs,
  }
})

const buildPresetParams = async (signal: AbortSignal): Promise<Partial<ListPapersParams>> => {
  const routeName = route.name
  const routeParams = { ...route.params }
  currentInstitution.value = null
  pageScope.value = { kind: 'default' }

  if (routeName === 'Papers' || routeName === 'InstitutionCollegePapers') {
    if (!siteSlug.value) throw new Error(t('papersPage.listLoadFailed'))
    const institution = await getInstitution(siteSlug.value)
    if (signal.aborted) return {}
    currentInstitution.value = institution

    const college = routeName === 'InstitutionCollegePapers'
      ? String(routeParams.collegeSlug ?? '').trim()
      : ''

    pageScope.value = college
      ? { kind: 'institutionCollege', institutionName: institution.name, college }
      : { kind: 'institution', name: institution.name }

    return {
      institution_id: institution.id,
      college: college || undefined,
    }
  }

  if (routeName === 'LabPapers') {
    const lab = await getLab(String(routeParams.slug ?? ''))
    if (signal.aborted) return {}
    pageScope.value = { kind: 'lab', name: lab.name }
    return {
      lab_id: lab.id,
    }
  }

  throw new Error(t('papersPage.listLoadFailed'))
}
</script>

<style scoped>
.papers-container { width: 100%; max-width: 1080px; margin: 0 auto; padding: 22px 24px 40px; box-sizing: border-box; color: var(--scholar-text-1); }
.scope-header { margin-bottom: 12px; }
.scope-header h1 { margin: 0; font-size: clamp(24px, 2vw, 30px); }
.scope-header p { margin: 6px 0 0; color: var(--scholar-text-2); }
.browse-section { margin-top: 4px; }
.browse-section summary { cursor: pointer; width: fit-content; max-width: 100%; padding: 12px 0; box-sizing: border-box; min-height: 44px; color: var(--scholar-primary); font-weight: 500; }
.browse-group { display: flex; flex-wrap: wrap; align-items: baseline; gap: 2px 14px; padding-inline-start: 12px; }
.browse-label { font-size: 13px; color: var(--scholar-text-desc); }
.browse-chip-list { display: flex; flex-wrap: wrap; gap: 0 12px; }
.browse-chip { display: inline-flex; align-items: center; min-height: 44px; color: var(--scholar-primary); overflow-wrap: anywhere; }
:where(summary, a):focus-visible { outline: 2px solid var(--scholar-primary); outline-offset: 2px; }
@media (max-width: 640px) {
  .papers-container { padding: 16px 12px 32px; }
}
</style>
