import { isAbstractReference } from '../../../utils/abstract-text'
import { Type, type Static } from 'typebox'
import { createHash } from 'node:crypto'
import {
  TypeBoxValidatorCompiler,
  type FastifyPluginAsyncTypebox,
} from '@fastify/type-provider-typebox'
import type { Prisma } from '../../../../prisma/generated/client'
import { getConfiguredInstitution } from '../../../utils/institution-scope'
import { lockMutationScope } from '../../../utils/advisory-lock'
import { uploadOssFile } from '../../files/service'
import { ImportThesisBodySchema, ThesisIntakeSchema } from './schema'
import { applyThesisIntake } from './intake'
import { insertThesisRecord } from './service'

class Replay extends Error {
  constructor(
    readonly id: string,
    readonly collected: boolean,
  ) {
    super('Already imported')
  }
}

export const thesisImportRoutes: FastifyPluginAsyncTypebox = async (app) => {
  app.setValidatorCompiler(TypeBoxValidatorCompiler)
  for (const route of ['/import-draft', '/intake', '/intake/collect'])
    app.post(
      route,
      {
        bodyLimit: 23 * 1024 * 1024,
        config: {
          allowIntegrationAuth: true,
          integrationScopes: ['theses:import'],
          rateLimit: { max: 60, timeWindow: '1 minute' },
        },
        schema: {
          querystring: Type.Object(
            { batchKey: Type.Optional(Type.String({ pattern: '^[a-f0-9]{64}$' })) },
            { additionalProperties: false },
          ),
          body: route === '/intake' ? ThesisIntakeSchema : ImportThesisBodySchema,
          response: {
            200: Type.Object({
              code: Type.Literal(0),
              data: Type.Object({
                id: Type.String(),
                created: Type.Boolean(),
                outcome: Type.Optional(Type.String()),
                issue: Type.Optional(Type.String()),
              }),
            }),
          },
        },
      },
      async (request) => {
        const actor = request.user
        const institution = await getConfiguredInstitution(app)
        if (
          actor.token_type !== 'integration' ||
          !actor.credentialId ||
          actor.institutionId !== institution.id
        )
          throw app.httpErrors.forbidden('Institution thesis import credential required')
        const { pdf, ...fields } = request.body
        if (isAbstractReference(fields.abstract))
          throw app.httpErrors.badRequest('Expected abstract text, not a file name, path or link')
        const reference = fields.institution_reference.trim()
        const credentialId = actor.credentialId
        if (
          ![
            fields.title,
            fields.author_name,
            fields.major,
            fields.training_unit,
            fields.degree_category,
            fields.language,
          ].every((v) => v.trim())
        )
          throw app.httpErrors.badRequest('Required thesis metadata is blank')
        const buffer = pdf ? Buffer.from(pdf, 'base64') : null
        if (
          buffer &&
          (buffer.length > 16 * 1024 * 1024 ||
            buffer.toString('base64') !== pdf ||
            buffer.subarray(0, 5).toString() !== '%PDF-')
        )
          throw app.httpErrors.badRequest('Invalid or oversized PDF')
        const digest = createHash('sha256')
          .update(
            JSON.stringify(
              Object.entries({ ...fields, institution_reference: reference }).sort(([a], [b]) =>
                a.localeCompare(b),
              ),
            ),
          )
          .update('\u0000')
          .update(buffer ?? '')
          .digest('hex')
        const marker = `import-v1:${actor.credentialId}:${digest}`
        const where = {
          institutionId_institution_reference: {
            institutionId: institution.id,
            institution_reference: reference,
          },
        }
        const checkExisting = async (db: Prisma.TransactionClient): Promise<void> => {
          const row = await db.degree_theses.findUnique({
            where,
            select: {
              id: true,
              review_case: {
                select: {
                  collectedAt: true,
                  actions: {
                    where: { action: 'draft_imported', notes: marker },
                    take: 1,
                    select: { id: true },
                  },
                },
              },
            },
          })
          if (row?.review_case.actions.length)
            throw new Replay(row.id, Boolean(row.review_case.collectedAt))
          if (row)
            throw app.httpErrors.conflict(
              'Reference already exists with different provenance or content; review the change',
            )
        }
        const receipt = async (tx: Prisma.TransactionClient, thesisId: string): Promise<void> => {
          if (!request.query.batchKey) return
          const notes = 'snapshot:' + actor.credentialId + ':' + request.query.batchKey
          await lockMutationScope(tx, 'degree-thesis', thesisId)
          const { reviewCaseId, review_case } = await tx.degree_theses.findUniqueOrThrow({
            where: { id: thesisId },
            select: { reviewCaseId: true, review_case: { select: { status: true } } },
          })
          if (
            !(await tx.content_review_actions.findFirst({
              where: { caseId: reviewCaseId, action: 'import_receipt', notes },
              select: { id: true },
            }))
          )
            await tx.content_review_actions.create({
              data: {
                caseId: reviewCaseId,
                institutionId: institution.id,
                actorId: null,
                importCredentialId: credentialId,
                action: 'import_receipt',
                to_status: review_case.status,
                notes,
              },
            })
        }
        let id = ''
        let result: { outcome: string; issue?: string } | undefined
        const insert = async (tx: Prisma.TransactionClient, fileId?: string): Promise<void> => {
          await lockMutationScope(tx, 'degree-thesis-create', `${institution.id}:ref:${reference}`)
          await checkExisting(tx)
          id = await insertThesisRecord(
            tx,
            {
              ...fields,
              institution_reference: reference,
              institution_id: institution.id,
              visibility: 'restricted',
              file_id: fileId,
            },
            null,
            app.config?.INSTITUTION_CODE || institution.slug,
            { importMarker: marker, importCredentialId: credentialId, sourceIp: request.ip },
          )
          if (route !== '/import-draft')
            result = await applyThesisIntake(
              app,
              tx,
              institution.id,
              credentialId,
              id,
              (request.body as Static<typeof ThesisIntakeSchema>).release,
              route === '/intake/collect',
            )
          await receipt(tx, id)
        }
        try {
          await checkExisting(app.prisma)
          if (buffer)
            await uploadOssFile(app, buffer, 'thesis.pdf', 'application/pdf', null, {
              purpose: 'thesis',
              institutionId: institution.id,
              attachInTransaction: insert,
            })
          else await app.prisma.$transaction((tx) => insert(tx))
          return { code: 0 as const, data: { id, created: true, ...result } }
        } catch (error) {
          if (error instanceof Replay) {
            if (request.query.batchKey) await app.prisma.$transaction((tx) => receipt(tx, error.id))
            return {
              code: 0 as const,
              data: {
                id: error.id,
                created: false,
                ...(route !== '/import-draft' ? { outcome: 'replayed' } : {}),
                ...(route === '/intake/collect' && !error.collected
                  ? { issue: 'not_collected' }
                  : {}),
              },
            }
          }
          throw error
        }
      },
    )
}
