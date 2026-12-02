// Applying a scanned plan: create or update each bot, write its files, then restore tools and automations.
import { randomUUID } from 'node:crypto'
import { readFile, rm } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { BOT_AVATAR_FILE } from '../../../shared/bot-avatar'
import type { Bot } from '../../../shared/bot-types'
import type { BotToolServer } from '../../../shared/bot-tools'
import type { Automation } from '../../../shared/automations/automation-definition'
import {
  EVENT_ONLY_SCHEDULE,
  type AutomationEventTrigger
} from '../../../shared/automation-event-triggers'
import type { AutomationBotResultsTo } from '../../../shared/automation-bot-target'
import type {
  BotDirectoryAutomation,
  BotDirectorySnapshot
} from '../../../shared/bots/bot-directory-format'
import {
  botDirectoryRemovals,
  botDirectoryUpdateFields,
  type BotDirectoryDecision,
  type BotDirectoryRow
} from '../../../shared/bots/bot-directory-plan'
import { botDirectoryKickoff } from '../../../shared/bots/bot-directory-kickoff'
import type { RuntimeAutomationCreateInput } from '../../runtime/integrations/automations/runtime-automation-run-context'
import type { BotController } from '../bot-controller'
import { botHomeFolder, type BotHomeFilesystem } from '../bot-home'
import { changeBotToolServers } from '../bot-tools-file'
import { linkBotOwnSkills } from '../bot-own-skills'
import type { BotDirectoryAutomationUpdate } from './bot-directory-apply-deps'

export type BotDirectoryApplyDeps = {
  bots: Pick<BotController, 'create' | 'update' | 'delete' | 'setAvatarImage'>
  botsList: () => readonly Bot[]
  filesystem: BotHomeFilesystem
  botsRoot: string
  createAutomation: (input: RuntimeAutomationCreateInput) => Promise<Automation>
  updateAutomation: (id: string, updates: BotDirectoryAutomationUpdate) => Promise<Automation>
  deleteAutomation: (id: string) => Promise<unknown>
  automationsFor: (botId: string) => readonly Automation[]
  sendFirstTurn: (bot: Bot, text: string) => void
  now: number
  exportedAt?: string
}

export type BotDirectoryApplyResult = {
  created: { rowId: string; botId: string }[]
  updated: { rowId: string; botId: string }[]
  skipped: string[]
  failed: { rowId: string; error: string }[]
  warnings: { rowId: string; message: string }[]
  needsAttention: { rowId: string; kind: string; name: string }[]
}

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error)

function resultsToOf(
  item: BotDirectoryAutomation,
  existing?: Automation
): { resultsTo: AutomationBotResultsTo; needsPick: boolean } {
  const target = item.resultsTo
  if (target === 'chat' || target === 'none') {
    return { resultsTo: target, needsPick: false }
  }
  if (target === 'thread') {
    const restorable =
      item.runsIn === 'new' &&
      (item.on ?? []).length > 0 &&
      (item.on ?? []).every((trigger) => !['webhook', 'gmail', 'calendar'].includes(trigger.source))
    return restorable
      ? { resultsTo: 'thread', needsPick: false }
      : { resultsTo: 'chat', needsPick: true }
  }
  const same = existing?.bot?.resultsTo
  if (same && typeof same === 'object' && 'channel' in same && target.kind === 'slack-channel') {
    return { resultsTo: same, needsPick: false }
  }
  if (same && typeof same === 'object' && 'linearIssue' in same && target.kind === 'linear-issue') {
    return { resultsTo: same, needsPick: false }
  }
  return { resultsTo: 'chat', needsPick: true }
}

// Cloud rule ids are meaningless here; each host rebuilds them, and several need distinct ones.
const restoredTriggers = (item: BotDirectoryAutomation): AutomationEventTrigger[] =>
  (item.on ?? []).map((trigger) =>
    trigger.source === 'webhook' ? { ...trigger, id: '', rev: 0 } : { ...trigger, id: randomUUID() }
  )

const isEventOnly = (item: BotDirectoryAutomation, resultsTo: AutomationBotResultsTo): boolean =>
  resultsTo === 'thread' || ((item.on ?? []).length > 0 && item.rrule === EVENT_ONLY_SCHEDULE.rrule)

