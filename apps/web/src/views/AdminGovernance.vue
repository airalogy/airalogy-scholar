<template>
  <div class="scholar-workspace">
    <div class="ws-container">
      <nav class="ws-crumbs" :aria-label="t('workspace.breadcrumb')">
        <router-link to="/admin">{{ t('adminHome.title') }}</router-link>
        <icon-right aria-hidden="true" />
        <router-link :to="{ name: 'AdminInstitutionMembers', params: { slug } }">{{
          t('governance.members')
        }}</router-link>
      </nav>
      <header class="ws-header">
        <div>
          <h1>{{ t(tab === 'mail' ? 'reviewMail.title' : access === 'monitor' && tab==='review' ? 'degreeTheses.workflowTitle' : access === 'monitor' && tab==='people' ? 'roster.adminTitle' : access === 'monitor' ? 'connectors.title' : 'governance.title') }}</h1>
          <p>
            {{ t(tab === 'mail' ? 'reviewMail.subtitle' : access === 'monitor' && tab==='review' ? 'degreeTheses.workflowSubtitle' : access === 'monitor' && tab==='people' ? 'roster.adminHint' : access === 'monitor' ? 'workspace.connectionsHint' : 'workspace.governanceHint') }}
          </p>
        </div>
        <a class="ws-tool" :href="handbook" target="_blank" rel="noopener"
          ><icon-book aria-hidden="true" />{{ t('personnel.handbook') }}</a
        >
      </header>
      <p v-if="checking" class="ws-message" role="status">{{ t('common.loading') }}</p>
      <div v-else-if="failed" class="ws-message" role="alert">
        {{ t('adminAccessDenied.verificationFailed') }}
        <button type="button" @click="checkAccess">{{ t('adminHome.retry') }}</button>
      </div>
      <p v-else-if="access === 'none'" class="ws-message" role="alert">
        {{ t('adminAccessDenied.message') }}
      </p>
      <template v-else>
        <nav
          ref="tabNav"
          class="ws-tabs"
          :aria-label="t('governance.title')"
        >
          <router-link
            v-for="item in allowedTabs"
            :key="item.key"
            custom
            :to="{ path: route.path, query: { tab: item.key } }"
            v-slot="{ href, navigate }"
          >
            <a :href="href" :aria-current="tab === item.key ? 'page' : undefined" @click="navigate"
              ><component :is="item.icon" aria-hidden="true" />{{ t(access === 'monitor' && item.key === 'review' ? 'degreeTheses.workflowTitle' : item.label) }}</a
            >
          </router-link>
        </nav>
        <DefaultReviewWorkflowPanel v-if="tab === 'review' && access === 'monitor'" settings
          :slug="slug" :content-type="reviewType" @select="selectType" />
        <ReviewGovernancePanel v-else-if="tab === 'review'" :key="slug" :slug="slug"
          :content-type="reviewType" @select="selectType" />
        <component v-else :is="activePanel" :key="slug" :slug="slug" v-bind="tab==='people' ? {canCorrect:access==='manage'} : tab==='claims'?{admin:true}:tab==='integrations'?{canManage:access==='manage'}:tab==='directory'?{initialRun:typeof route.query.run==='string'?route.query.run:undefined}:{}" />
      </template>
    </div>
  </div>
</template>
<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import {
  IconBook,
  IconEmail,
  IconBranch,
  IconFile,
  IconLink,
  IconRight,
  IconSafe,
  IconUserGroup,
} from '@arco-design/web-vue/es/icon'
import DirectorySyncPanel from '@/components/DirectorySyncPanel.vue'
import RosterPanel from '@/components/RosterPanel.vue'
import OutputClaimsPanel from '@/components/OutputClaimsPanel.vue'
import DefaultReviewWorkflowPanel from '@/components/DefaultReviewWorkflowPanel.vue'
import type { ReviewWorkflowContentType } from '@/api/institutions'
import ReviewGovernancePanel from '@/components/ReviewGovernancePanel.vue'
import ReviewMailSettingsPanel from '@/components/ReviewMailSettingsPanel.vue'
import ReviewRoutePanel from '@/components/ReviewRoutePanel.vue'
import InstitutionIntegrationsPanel from '@/components/InstitutionIntegrationsPanel.vue'
import { governanceAccess, type GovernanceAccess } from '@/utils/governanceAccess'
import { getMyProfile } from '@/api/users'
import { getCurrentPublicConfig } from '@/composables/usePublicConfig'
import '@/theme/workspace.css'
import '@/theme/review-workspace.css'

