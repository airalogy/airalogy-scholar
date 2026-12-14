import type { Prisma, review_inbox_events } from '../../../prisma/generated/client'
import { eligibleGrantPeople } from '../authorization'

// Only new, activated assignments produce mail. OA retries/reconciliation must not replay it.
export const scheduleReviewMail = async (
  tx: Prisma.TransactionClient,
  event: review_inbox_events,
): Promise<void> => {
  const task = await tx.content_review_tasks.findUniqueOrThrow({
    where: { id: event.taskId },
    include: { step: { select: { institutionId: true } } },
  })
  const { institutionId } = task.step
  const settings = await tx.institution_review_mail.findUnique({
    where: { institutionId },
    select: { enabled: true, tasks: true, copies: true, reminders: true },
  })
  if (!settings?.enabled || task.exception) return
  const copy = task.kind === 'cc'
  if (task.status !== (copy ? 'notified' : 'pending')) return
  const personId = task.assignedPersonId ?? task.personId
  const recipients = personId
    ? [{ id: personId }]
    : task.role
      ? await eligibleGrantPeople(tx, institutionId, task.role, task.nodeId)
      : []
  const jobs: Prisma.review_mail_jobsCreateManyInput[] = []
  const now = new Date()
  for (const person of recipients) {
    const base = { eventId: event.id, institutionId, personId: person.id }
    if (copy ? settings.copies : settings.tasks)
      jobs.push({ ...base, kind: copy ? 'cc' : 'task', availableAt: now })
    if (!copy && task.dueAt && settings.reminders && task.dueAt > now) {
      // For short deadlines use the halfway point rather than two emails at activation.
      const lead = Math.min(24 * 3600000, (task.dueAt.getTime() - now.getTime()) / 2)
      jobs.push({ ...base, kind: 'reminder', availableAt: new Date(task.dueAt.getTime() - lead) })
    }
  }
  if (jobs.length) await tx.review_mail_jobs.createMany({ data: jobs, skipDuplicates: true })
}
