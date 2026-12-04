import * as z from 'zod'
import { AGENT_CHAT_PERMISSION_MODES } from '../agent-launch/permissions/agent-chat-permission-mode'
import { BOT_AVATAR_FILE, isUploadAvatar } from '../bot-avatar'
import type { Automation } from '../automations/automation-definition'
import type { AutomationBotTarget } from '../automation-bot-target'
import {
  BOT_AGENTS,
  BOT_MAX_SKILL_PROJECTS,
  BotNameSchema,
  BotNotificationsSchema,
  type Bot
} from '../bot-types'
import type { BotToolServer } from '../bot-tools'
import { BotAvatarColorSchema } from './bot-avatar-color'
import { BotStoredOutfitSchema } from './bot-avatar-outfit'
import { BotLaunchSchema } from './bot-launch'
import { BotLookAroundSchema } from './bot-look-around'
import { BotTidyUpSchema } from './bot-tidy-up'
import { AutomationEventTriggers } from '../rpc-contract/automation-bot-params'
import { hasAutomationSchedule } from '../automation-event-triggers'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import { validateSkillPackageName } from '../skills/packages/skill-package-manifest'
import { stableJson } from '../stable-json'

export const BOT_DIRECTORY_MANIFEST_FILE = 'orca-bots-export.json'
export const BOT_DIRECTORY_BOTS_DIR = 'bots'
export const BOT_DIRECTORY_KIND = 'orca-bots-export'
export const BOT_DIRECTORY_SNAPSHOT_KIND = 'orca-bot-snapshot'
export const BOT_DIRECTORY_AUTOMATIONS_KIND = 'orca-bot-automations'
export const BOT_DIRECTORY_SCHEMA_VERSION = 1
export const BOT_DIRECTORY_AUTOMATIONS_FILE = 'automations.json'
export const BOT_DIRECTORY_MAX_FILE_BYTES = 2 * 1024 * 1024
export const BOT_DIRECTORY_MAX_BOT_BYTES = 32 * 1024 * 1024
export const BOT_DIRECTORY_MAX_FILES = 5_000
export const BOT_DIRECTORY_MAX_SCAN_BYTES = 256 * 1024 * 1024
export const BOT_DIRECTORY_MAX_SCAN_FILES = 20_000

export const BotDirectoryFolder = lazyZodSchema(() =>
  z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
)

export type BotDirectoryFileRole =
  | 'soul'
  | 'memory-file'
  | 'memory-topic'
  | 'skill'
  | 'avatar'
  | 'generated'

const GENERATED_FILES = new Set(['AGENTS.md', 'CLAUDE.md'])

export function botDirectoryFileRole(path: string): BotDirectoryFileRole | null {
  const parts = path.split('/')
  if (parts.some((part) => part === '' || part === '.' || part === '..')) {
    return null
  }
  if (path === 'SOUL.md') {
    return 'soul'
  }
  if (path === 'MEMORY.md') {
    return 'memory-file'
  }
  if (path === BOT_AVATAR_FILE) {
    return 'avatar'
  }
  if (GENERATED_FILES.has(path) || parts[0] === 'import') {
    return 'generated'
  }
  if (parts[0] === 'memory' && parts.length >= 2 && parts.at(-1)?.endsWith('.md')) {
    return 'memory-topic'
  }
  if (parts.length >= 3 && parts[0] === 'skills') {
    try {
      validateSkillPackageName(parts[1] ?? '')
      return 'skill'
    } catch {
      return null
    }
  }
  return null
}

export const BotDirectoryConnectorSchema = lazyZodSchema(() =>
  z.object({
    kind: z.enum(['github', 'slack', 'linear', 'google', 'composio']),
    labels: z.array(z.string().min(1).max(200)).max(16)
  })
)

export const BotDirectoryToolSchema = lazyZodSchema(() =>
  z.union([
    z.object({
      name: z.string().min(1).max(64),
      url: z.string().min(1).max(2048),
      transport: z.literal('http').optional(),
      headerNames: z.array(z.string().min(1).max(128)).max(64)
    }),
    z.object({
      name: z.string().min(1).max(64),
      command: z.string().min(1).max(1024),
      args: z.array(z.string().max(4096)).max(64),
      envNames: z.array(z.string().min(1).max(128)).max(64)
    })
  ])
)

