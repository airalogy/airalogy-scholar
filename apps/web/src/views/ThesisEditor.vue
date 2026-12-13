<template>
  <div class="editor-page">
    <header class="editor-header">
      <router-link :to="backPath" class="back-link">← {{ $t('common.back') }}</router-link>
      <h1>{{ isEditing ? $t('degreeTheses.editTitle') : $t('degreeTheses.createTitle') }}</h1>
      <p>{{ $t('degreeTheses.editorSubtitle') }}</p>
    </header>

    <div v-if="loading" class="state-card">{{ $t('common.loading') }}</div>
    <div v-else-if="!institutionId" class="state-card" role="alert">
      {{ errorMessage || $t('upload.noInstitutionMembership') }}
    </div>
    <form v-else ref="editorForm" class="editor-form" @submit.prevent="save(false)">
      <section class="form-section">
        <h2>{{ $t('degreeTheses.basicInfo') }}</h2>
        <div class="field-grid">
          <label class="field field--wide">
            <span>{{ $t('degreeTheses.titleLabel') }} *</span>
            <input v-model="form.title" required maxlength="500" />
          </label>
          <label class="field field--wide">
            <span>{{ $t('degreeTheses.titleEnLabel') }}</span>
            <input v-model="form.title_en" maxlength="500" />
          </label>
          <label class="field">
            <span>{{ $t('degreeTheses.authorLabel') }} *</span>
            <input v-model="form.author_name" required maxlength="100" />
          </label>
          <label class="field">
            <span>{{ $t('degreeTheses.studentIdLabel') }}</span>
            <input v-model="form.student_id" maxlength="100" />
          </label>
          <label class="field">
            <span>{{ $t('degreeTheses.institutionReferenceLabel') }}</span>
            <input
              v-model="form.institution_reference"
              :readonly="imported"
              :placeholder="$t('degreeTheses.institutionReferencePlaceholder')"
              maxlength="100"
            />
          </label>
          <label class="field">
            <span>{{ $t('degreeTheses.trainingUnitLabel') }} *</span>
            <input v-model="form.training_unit" required maxlength="200" />
          </label>
          <label class="field">
            <span>{{ $t('degreeTheses.majorLabel') }} *</span>
            <input v-model="form.major" required maxlength="200" />
          </label>
          <label class="field">
            <span>{{ $t('degreeTheses.degreeCategoryLabel') }} *</span>
            <select v-model="form.degree_category" required>
              <option value="" disabled>{{ $t('degreeTheses.degreeCategoryPlaceholder') }}</option>
              <option value="博士">{{ $t('degreeTheses.doctoral') }}</option>
              <option value="硕士">{{ $t('degreeTheses.masters') }}</option>
              <option value="学士">{{ $t('degreeTheses.bachelors') }}</option>
              <option value="其他">{{ $t('common.unknown') }}</option>
            </select>
          </label>
          <label class="field">
            <span>{{ $t('degreeTheses.awardYearLabel') }} *</span>
            <input v-model.number="form.award_year" required type="number" min="1900" max="2100" />
          </label>
          <label class="field field--wide">
            <span>{{ $t('degreeTheses.advisorsLabel') }}</span>
            <input v-model="advisorsText" :placeholder="$t('degreeTheses.multiValueHint')" />
          </label>
          <label class="field field--wide">
            <span>{{ $t('degreeTheses.keywordsLabel') }}</span>
            <input v-model="keywordsText" :placeholder="$t('degreeTheses.multiValueHint')" />
          </label>
          <label class="field field--wide">
            <span>{{ $t('degreeTheses.abstractLabel') }}</span>
            <textarea v-model="form.abstract" rows="8" maxlength="100000" />
            <small>{{ $t('degreeTheses.abstractHelp') }}</small>
          </label>
        </div>
      </section>

      <section class="form-section">
        <h2>{{ $t('degreeTheses.accessAndFile') }}</h2>
        <div class="field-grid">
          <label class="field">
            <span>{{ $t('degreeTheses.languageLabel') }}</span>
            <select v-model="form.language">
              <option value="zh-CN">中文</option>
              <option value="en-US">English</option>
              <option value="other">{{ $t('common.unknown') }}</option>
            </select>
          </label>
          <label class="field">
            <span>{{ $t('degreeTheses.visibilityLabel') }}</span>
            <select v-model="form.visibility" @change="resetFulltext">
              <option value="public">{{ $t('degreeTheses.visibilityPublic') }}</option>
              <option value="institution">{{ $t('degreeTheses.visibilityInstitution') }}</option>
              <option value="restricted">{{ $t('degreeTheses.visibilityRestricted') }}</option>
            </select>
          </label>
          <label class="field">
            <span>{{ $t('degreeTheses.confidentialityUntilLabel') }}</span>
            <input v-model="form.confidentiality_until" type="date" />
          </label>
          <label class="field field--wide file-field">
            <span>{{ $t('degreeTheses.fileLabel') }}</span>
            <input type="file" accept="application/pdf,.pdf" @change="onFileChange" />
            <small v-if="selectedFile">{{ selectedFile.name }}</small>
            <small v-else-if="form.file_id">{{ $t('degreeTheses.keepExistingFile') }}</small>
            <small>{{ $t('degreeTheses.fileHint') }}</small>
          </label>
          <template v-if="hasPdf">
            <label class="field">
              <span>{{ $t('intake.fulltext') }}</span>
              <select v-model="form.fulltext_visibility" :disabled="form.visibility === 'restricted'" @change="form.fulltext_embargo_until = ''">
                <option value="restricted">{{ $t(form.visibility === 'restricted' ? 'intake.closed' : 'intake.metadataOption') }}</option>
                <option v-if="form.visibility !== 'restricted'" :value="form.visibility">{{ $t('intake.fileOption') }}</option>
              </select>
            </label>
            <label v-if="form.fulltext_visibility !== 'restricted'" class="field">
              <span>{{ $t('intake.embargo') }}</span>
              <input v-model="form.fulltext_embargo_until" type="date" />
            </label>
          </template>
          <div class="access-preview field--wide" role="status">
            <strong>{{ $t('intake.previewTitle') }}</strong>
            <span>{{ readerPreview }}</span>
            <small v-if="!hasPdf">{{ $t('intake.missingPdf') }}</small>
            <small v-if="form.visibility !== 'restricted' && form.confidentiality_until">{{ $t('intake.confidentialPreview', { date: form.confidentiality_until }) }}</small>
            <small v-if="pdfOpen && form.fulltext_embargo_until">{{ $t('intake.embargoPreview', { date: form.fulltext_embargo_until }) }}</small>
          </div>
        </div>
      </section>

      <div v-if="errorMessage" class="error-message">{{ errorMessage }}</div>
      <footer class="form-actions">
        <button class="secondary-btn" type="submit" :disabled="saving">
          {{ saving ? $t('degreeTheses.saving') : $t(imported ? 'recordState.save' : 'degreeTheses.saveDraft') }}
        </button>
        <button class="primary-btn" type="button" :disabled="saving" @click="save(true)">
          {{ saving ? $t('degreeTheses.saving') : $t('degreeTheses.saveAndSubmit') }}
        </button>
      </footer>
    </form>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import { Message } from '@arco-design/web-vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'