function toolsWithoutSecrets(snapshot: BotDirectorySnapshot): BotToolServer[] {
  return snapshot.tools.map((tool) =>
    'url' in tool
      ? { name: tool.name, url: tool.url, transport: 'http' as const }
      : { name: tool.name, command: tool.command, args: tool.args }
  )
}

async function writeFiles(
  deps: BotDirectoryApplyDeps,
  bot: Bot,
  row: BotDirectoryRow,
  prune: boolean
): Promise<void> {
  const home = botHomeFolder(bot, deps.botsRoot)
  for (const file of row.files) {
    if (file.path === BOT_AVATAR_FILE) {
      continue
    }
    const target = join(home, ...file.path.split('/'))
    await deps.filesystem.makeDirectory(dirname(target))
    if (file.text !== null) {
      await deps.filesystem.replaceBytes(target, Buffer.from(file.text, 'utf8'))
    } else {
      const bytes = await readFile(join(row.sourcePath, ...file.path.split('/'))).catch(() => null)
      if (bytes) {
        await deps.filesystem.replaceBytes(target, bytes)
      }
    }
  }
  const removals = botDirectoryRemovals(row, { rowId: row.rowId, action: 'update', prune })
  for (const path of removals.files) {
    if (path === BOT_AVATAR_FILE) {
      continue
    }
    await rm(join(home, ...path.split('/')), { force: true })
  }
  if (prune) {
    const skillFiles = row.files.filter((file) => file.path.startsWith('skills/'))
    const kept = new Set(skillFiles.map((file) => file.path.split('/')[1]))
    for (const name of await deps.filesystem.listNames(join(home, 'skills'))) {
      if (!kept.has(name)) {
        await rm(join(home, 'skills', name), { recursive: true, force: true })
      }
    }
  }
  await linkBotOwnSkills(home)
}

async function restoreAutomations(
  deps: BotDirectoryApplyDeps,
  bot: Bot,
  row: BotDirectoryRow,
  prune: boolean
): Promise<{ targets: string[]; needsAttention: string[] }> {
  const existing = [...deps.automationsFor(bot.id)]
  const targets: string[] = []
  const needsAttention: string[] = []
  for (const item of row.automations) {
    const match = existing.find((automation) => automation.name === item.name)
    const { resultsTo, needsPick } = resultsToOf(item, match)
    if (needsPick) {
      targets.push(`${item.name}: ${item.resultsTo === 'thread' ? 'thread' : 'previous target'}`)
      needsAttention.push(item.name)
    }
    const on = restoredTriggers(item)
    const eventOnly = isEventOnly(item, resultsTo)
    await (match
      ? deps.updateAutomation(match.id, {
          name: item.name,
          prompt: item.prompt,
          on,
          rrule: item.rrule,
          timezone: item.timezone,
          ...(item.timezoneExplicit ? { timezoneExplicit: true } : {}),
          ...(eventOnly ? { dtstart: EVENT_ONLY_SCHEDULE.dtstart } : {}),
          enabled: item.enabled && !needsPick,
          bot: { botId: bot.id, runsIn: item.runsIn, resultsTo }
        })
      : deps.createAutomation({
          name: item.name,
          prompt: item.prompt,
          agentId: bot.agent,
          bot: { botId: bot.id, runsIn: item.runsIn, resultsTo },
          ...(on.length > 0 ? { on } : {}),
          rrule: item.rrule,
          dtstart: eventOnly ? EVENT_ONLY_SCHEDULE.dtstart : deps.now,
          timezone: item.timezone,
          ...(item.timezoneExplicit ? { timezoneExplicit: true } : {}),
          enabled: false
        }))
  }
  if (prune) {
    const names = new Set(row.automations.map((item) => item.name))
    for (const automation of existing) {
      if (!names.has(automation.name)) {
        await deps.deleteAutomation(automation.id)
      }
    }
  }
  return { targets, needsAttention }
}

function missingConnectors(bot: Bot, snapshot: BotDirectorySnapshot): string[] {
  const known: Record<string, [present: boolean, title: string]> = {
    slack: [Boolean(bot.slack || bot.slackApps?.length), 'Slack'],
    linear: [Boolean(bot.linear || bot.linearWorkspaces?.length), 'Linear'],
    github: [Boolean(bot.github), 'GitHub'],
    google: [Boolean(bot.google), 'Google']
  }
  return snapshot.connectors.flatMap((connector) => {
    const entry = known[connector.kind]
    return entry && !entry[0] ? [entry[1]] : []
  })
}

