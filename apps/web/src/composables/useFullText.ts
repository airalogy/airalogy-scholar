import { useI18n } from 'vue-i18n'
import type { PaperResponse } from '@/api/papers'
import type { DegreeThesisVersion } from '@/api/theses'
import { useAuth } from '@/composables/useAuth'
import { resolveSafeHttpUrl } from '@/utils/url'

type FullTextSource = PaperResponse | DegreeThesisVersion
interface FullTextAccess {
  previewUrl?: string
  downloadUrl?: string
  needsLogin?: boolean
  label: string
}

export const upcomingRelease = (version: DegreeThesisVersion): string | undefined => {
  const date = version.fulltext_embargo_until
  return date && Date.parse(date) > Date.now() ? date : undefined
}

export const useFullText = (): ((source: FullTextSource | null) => FullTextAccess) => {
  const { t } = useI18n()
  const { isLoggedIn } = useAuth()

  return (source) => {
    if (!source) return { label: t('fullText.missing') }

    // A legacy URL is not a substitute for an explicitly withheld action.
    const legacyUrl = 'file_url' in source ? source.file_url : undefined
    const previewUrl = resolveSafeHttpUrl(source.preview_url === undefined ? legacyUrl : source.preview_url)
    const downloadUrl = resolveSafeHttpUrl(source.download_url === undefined ? legacyUrl : source.download_url)
    if (previewUrl || downloadUrl) {
      return { previewUrl, downloadUrl, label: t(previewUrl ? 'fullText.readable' : 'fullText.downloadable') }
    }

    // The API can confirm the file exists while withholding its ID and links.
    const fileId = 'oss_file_id' in source ? source.oss_file_id : source.file_id
    if (!source.has_file && !fileId) return { label: t('fullText.missing') }
    if ('fulltext_visibility' in source) {
      if (source.fulltext_visibility === 'restricted' || source.visibility === 'restricted' ||
          source.fulltext_visibility !== source.visibility) return { label: t('fullText.closed') }
      const date = upcomingRelease(source)
      if (date) return { label: t('fullText.scheduled', { date }) }
    }
    if (!isLoggedIn.value && fileId) return { needsLogin: true, label: t('fullText.login') }
    return { label: t('fullText.closed') }
  }
}