import { isAbstractReference } from '@/utils/abstractText'
import { getMyProfile } from '@/api/users'
import { useSubmissionInstitution } from '@/composables/useSubmissionInstitution'
import {
  createDegreeThesis,
  getDegreeThesis,
  submitDegreeThesis,
  updateDegreeThesis,
  uploadDegreeThesisFile,
  type DegreeThesisInput,
  type DegreeThesisVisibility,
} from '@/api/theses'

const route = useRoute()
const router = useRouter()
const { t } = useI18n()
const thesisId = computed(() => String(route.params.id ?? ''))
const isEditing = computed(() => Boolean(thesisId.value))
const backPath = computed(() => (isEditing.value ? `/theses/${thesisId.value}` : '/theses/mine'))
const loading = ref(true)
const saving = ref(false)
const errorMessage = ref('')
const { resolveInstitution } = useSubmissionInstitution()
const institutionId = ref('')
const selectedFile = ref<File | null>(null)
const editorForm = ref<HTMLFormElement | null>(null)
const advisorsText = ref('')
const keywordsText = ref('')
const imported = ref(false)
const form = reactive<DegreeThesisInput>({
  institution_reference: '',
  title: '',
  title_en: '',
  author_name: '',
  student_id: '',
  training_unit: '',
  major: '',
  degree_category: '',
  award_year: new Date().getFullYear(),
  advisors: [],
  abstract: '',
  keywords: [],
  language: 'zh-CN',
  visibility: 'public' as DegreeThesisVisibility,
  fulltext_visibility: 'restricted',
  fulltext_embargo_until: '',
  confidentiality_until: '',
  file_id: undefined,
})