export const BotDirectoryResultsTo = lazyZodSchema(() =>
  z.union([
    z.literal('chat'),
    z.literal('none'),
    z.literal('thread'),
    z.object({ kind: z.literal('slack-channel'), label: z.string().min(1).max(200).optional() }),
    z.object({ kind: z.literal('linear-issue'), label: z.string().min(1).max(200).optional() })
  ])
)

type BotDirectoryResultsToValue = z.infer<typeof BotDirectoryResultsTo>

export const BotDirectoryAutomationSchema = lazyZodSchema(() =>
  z.object({
    name: z.string().min(1).max(200),
    prompt: z.string().min(1).max(20_000),
    on: AutomationEventTriggers.optional(),
    rrule: z.string().min(1).max(512),
    timezone: z.string().min(1).max(64),
    timezoneExplicit: z.boolean().optional(),
    // The stored dtstart is EVENT_ONLY_SCHEDULE.dtstart; the identical daily-midnight rrule is not.
    eventOnly: z.boolean().optional(),
    enabled: z.boolean(),
    runsIn: z.enum(['new', 'chat']),
    resultsTo: BotDirectoryResultsTo
  })
)

export const BotDirectorySnapshotSchema = lazyZodSchema(() =>
  z.object({
    kind: z.literal(BOT_DIRECTORY_SNAPSHOT_KIND),
    schemaVersion: z.number().int().positive(),
    sourceId: z.string().min(1).max(128),
    folder: BotDirectoryFolder,
    name: BotNameSchema,
    agent: z.enum(BOT_AGENTS),
    launch: BotLaunchSchema.nullable().optional(),
    permissionMode: z.enum(AGENT_CHAT_PERMISSION_MODES).nullable().optional(),
    avatar: z.string().max(200).nullable().optional(),
    avatarColor: BotAvatarColorSchema.nullable().optional(),
    avatarOutfit: BotStoredOutfitSchema.nullable().optional(),
    notifications: BotNotificationsSchema,
    lookAround: BotLookAroundSchema.omit({ since: true }).optional(),
    tidyUp: BotTidyUpSchema.omit({ since: true }).optional(),
    templateId: z.string().min(1).max(64).optional(),
    connectors: z.array(BotDirectoryConnectorSchema).max(8),
    tools: z.array(BotDirectoryToolSchema).max(32),
    skillProjects: z.array(z.string().min(1)).max(BOT_MAX_SKILL_PROJECTS).optional()
  })
)

export type BotDirectorySnapshot = z.infer<typeof BotDirectorySnapshotSchema>
export type BotDirectoryAutomation = z.infer<typeof BotDirectoryAutomationSchema>
export type BotDirectoryTool = z.infer<typeof BotDirectoryToolSchema>

export const BotDirectoryManifestSchema = lazyZodSchema(() =>
  z.object({
    kind: z.literal(BOT_DIRECTORY_KIND),
    schemaVersion: z.number().int().positive(),
    orcaVersion: z.string().min(1).max(64),
    exportedAt: z.string().optional(),
    bots: z
      .array(
        z.object({
          folder: BotDirectoryFolder,
          name: BotNameSchema,
          sourceId: z.string().min(1).max(128),
          path: z.string().min(1).max(1024)
        })
      )
      .max(1_000)
  })
)

export const BotDirectoryAutomationsFileSchema = lazyZodSchema(() =>
  z.object({
    kind: z.literal(BOT_DIRECTORY_AUTOMATIONS_KIND),
    schemaVersion: z.number().int().positive(),
    items: z.array(BotDirectoryAutomationSchema).max(32)
  })
)

export function serializeBotDirectoryJson(value: unknown): string {
  return `${stableJson(value)}\n`
}

function withoutSince<T extends { since?: number }>(value: T): Omit<T, 'since'> {
  const { since: _since, ...rest } = value
  return rest
}

function resultsToSnapshot(target: AutomationBotTarget['resultsTo']): BotDirectoryResultsToValue {
  if (target === 'chat' || target === 'none' || target === 'thread') {
    return target
  }
  if ('channel' in target) {
    return { kind: 'slack-channel', ...(target.label ? { label: target.label } : {}) }
  }
  return { kind: 'linear-issue', ...(target.label ? { label: target.label } : {}) }
}

