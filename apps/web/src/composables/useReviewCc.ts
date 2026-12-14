import { reactive } from 'vue'
import type { CcRecipient, ReviewStage } from '@/api/governance'

export const useReviewCc = () => {
  const recipients = reactive(new Map<string, CcRecipient>())
  const remember = (person: CcRecipient): void => {
    recipients.set(person.id, person)
  }
  const invalid = (stage: ReviewStage): boolean =>
    !!stage.ccPersonIds?.some(id => !recipients.get(id)?.active ||
      stage.groups.some(group => group.kind === 'designated' && group.personId === id))
  const names = (ids: string[], fallback: string): string =>
    ids.map(id => recipients.get(id)?.name ?? fallback).join(', ')
  return { recipients, remember, invalid, names }
}
