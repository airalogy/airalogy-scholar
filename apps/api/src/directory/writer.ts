import type { FastifyInstance } from 'fastify'
import type {
  Prisma,
  institution_directory_sources,
  institution_directory_writers,
} from '../../prisma/generated/client'
import { assertPermissionManager } from '../administrators/access'
import { lockMutationScope } from '../utils/advisory-lock'

type Tx = Prisma.TransactionClient
export const directoryWriter = (tx: Tx, institutionId: string) =>
  tx.institution_directory_writers.findUnique({ where: { institutionId } })

export const writerRevision = (
  writer: institution_directory_writers | null,
  sourceId: string,
  credentialId: string | null,
): number | null =>
  writer?.sourceId === sourceId && (!credentialId || credentialId === writer.credentialId)
    ? writer.revision
    : null

export const factSource = (
  source: institution_directory_sources,
  writer: institution_directory_writers | null,
): institution_directory_sources => ({ ...source, id: writer?.factSourceId ?? source.id })

export const directoryCredentialFilter = (institutionId: string) => ({
  institutionId,
  revokedAt: null,
  expiresAt: { gt: new Date() },
  scopes: { equals: ['directory:sync'] },
})

export const setDirectoryWriter = async (
  app: FastifyInstance,
  tx: Tx,
  institutionId: string,
  userId: string,
  input: {
    sourceId: string | null
    credentialId: string | null
    expectedRevision: number
    notes: string
  },
): Promise<void> => {
  await lockMutationScope(tx, 'institution-identity', institutionId)
  await assertPermissionManager(app, tx, institutionId, userId)
  const old = await directoryWriter(tx, institutionId)
  if ((old?.revision ?? 0) !== input.expectedRevision)
    throw app.httpErrors.conflict('Writer selection has changed; refresh before continuing')
  if (!input.notes.trim() || (!input.sourceId && input.credentialId))
    throw app.httpErrors.badRequest('Provide a reason and a valid source selection')
  let factSourceId = old?.factSourceId ?? null
  let factSequence = old?.factSequence ?? 0
  if (input.sourceId) {
    const source = await tx.institution_directory_sources.findFirst({
      where: { id: input.sourceId, institutionId, enabled: true },
    })
    if (!source)
      throw app.httpErrors.conflict('Choose an enabled directory source in this institution')
    if (
      input.credentialId &&
      !(await tx.institution_api_credentials.count({
        where: {
          ...directoryCredentialFilter(institutionId),
          id: input.credentialId,
          directorySourceId: source.id,
        },
      }))
    )
      throw app.httpErrors.conflict(
        'Choose a current directory credential bound to the selected source',
      )
    // A pre-upgrade deployment may have several separately owned populations. Never merge those namespaces implicitly.
    const historical = { institutionId, status: 'applied', writerRevision: null }
    if (!factSourceId && (await tx.institution_directory_runs.count({ where: historical }))) {
      if (
        !(await tx.institution_directory_runs.count({
          where: { ...historical, sourceId: source.id },
        }))
      )
        throw app.httpErrors.conflict(
          'Choose the historical personnel directory first; separate legacy directories are not merged automatically',
        )
      factSourceId = source.id
      factSequence = source.lastSequence
    } else if (
      factSourceId &&
      factSourceId !== source.id &&
      (await tx.institution_directory_runs.count({ where: { ...historical, sourceId: source.id } }))
    ) {
      throw app.httpErrors.conflict(
        'This source owns a different historical directory; reconcile it separately before handover',
      )
    }
  }
  if (
    (old?.sourceId ?? null) === input.sourceId &&
    (old?.credentialId ?? null) === input.credentialId
  )
    return
  const data = {
    sourceId: input.sourceId,
    credentialId: input.credentialId,
    factSourceId,
    factSequence,
    revision: input.expectedRevision + 1,
  }
  await tx.institution_directory_writers.upsert({
    where: { institutionId },
    create: { institutionId, ...data },
    update: data,
  })
  await tx.institution_identity_events.create({
    data: {
      institutionId,
      actorUserId: userId,
      action: 'directory_writer_changed',
      notes: JSON.stringify({
        previousSourceId: old?.sourceId ?? null,
        previousCredentialId: old?.credentialId ?? null,
        ...data,
        reason: input.notes.trim(),
      }),
    },
  })
}
