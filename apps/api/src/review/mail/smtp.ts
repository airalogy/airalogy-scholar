import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import dns from 'node:dns/promises'
import { isIP } from 'node:net'
import ipaddr from 'ipaddr.js'
import nodemailer from 'nodemailer'
import type { FastifyInstance } from 'fastify'
import type { institution_review_mail } from '../../../prisma/generated/client'

type Environment = FastifyInstance['config']
export type SmtpAccount = Pick<
  institution_review_mail,
  'institutionId' | 'host' | 'port' | 'username' | 'sender'
>
export const validMailbox = (address: string): boolean =>
  /^[a-z0-9_+.-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(address) && address.length <= 254

export const mailEnvironment = (config: Environment) => {
  const hosts = [
    ...new Set(
      (config.REVIEW_SMTP_HOSTS ?? '')
        .split(',')
        .map((value) => value.trim().toLowerCase())
        .filter(
          (value) =>
            !isIP(value) &&
            value.length <= 253 &&
            /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(value),
        ),
    ),
  ]
  const url = config.REVIEW_PUBLIC_ORIGIN
  const origin =
    URL.canParse(url) &&
    new URL(url).protocol === 'https:' &&
    new URL(url).origin === url.replace(/\/$/, '')
      ? new URL(url).origin
      : ''
  const ready = Boolean(
    origin && hosts.length && /^[a-f0-9]{64}$/i.test(config.REVIEW_SMTP_KEY ?? ''),
  )
  return { hosts, origin, ready }
}

const context = (account: SmtpAccount): Buffer =>
  Buffer.from(
    JSON.stringify([
      account.institutionId,
      account.host,
      account.port,
      account.username,
      account.sender,
    ]),
  )
export const sealPassword = (key: string, account: SmtpAccount, password: string): string => {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', Buffer.from(key, 'hex'), iv)
  cipher.setAAD(context(account))
  const data = Buffer.concat([cipher.update(password, 'utf8'), cipher.final()])
  return Buffer.concat([iv, cipher.getAuthTag(), data]).toString('base64')
}
export const openPassword = (key: string, account: SmtpAccount, encrypted: string): string => {
  const data = Buffer.from(encrypted, 'base64')
  const cipher = createDecipheriv('aes-256-gcm', Buffer.from(key, 'hex'), data.subarray(0, 12))
  cipher.setAAD(context(account))
  cipher.setAuthTag(data.subarray(12, 28))
  return Buffer.concat([cipher.update(data.subarray(28)), cipher.final()]).toString('utf8')
}

export interface ReviewMessage {
  to: string
  kind: string
  taskId?: string
  id?: string
}
const subjects: Record<string, string> = {
  test: '邮件发送测试 / Test email',
  task: '有新的审核待办 / New review task',
  cc: '收到审核抄送，无需审批 / Review copy — no action required',
  reminder: '审核待办即将到期 / Review task due soon',
}

export const sendReviewMail = async (
  config: Environment,
  account: SmtpAccount,
  password: string,
  message: ReviewMessage,
): Promise<void> => {
  const { hosts, origin, ready } = mailEnvironment(config)
  if (
    !ready ||
    !hosts.includes(account.host) ||
    ![465, 587].includes(account.port) ||
    !validMailbox(account.sender) ||
    !validMailbox(message.to)
  )
    throw new Error('Invalid mail configuration')
  // Resolve the explicitly approved name once. Allow campus networks, never metadata or loopback.
  const addresses = await dns.lookup(account.host, { all: true })
  const address = addresses.find((entry) =>
    ['unicast', 'private', 'uniqueLocal'].includes(ipaddr.process(entry.address).range()),
  )
  if (!address) throw new Error('Unavailable mail server')
  const transport = nodemailer.createTransport({
    host: address.address,
    port: account.port,
    secure: account.port === 465,
    requireTLS: true,
    tls: { servername: account.host, rejectUnauthorized: true, minVersion: 'TLSv1.2' },
    auth: { user: account.username, pass: password },
    disableFileAccess: true,
    disableUrlAccess: true,
    connectionTimeout: 8000,
    greetingTimeout: 8000,
    socketTimeout: 15000,
    logger: false,
    debug: false,
  })
  const subject = '[Scholar] ' + subjects[message.kind]
  const text = message.taskId
    ? subject +
      '\n\n请登录 Scholar 查看。 / Sign in to Scholar to view:\n' +
      origin +
      '/reviews/tasks/' +
      message.taskId
    : '这是您在 Scholar 后台发起的测试，不会启用通知。\nThis test does not enable notifications.'
  try {
    const result = await transport.sendMail({
      from: account.sender,
      to: message.to,
      subject,
      text,
      ...(message.id
        ? { messageId: '<' + message.id + '@' + account.sender.split('@')[1] + '>' }
        : {}),
    })
    if (!result.accepted.length) throw new Error('Message not accepted')
  } finally {
    transport.close()
  }
}