const { t, locale } = useI18n()
const route = useRoute()
const router = useRouter()
const reviewType = computed<ReviewWorkflowContentType>(() =>
  route.query.content === 'degree_thesis' ? 'degree_thesis' : 'paper',
)
const selectType = (content: ReviewWorkflowContentType): void => {
  void router.replace({ path: route.path, query: { tab: 'review', content } })
}
const slug = computed(() => String(route.params.slug))
const handbook = computed(
  () =>
    '/docs/' + (locale.value.startsWith('en') ? 'en' : 'zh') + '/administration/personnel-review',
)
const tabs = [
  {
    key: 'directory',
    label: 'governance.directory',
    icon: IconUserGroup,
    panel: DirectorySyncPanel,
  },
  { key: 'people', label: 'roster.title', icon: IconFile, panel: RosterPanel },
  {
    key: 'review',
    label: 'governance.reviewSettings',
    icon: IconSafe,
    panel: ReviewGovernancePanel,
  },
  { key: 'routes', label: 'routing.title', icon: IconBranch, panel: ReviewRoutePanel },
  { key: 'mail', label: 'reviewMail.title', icon: IconEmail, panel: ReviewMailSettingsPanel },
  { key: 'claims', label: 'outputs.title', icon: IconFile, panel: OutputClaimsPanel },
  {
    key: 'integrations',
    label: 'connectors.title',
    icon: IconLink,
    panel: InstitutionIntegrationsPanel,
  },
] as const
const access = ref<GovernanceAccess>('none')
const allowedTabs=computed(()=>access.value==='manage'?tabs:tabs.filter(i=>i.key==='integrations'||i.key==='people'||i.key==='review'||i.key==='mail'))
const tabNav = ref<HTMLElement | null>(null)
const checking = ref(true)
const failed = ref(false)
let generation = 0
const checkAccess = async (): Promise<void> => {
  const version = ++generation
  checking.value = true
  access.value = 'none'
  failed.value = false
  try {
    if (slug.value !== getCurrentPublicConfig().institution.slug) return
    const profile = await getMyProfile()
    if (version !== generation) return
    const membership = profile.institution_memberships.find((item) => item.slug === slug.value)
    access.value = governanceAccess(profile.admin_access.manage_platform, membership?.role)
  } catch {
    if (version === generation) failed.value = true
  } finally {
    if (version === generation) checking.value = false
  }
}
watch(slug, checkAccess, { immediate: true })
const tab = computed(() =>
  access.value === 'monitor'
    ? (route.query.tab === 'people' || route.query.tab === 'review' || route.query.tab === 'mail' ? route.query.tab : 'integrations')
    : (tabs.find((item) => item.key === route.query.tab)?.key ?? 'directory'),
)
watch(
  [tab, tabNav],
  () => {
    const nav = tabNav.value
    const active = nav?.querySelector<HTMLElement>('[aria-current="page"]')
    if (!nav || !active || nav.scrollWidth <= nav.clientWidth) return
    const bounds = nav.getBoundingClientRect()
    const link = active.getBoundingClientRect()
    if (link.left < bounds.left) nav.scrollLeft += link.left - bounds.left - 4
    else if (link.right > bounds.right) nav.scrollLeft += link.right - bounds.right + 4
  },
  { flush: 'post' },
)
const activePanel = computed(
  () => tabs.find((item) => item.key === tab.value)?.panel ?? DirectorySyncPanel,
)
</script>
