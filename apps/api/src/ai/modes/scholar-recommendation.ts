import type { FastifyInstance } from 'fastify'
import type { ChatCompletionMessageParam } from 'openai/resources/chat/completions'
import { getConfiguredInstitution } from '../../utils/institution-scope'
import { getAiRuntime } from '../client'
import { embedTexts } from '../embeddings'
import {
  SCHOLAR_RECOMMENDATION_EMPTY_RESPONSE,
  SCHOLAR_RECOMMENDATION_SYSTEM_PROMPT,
} from '../prompts/scholar-recommendation'
import type { AiMessage, AiModeHandler } from '../types'

export interface ScholarSearchResult {
  paperId: string
  doi: string | null
  scholarIds: string[]
  scholarNames: string[]
  title: string | null
  abstract: string | null
  score: number
}

export const buildScholarRetrievalQuery = (messages: AiMessage[]): string => {
  return messages
    .filter((message) => message.role === 'user')
    .slice(-3)
    .map((message) => message.content.trim())
    .filter(Boolean)
    .join(' ')
}

const formatScholarContext = (results: ScholarSearchResult[]): string => {
  return results
    .map((result, index) => {
      const scholars = result.scholarNames.filter(Boolean).join('、') || '未标注'
      const abstract = result.abstract?.trim()
      return [
        `【论文 ${index + 1}】`,
        `标题：${result.title?.trim() || '未命名论文'}`,
        result.doi ? `DOI：${result.doi}` : null,
        `相关学者：${scholars}`,
        abstract ? `摘要：${abstract.slice(0, 500)}` : null,
      ]
        .filter((line): line is string => Boolean(line))
        .join('\n')
    })
    .join('\n\n')
}

export const buildScholarRecommendationMessages = (
  messages: AiMessage[],
  results: ScholarSearchResult[],
): ChatCompletionMessageParam[] => {
  const conversation = messages.filter((message) => message.role !== 'system')
  let latestUserIndex = -1
  for (let index = conversation.length - 1; index >= 0; index -= 1) {
    if (conversation[index].role === 'user') {
      latestUserIndex = index
      break
    }
  }

  const scholarContext = formatScholarContext(results)
  const contextualMessages: ChatCompletionMessageParam[] = conversation.map((message, index) => {
    if (index !== latestUserIndex) {
      return message
    }

    return {
      role: 'user',
      content: `${message.content}\n\n以下是从 Scholar 数据库检索到的候选论文与学者：\n\n${scholarContext}`,
    }
  })

  return [{ role: 'system', content: SCHOLAR_RECOMMENDATION_SYSTEM_PROMPT }, ...contextualMessages]
}

export const searchScholarEmbeddings = async (
  fastify: FastifyInstance,
  query: string,
  limit = 5,
): Promise<ScholarSearchResult[]> => {
  if (!query.trim()) {
    return []
  }

  const [queryEmbedding] = await embedTexts(fastify, [query])
  if (!queryEmbedding) {
    return []
  }

  return searchScholarEmbeddingsByVector(fastify, queryEmbedding, limit)
}

export const searchScholarEmbeddingsByVector = async (
  fastify: FastifyInstance,
  queryEmbedding: number[],
  limit = 5,
): Promise<ScholarSearchResult[]> => {
  const institution = await getConfiguredInstitution(fastify)
  const vector = `[${queryEmbedding.join(',')}]`
  return fastify.prisma.$queryRawUnsafe<ScholarSearchResult[]>(
    `WITH candidates AS (
       SELECT paper_id, min(embedding <=> $1::vector) AS distance
       FROM scholar_embeddings
       WHERE embedding IS NOT NULL AND paper_id IS NOT NULL
       GROUP BY paper_id
     ), listed AS (
       SELECT DISTINCT "scholarId" FROM roster_display
       WHERE "institutionId" = $3::uuid AND listed AND "scholarId" IS NOT NULL
     )
     SELECT p.id AS "paperId", p.doi, p.title, p.abstract,
            array_agg(s.id ORDER BY s.id) AS "scholarIds",
            array_agg(s.name ORDER BY s.id) AS "scholarNames",
            1 - c.distance AS score
     FROM candidates c
     JOIN papers p ON p.id = c.paper_id
     JOIN scholar_papers sp ON sp."paperId" = p.id
     JOIN listed l ON l."scholarId" = sp."scholarId"
     JOIN scholars s ON s.id = l."scholarId"
     WHERE EXISTS (
       SELECT FROM paper_claims pc JOIN content_review_cases rc ON rc.id = pc."reviewCaseId"
       WHERE pc."paperId" = p.id AND pc."institutionId" = $3::uuid AND rc.status = 'approved'
     )
     GROUP BY p.id, c.distance
     ORDER BY c.distance, p.id
     LIMIT $2`,
    vector,
    limit,
    institution.id,
  )
}

const loadScholarResults = async (
  fastify: FastifyInstance,
  messages: AiMessage[],
): Promise<ScholarSearchResult[]> => {
  const query = buildScholarRetrievalQuery(messages)
  return searchScholarEmbeddings(fastify, query)
}

export const scholarRecommendationHandler: AiModeHandler = {
  complete: async (fastify, messages): Promise<string> => {
    const results = await loadScholarResults(fastify, messages)
    if (results.length === 0) {
      return SCHOLAR_RECOMMENDATION_EMPTY_RESPONSE
    }

    const runtime = getAiRuntime(fastify)
    const response = await runtime.client.chat.completions.create({
      model: runtime.chatModel,
      messages: buildScholarRecommendationMessages(messages, results),
    })
    return response.choices[0].message.content ?? SCHOLAR_RECOMMENDATION_EMPTY_RESPONSE
  },

  stream: async (fastify, messages, signal) => {
    const results = await loadScholarResults(fastify, messages)
    if (results.length === 0) {
      return {
        directContent: SCHOLAR_RECOMMENDATION_EMPTY_RESPONSE,
        stream: null,
      }
    }

    const runtime = getAiRuntime(fastify)
    const stream = await runtime.client.chat.completions.create(
      {
        model: runtime.chatModel,
        messages: buildScholarRecommendationMessages(messages, results),
        stream: true,
      },
      { signal },
    )
    return {
      directContent: null,
      stream,
    }
  },
}
