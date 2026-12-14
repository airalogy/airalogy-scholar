<template>
  <span v-if="!version.has_file && !version.file_id">{{ $t('fullText.missing') }}</span>
  <span v-else-if="version.fulltext_visibility === 'restricted'">{{ $t('fullText.closed') }}</span>
  <span v-else>
    {{ $t('degreeTheses.visibility.' + (version.fulltext_visibility ?? version.visibility)) }}
    <template v-if="upcomingRelease(version)"> · {{ $t('intake.from', { date: version.fulltext_embargo_until }) }}</template>
  </span>
</template>

<script setup lang="ts">
import type { DegreeThesisVersion } from '@/api/theses'
import { upcomingRelease } from '@/composables/useFullText'

defineProps<{ version: DegreeThesisVersion }>()
</script>