function toolSnapshot(server: BotToolServer): BotDirectoryTool {
  if ('url' in server) {
    return {
      name: server.name,
      url: server.url,
      transport: 'http',
      headerNames: Object.keys(server.headers ?? {}).sort()
    }
  }
  return {
    name: server.name,
    command: server.command,
    args: server.args,
    envNames: Object.keys(server.env ?? {}).sort()
  }
}

function connectorsOf(bot: Bot): BotDirectorySnapshot['connectors'] {
  const connectors: BotDirectorySnapshot['connectors'] = []
  if (bot.github) {
    connectors.push({ kind: 'github', labels: [] })
  }
  const slack = bot.slackApps ?? (bot.slack ? [bot.slack] : [])
  if (slack.length > 0) {
    connectors.push({ kind: 'slack', labels: slack.map((entry) => entry.teamId).slice(0, 16) })
  }
  const linear = bot.linearWorkspaces ?? (bot.linear ? [bot.linear] : [])
  if (linear.length > 0) {
    connectors.push({
      kind: 'linear',
      labels: linear
        .map((entry) => entry.workspaceName)
        .filter(Boolean)
        .slice(0, 16)
    })
  }
  if (bot.google) {
    connectors.push({ kind: 'google', labels: [] })
  }
  return connectors
}

export function botDirectorySnapshot(
  bot: Bot,
  automations: readonly Automation[],
  tools: readonly BotToolServer[]
): {
  snapshot: BotDirectorySnapshot
  automations: BotDirectoryAutomation[]
  warnings: string[]
} {
  const warnings: string[] = []
  const items: BotDirectoryAutomation[] = []
  for (const automation of automations) {
    const target = automation.bot
    if (!target) {
      continue
    }
    const on = (automation.on ?? []).filter((trigger) => trigger.source !== 'webhook')
    if (on.length !== (automation.on?.length ?? 0)) {
      warnings.push(`${automation.name}: webhook trigger is not exported`)
    }
    items.push({
      name: automation.name,
      prompt: automation.prompt,
      ...(on.length > 0 ? { on } : {}),
      rrule: automation.rrule,
      timezone: automation.timezone,
      ...(automation.timezoneExplicit ? { timezoneExplicit: true } : {}),
      ...(hasAutomationSchedule(automation) ? {} : { eventOnly: true }),
      enabled: automation.enabled,
      runsIn: target.runsIn,
      resultsTo: resultsToSnapshot(target.resultsTo)
    })
  }
  return {
    snapshot: {
      kind: BOT_DIRECTORY_SNAPSHOT_KIND,
      schemaVersion: BOT_DIRECTORY_SCHEMA_VERSION,
      sourceId: bot.id,
      folder: bot.folder,
      name: bot.name,
      agent: bot.agent,
      ...(bot.launch ? { launch: bot.launch } : {}),
      ...(bot.permissionMode ? { permissionMode: bot.permissionMode } : {}),
      // An upload ships as avatar.png; the applier reads the sentinel, not the local upload version.
      ...(bot.avatar !== undefined
        ? { avatar: isUploadAvatar(bot.avatar) ? 'image:avatar.png' : bot.avatar }
        : {}),
      ...(bot.avatarColor !== undefined ? { avatarColor: bot.avatarColor } : {}),
      ...(bot.avatarOutfit !== undefined ? { avatarOutfit: bot.avatarOutfit } : {}),
      notifications: bot.notifications,
      ...(bot.lookAround ? { lookAround: withoutSince(bot.lookAround) } : {}),
      ...(bot.tidyUp ? { tidyUp: withoutSince(bot.tidyUp) } : {}),
      ...(bot.templateId ? { templateId: bot.templateId } : {}),
      connectors: connectorsOf(bot),
      tools: tools.map(toolSnapshot).sort((a, b) => a.name.localeCompare(b.name, 'en')),
      ...(bot.skillProjects ? { skillProjects: [...bot.skillProjects] } : {})
    },
    automations: items.sort((a, b) => a.name.localeCompare(b.name, 'en')),
    warnings
  }
}

export function botDirectoryAutomationsFile(automations: readonly BotDirectoryAutomation[]): {
  kind: typeof BOT_DIRECTORY_AUTOMATIONS_KIND
  schemaVersion: number
  items: BotDirectoryAutomation[]
} {
  return {
    kind: BOT_DIRECTORY_AUTOMATIONS_KIND,
    schemaVersion: BOT_DIRECTORY_SCHEMA_VERSION,
    items: [...automations]
  }
}