const hasPdf = computed(() => Boolean(selectedFile.value || form.file_id))
const pdfOpen = computed(() => hasPdf.value && form.visibility !== 'restricted' && form.fulltext_visibility === form.visibility)
const readerPreview = computed(() => {
  if (form.visibility === 'restricted') return t('intake.internalOnly')
  const audience = t('degreeTheses.visibility.' + form.visibility)
  return t(pdfOpen.value ? 'intake.previewFile' : 'intake.previewMetadata', { audience })
})
const resetFulltext = (): void => {
  form.fulltext_visibility = 'restricted'
  form.fulltext_embargo_until = ''
}

const splitValues = (value: string): string[] => {
  return [...new Set(value.split(/[，,;；]/u).map((item) => item.trim()).filter(Boolean))]
}

const getErrorMessage = (error: unknown): string => {
  if (typeof error === 'object' && error && 'response' in error) {
    const response = (error as { response?: { data?: { message?: string } } }).response
    return response?.data?.message || t('degreeTheses.saveFailed')
  }
  return t('degreeTheses.saveFailed')
}

const onFileChange = (event: Event): void => {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0] ?? null
  if (!file) {
    selectedFile.value = null
    return
  }
  if (file.type !== 'application/pdf' && !file.name.toLocaleLowerCase('en-US').endsWith('.pdf')) {
    selectedFile.value = null
    input.value = ''
    errorMessage.value = t('degreeTheses.invalidFileType')
    return
  }
  if (file.size > 25 * 1024 * 1024) {
    selectedFile.value = null
    input.value = ''
    errorMessage.value = t('degreeTheses.fileTooLarge')
    return
  }
  errorMessage.value = ''
  selectedFile.value = file
  resetFulltext()
}

const load = async (): Promise<void> => {
  loading.value = true
  try {
    if (!isEditing.value) {
      const institution = await resolveInstitution(await getMyProfile())
      institutionId.value = institution?.id ?? ''
      return
    }
    const thesis = await getDegreeThesis(thesisId.value)
    if (!thesis.can_edit || !thesis.current_version) {
      await router.replace(`/theses/${thesis.id}`)
      return
    }
    institutionId.value = thesis.institution_id
    imported.value = thesis.record_state?.source === 'integration'
    const version = thesis.current_version
    Object.assign(form, {
      institution_reference: thesis.institution_reference ?? '',
      title: version.title,
      title_en: version.title_en ?? '',
      author_name: version.author_name,
      student_id: version.student_id ?? '',
      training_unit: version.training_unit,
      major: version.major,
      degree_category: version.degree_category,
      award_year: version.award_year,
      abstract: version.abstract ?? '',
      language: version.language,
      visibility: version.visibility,
      fulltext_visibility: version.fulltext_visibility ?? version.visibility,
      fulltext_embargo_until: version.fulltext_embargo_until ?? '',
      confidentiality_until: version.confidentiality_until ?? '',
      file_id: version.file_id ?? undefined,
    })
    advisorsText.value = version.advisors.join('，')
    keywordsText.value = version.keywords.join('，')
  } catch (error) {
    errorMessage.value = getErrorMessage(error)
  } finally {
    loading.value = false
  }
}