export async function applyBotDirectoryPlan(
  deps: BotDirectoryApplyDeps,
  rows: readonly BotDirectoryRow[],
  decisions: readonly BotDirectoryDecision[]
): Promise<BotDirectoryApplyResult> {
  const result: BotDirectoryApplyResult = {
    created: [],
    updated: [],
    skipped: [],
    failed: [],
    warnings: [],
    needsAttention: []
  }
  for (const decision of decisions) {
    const row = rows.find((candidate) => candidate.rowId === decision.rowId)
    if (!row?.snapshot || row.status === 'invalid') {
      result.failed.push({ rowId: decision.rowId, error: row?.error ?? 'Missing snapshot' })
      continue
    }
    if (decision.action === 'skip') {
      result.skipped.push(decision.rowId)
      continue
    }
    let made: Bot | null = null
    try {
      if (decision.action === 'create') {
        made = await deps.bots.create({
          name: row.snapshot.name,
          agent: row.snapshot.agent,
          ...(row.snapshot.launch ? { launch: row.snapshot.launch } : {}),
          ...(row.snapshot.permissionMode ? { permissionMode: row.snapshot.permissionMode } : {}),
          avatar: row.snapshot.avatar === 'image:avatar.png' ? null : (row.snapshot.avatar ?? null),
          ...(row.snapshot.avatarColor ? { avatarColor: row.snapshot.avatarColor } : {}),
          ...(row.snapshot.avatarOutfit ? { avatarOutfit: row.snapshot.avatarOutfit } : {})
        })
        // Create takes no notifications, Look around or Tidy-up: a fresh-machine import would lose them.
        made = await deps.bots.update(made.id, {
          notifications: row.snapshot.notifications,
          ...(row.snapshot.lookAround ? { lookAround: row.snapshot.lookAround } : {}),
          ...(row.snapshot.tidyUp ? { tidyUp: row.snapshot.tidyUp } : {})
        })
      } else {
        if (!row.match) {
          throw new Error('No bot to update')
        }
        const { updates, warnings } = botDirectoryUpdateFields(
          row.snapshot,
          deps.botsList(),
          row.match.botId
        )
        result.warnings.push(...warnings.map((message) => ({ rowId: row.rowId, message })))
        made = await deps.bots.update(row.match.botId, updates)
      }
      if (!made) {
        throw new Error('No bot was written')
      }
      const bot = made
      const prune = decision.prune === true
      await writeFiles(deps, bot, row, prune)
      if (row.files.some((file) => file.path === BOT_AVATAR_FILE)) {
        const bytes = await readFile(join(row.sourcePath, BOT_AVATAR_FILE)).catch(() => null)
        if (bytes) {
          await deps.bots.setAvatarImage(bot.id, bytes)
        }
      }
      const tools = toolsWithoutSecrets(row.snapshot)
      await changeBotToolServers(botHomeFolder(bot, deps.botsRoot), (current) =>
        prune
          ? tools
          : [
              ...current.filter((server) => !tools.some((tool) => tool.name === server.name)),
              ...tools
            ]
      )
      const restored = await restoreAutomations(deps, bot, row, prune)
      const missing = missingConnectors(bot, row.snapshot)
      for (const name of missing) {
        result.needsAttention.push({ rowId: row.rowId, kind: 'connector', name })
      }
      if (decision.action === 'create') {
        result.created.push({ rowId: row.rowId, botId: bot.id })
        deps.sendFirstTurn(
          bot,
          botDirectoryKickoff({
            exportedAt: deps.exportedAt,
            connectors: missing,
            targets: restored.targets
          })
        )
      } else {
        result.updated.push({ rowId: row.rowId, botId: bot.id })
      }
      for (const name of restored.needsAttention) {
        result.needsAttention.push({ rowId: row.rowId, kind: 'automation-target', name })
      }
    } catch (error) {
      if (decision.action === 'create' && made) {
        await deps.bots.delete({ botId: made.id, deleteFolder: true }).catch(() => undefined)
      }
      result.failed.push({ rowId: decision.rowId, error: messageOf(error) })
    }
  }
  return result
}
