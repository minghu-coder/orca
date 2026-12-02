import type { BotUpdateParams } from '../rpc-contract/bots-params'
import { stableJson } from '../stable-json'
import type { BotDirectoryAutomation, BotDirectorySnapshot } from './bot-directory-format'

export type BotDirectoryExisting = {
  id: string
  folder: string
  name: string
  files?: readonly { path: string; text: string | null }[]
  automations?: readonly BotDirectoryAutomation[]
}

export type BotDirectoryStatus = 'create' | 'update' | 'conflict' | 'invalid'
export type BotDirectoryMatchKind = 'sourceId' | 'folder' | 'name'
export type BotDirectoryMatch = { kind: BotDirectoryMatchKind; botId: string }
export type BotDirectoryFileChange = { path: string; change: 'added' | 'changed' | 'removed' }
export type BotDirectoryAutomationChange = {
  name: string
  change: 'added' | 'changed' | 'removed'
}

export type BotDirectoryRow = {
  rowId: string
  folder: string
  name: string
  status: BotDirectoryStatus
  match: BotDirectoryMatch | null
  snapshot?: BotDirectorySnapshot
  sourcePath: string
  files: readonly { path: string; text: string | null }[]
  automations: readonly BotDirectoryAutomation[]
  changes: {
    files: BotDirectoryFileChange[]
    automations: BotDirectoryAutomationChange[]
  }
  warnings: string[]
  error?: string
}

export type BotDirectoryDecision = {
  rowId: string
  action: 'create' | 'update' | 'skip'
  prune?: boolean
}

export function matchBotDirectorySnapshot(
  snapshot: Pick<BotDirectorySnapshot, 'sourceId' | 'folder' | 'name'>,
  existing: readonly Pick<BotDirectoryExisting, 'id' | 'folder' | 'name'>[]
): BotDirectoryMatch | null {
  const byId = existing.find((bot) => bot.id === snapshot.sourceId)
  if (byId) {
    return { kind: 'sourceId', botId: byId.id }
  }
  const byFolder = existing.find((bot) => bot.folder === snapshot.folder)
  if (byFolder) {
    return { kind: 'folder', botId: byFolder.id }
  }
  const name = snapshot.name.trim().toLowerCase()
  const byName = existing.find((bot) => bot.name.trim().toLowerCase() === name)
  return byName ? { kind: 'name', botId: byName.id } : null
}

function compareCodepoints(left: string, right: string): number {
  if (left === right) {
    return 0
  }
  return left < right ? -1 : 1
}

export function diffBotDirectoryFiles(
  exported: readonly { path: string; text: string | null }[],
  existing: readonly { path: string; text: string | null }[]
): BotDirectoryFileChange[] {
  const before = new Map(existing.map((file) => [file.path, file.text]))
  const after = new Set(exported.map((file) => file.path))
  const changes: BotDirectoryFileChange[] = []
  for (const file of exported) {
    if (!before.has(file.path)) {
      changes.push({ path: file.path, change: 'added' })
    } else if (before.get(file.path) !== file.text) {
      changes.push({ path: file.path, change: 'changed' })
    }
  }
  for (const path of before.keys()) {
    if (!after.has(path)) {
      changes.push({ path, change: 'removed' })
    }
  }
  // Codepoint order, unlike locale collation, is the same on every platform.
  return changes.sort((left, right) => compareCodepoints(left.path, right.path))
}

export function diffBotDirectoryAutomations(
  exported: readonly BotDirectoryAutomation[],
  existing: readonly BotDirectoryAutomation[]
): BotDirectoryAutomationChange[] {
  const before = new Map(existing.map((item) => [item.name, stableJson(item)]))
  const after = new Set(exported.map((item) => item.name))
  const changes: BotDirectoryAutomationChange[] = []
  for (const item of exported) {
    if (!before.has(item.name)) {
      changes.push({ name: item.name, change: 'added' })
    } else if (before.get(item.name) !== stableJson(item)) {
      changes.push({ name: item.name, change: 'changed' })
    }
  }
  for (const name of before.keys()) {
    if (!after.has(name)) {
      changes.push({ name, change: 'removed' })
    }
  }
  return changes.sort((left, right) => left.name.localeCompare(right.name, 'en'))
}

export function botDirectoryRemovals(
  row: Pick<BotDirectoryRow, 'changes'>,
  decision: BotDirectoryDecision
): { files: string[]; automations: string[] } {
  if (decision.action !== 'update' || decision.prune !== true) {
    return { files: [], automations: [] }
  }
  return {
    files: row.changes.files
      .filter((change) => change.change === 'removed')
      .map((change) => change.path),
    automations: row.changes.automations
      .filter((change) => change.change === 'removed')
      .map((change) => change.name)
  }
}

export function botDirectoryUpdateFields(
  snapshot: BotDirectorySnapshot,
  existing: readonly Pick<BotDirectoryExisting, 'id' | 'folder' | 'name'>[],
  botId: string
): { updates: BotUpdateParams['updates']; warnings: string[] } {
  const warnings: string[] = []
  const nameTaken = existing.some(
    (bot) =>
      bot.id !== botId && bot.name.trim().toLowerCase() === snapshot.name.trim().toLowerCase()
  )
  if (nameTaken) {
    warnings.push(`Another bot already uses the name "${snapshot.name}"; name left as is.`)
  }
  const avatarImage = snapshot.avatar === 'image:avatar.png'
  return {
    updates: {
      ...(nameTaken ? {} : { name: snapshot.name }),
      agent: snapshot.agent,
      ...(snapshot.launch !== undefined ? { launch: snapshot.launch } : {}),
      ...(snapshot.permissionMode !== undefined ? { permissionMode: snapshot.permissionMode } : {}),
      ...(!avatarImage && snapshot.avatar !== undefined ? { avatar: snapshot.avatar } : {}),
      ...(snapshot.avatarColor !== undefined ? { avatarColor: snapshot.avatarColor } : {}),
      ...(snapshot.avatarOutfit !== undefined ? { avatarOutfit: snapshot.avatarOutfit } : {}),
      notifications: snapshot.notifications,
      ...(snapshot.lookAround ? { lookAround: snapshot.lookAround } : {}),
      ...(snapshot.tidyUp ? { tidyUp: snapshot.tidyUp } : {})
    },
    warnings
  }
}