const save = async (submitAfterSave: boolean): Promise<void> => {
  if (isAbstractReference(form.abstract)) {
    errorMessage.value = t('degreeTheses.abstractHelp')
    return
  }
  if (!editorForm.value?.reportValidity()) {
    return
  }
  if (
    !institutionId.value ||
    !form.title.trim() ||
    !form.author_name.trim() ||
    !form.training_unit.trim() ||
    !form.major.trim() ||
    !form.degree_category.trim()
  ) {
    errorMessage.value = t('degreeTheses.requiredFields')
    return
  }
  saving.value = true
  errorMessage.value = ''
  try {
    let fileId = form.file_id
    if (selectedFile.value) {
      fileId = await uploadDegreeThesisFile(selectedFile.value, institutionId.value)
    }
    const payload: DegreeThesisInput = {
      ...form,
      institution_reference: form.institution_reference?.trim() || null,
      title_en: form.title_en?.trim() || undefined,
      student_id: form.student_id?.trim() || undefined,
      abstract: form.abstract?.trim() || undefined,
      confidentiality_until: form.confidentiality_until || undefined,
      fulltext_visibility: fileId ? form.fulltext_visibility : 'restricted',
      fulltext_embargo_until: pdfOpen.value ? form.fulltext_embargo_until || null : null,
      file_id: fileId,
      advisors: splitValues(advisorsText.value),
      keywords: splitValues(keywordsText.value),
    }
    const thesis = isEditing.value
      ? await updateDegreeThesis(thesisId.value, payload)
      : await createDegreeThesis({ ...payload, institution_id: institutionId.value })
    const result = submitAfterSave ? await submitDegreeThesis(thesis.id) : thesis
    Message.success(
      submitAfterSave ? t('degreeTheses.submitSuccess') : t(imported.value ? 'recordState.saved' : 'degreeTheses.saveSuccess'),
    )
    await router.push(`/theses/${result.id}`)
  } catch (error) {
    errorMessage.value = getErrorMessage(error)
  } finally {
    saving.value = false
  }
}

onMounted(load)
</script>

<style scoped>
.editor-page { max-width: 980px; margin: 0 auto; padding: 40px 36px 80px; }
.editor-header { margin-bottom: 28px; }
.back-link { color: var(--scholar-text-secondary); text-decoration: none; }
h1 { margin: 0 0 10px; font-size: 32px; }
.editor-header p:last-child { color: var(--scholar-text-secondary); }
.editor-form { display: grid; gap: 20px; }
.form-section { background: #fff; border: 1px solid var(--scholar-border-light); border-radius: 14px; padding: 26px; }
.form-section h2 { margin: 0 0 22px; font-size: 19px; }
.field-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 18px; }
.access-preview { display: grid; gap: 4px; padding: 14px 16px; background: var(--scholar-primary-light); color: var(--scholar-text-primary); border-radius: 10px; font-size: 14px; line-height: 1.6; }
.access-preview strong { color: var(--scholar-primary); }
.access-preview small { color: var(--scholar-text-secondary); }
.field, .field input, .field select, .field textarea { min-width: 0; overflow-wrap: anywhere; }
.field small { line-height: 1.5; }
.field { display: grid; gap: 8px; color: var(--scholar-text-secondary); font-size: 14px; }
.field--wide { grid-column: 1 / -1; }
.field input, .field select, .field textarea { width: 100%; box-sizing: border-box; border: 1px solid var(--scholar-border-input); border-radius: 8px; padding: 10px 12px; color: var(--scholar-text-primary); background: #fff; font: inherit; }
.field textarea { resize: vertical; }
.file-field small { color: var(--scholar-text-secondary); }
.form-actions { display: flex; justify-content: flex-end; gap: 12px; }
.primary-btn, .secondary-btn { border-radius: 8px; padding: 11px 22px; font-weight: 600; cursor: pointer; }
.primary-btn { border: 1px solid var(--scholar-primary); color: #fff; background: var(--scholar-primary); }
.secondary-btn { border: 1px solid var(--scholar-border-input); background: #fff; }
.primary-btn:disabled, .secondary-btn:disabled { opacity: .55; cursor: not-allowed; }
.state-card, .error-message { padding: 24px; border-radius: 10px; background: #fff; border: 1px solid var(--scholar-border-light); }
.error-message { color: #b42318; background: #fff4f2; border-color: #fecdca; }
@media (max-width: 700px) { .editor-page { padding: 28px 18px 60px; } .field-grid { grid-template-columns: minmax(0, 1fr); } .form-actions { flex-wrap: wrap; } .field--wide { grid-column: auto; } }
</style>
