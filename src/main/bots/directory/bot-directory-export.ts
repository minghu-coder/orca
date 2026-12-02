// A bot's directory snapshot: its home's source files, its portable record and its automations, written
// so two exports of the same state are byte-identical.
import { randomUUID } from 'node:crypto'
import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import type { ZodError } from 'zod'
import type { Bot } from '../../../shared/bot-types'
import type { Automation } from '../../../shared/automations/automation-definition'
import { isBotAvatarImage, BOT_AVATAR_FILE, isUploadAvatar } from '../../../shared/bot-avatar'
import { scanBotText } from '../../../shared/bots/bot-text-scan'
import { errnoCodeOrUnknown } from '../../../shared/errors/errno-code'
import {
  BOT_DIRECTORY_AUTOMATIONS_FILE,
  BOT_DIRECTORY_BOTS_DIR,
  BOT_DIRECTORY_KIND,
  BOT_DIRECTORY_MANIFEST_FILE,
  BOT_DIRECTORY_SCHEMA_VERSION,
  BOT_DIRECTORY_SNAPSHOT_KIND,
  BotDirectoryAutomationsFileSchema,
  BotDirectoryManifestSchema,
  BotDirectorySnapshotSchema,
  botDirectoryAutomationsFile,
  botDirectorySnapshot,
  serializeBotDirectoryJson
} from '../../../shared/bots/bot-directory-format'
import { readBotToolServers } from '../bot-tools-file'
import { collectBotDirectoryFiles } from './bot-directory-home-files'

export type BotDirectoryExportOptions = {
  dir: string
  bots: readonly Bot[]
  botsRoot: string
  automationsFor: (botId: string) => readonly Automation[]
  orcaVersion: string
  now: number
  includeGenerated?: boolean
  strict?: boolean
  force?: boolean
  prune?: boolean
  isFiltered?: boolean
}

export type BotDirectoryExportResult = {
  manifestPath: string
  exported: { botId: string; folder: string; files: number; warnings: string[] }[]
  failed: { botId: string; name: string; error: string }[]
  stale: string[]
  warnings: string[]
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function issueText(error: ZodError): string {
  const issue = error.issues[0]
  return issue ? `${issue.path.map(String).join('.') || 'value'}: ${issue.message}` : 'invalid'
}

async function readPreviousManifest(dir: string) {
  const text = await readFile(join(dir, BOT_DIRECTORY_MANIFEST_FILE), 'utf8').catch(() => null)
  if (text === null) {
    return null
  }
  try {
    const parsed = BotDirectoryManifestSchema.safeParse(JSON.parse(text))
    return parsed.success && parsed.data.kind === BOT_DIRECTORY_KIND ? parsed.data : null
  } catch {
    return null
  }
}

async function readSnapshotKind(dir: string): Promise<'snapshot' | 'other' | 'absent'> {
  const text = await readFile(join(dir, 'bot.json'), 'utf8').catch(() => null)
  if (text === null) {
    const names = await readdir(dir).catch(() => [])
    return names.length === 0 ? 'absent' : 'other'
  }
  try {
    const value: unknown = JSON.parse(text)
    return typeof value === 'object' &&
      value !== null &&
      'kind' in value &&
      value.kind === BOT_DIRECTORY_SNAPSHOT_KIND
      ? 'snapshot'
      : 'other'
  } catch {
    return 'other'
  }
}

/** Snapshot folders on disk that this export did not write; scanning finds one an earlier export dropped. */
async function staleSnapshotFolders(dir: string, kept: ReadonlySet<string>): Promise<string[]> {
  const folder = join(dir, BOT_DIRECTORY_BOTS_DIR)
  const entries = await readdir(folder, { withFileTypes: true }).catch(() => [])
  const stale: string[] = []
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith('.') || kept.has(entry.name)) {
      continue
    }
    if ((await readSnapshotKind(join(folder, entry.name))) === 'snapshot') {
      stale.push(entry.name)
    }
  }
  return stale.sort((a, b) => a.localeCompare(b, 'en'))
}

async function writeAtomically(path: string, text: string): Promise<void> {
  await mkdir(join(path, '..'), { recursive: true })
  const temporary = `${path}.tmp-${randomUUID()}`
  await writeFile(temporary, text, 'utf8')
  await rename(temporary, path)
}

async function exportOne(
  options: BotDirectoryExportOptions,
  bot: Bot
): Promise<{ botId: string; folder: string; files: number; warnings: string[] }> {
  const home = join(options.botsRoot, bot.folder)
  const tools = await readBotToolServers(home)
  const built = botDirectorySnapshot(bot, options.automationsFor(bot.id), tools)
  const snapshotResult = BotDirectorySnapshotSchema.safeParse(built.snapshot)
  if (!snapshotResult.success) {
    throw new Error(
      `The snapshot is outside the import limits (${issueText(snapshotResult.error)})`
    )
  }
  const snapshot = snapshotResult.data
  const automationsResult = BotDirectoryAutomationsFileSchema.safeParse(
    botDirectoryAutomationsFile(built.automations)
  )
  if (!automationsResult.success) {
    throw new Error(
      `The automations are outside the import limits (${issueText(automationsResult.error)})`
    )
  }
  const automationsFile = automationsResult.data
  const warnings = [...built.warnings]
  const collected = await collectBotDirectoryFiles(home, options.includeGenerated === true)
  // A stale upload beside a mascot must not override the snapshot's avatar on import.
  const files = isUploadAvatar(bot.avatar)
    ? collected
    : collected.filter((file) => file.path !== BOT_AVATAR_FILE)
  let secretFound = false
  for (const file of files) {
    if (file.text === null) {
      continue
    }
    const secret = scanBotText(file.text).find((flag) => flag.kind === 'secret')
    if (secret) {
      secretFound = true
      warnings.push(`${file.path}:${secret.line} looks like a secret`)
    }
  }
  if (secretFound && options.strict === true) {
    throw new Error('The bot has a file that looks like it holds a secret')
  }
  const avatar = files.find((file) => file.path === BOT_AVATAR_FILE)
  if (avatar && !isBotAvatarImage(avatar.bytes)) {
    throw new Error('avatar.png is not a bot avatar image')
  }

  const dest = join(options.dir, BOT_DIRECTORY_BOTS_DIR, bot.folder)
  const existingKind = await readSnapshotKind(dest)
  if (existingKind === 'other' && options.force !== true) {
    throw new Error(`${dest} holds files that are not a bot snapshot; pass force to replace it`)
  }
  const temporary = join(options.dir, BOT_DIRECTORY_BOTS_DIR, `.tmp-${bot.folder}-${randomUUID()}`)
  await mkdir(temporary, { recursive: true })
  for (const file of files) {
    const target = join(temporary, ...file.path.split('/'))
    await mkdir(join(target, '..'), { recursive: true })
    await writeFile(target, file.bytes)
  }
  await writeAtomically(join(temporary, 'bot.json'), serializeBotDirectoryJson(snapshot))
  await writeAtomically(
    join(temporary, BOT_DIRECTORY_AUTOMATIONS_FILE),
    serializeBotDirectoryJson(automationsFile)
  )
  // Swap by rename so a failure before the second rename leaves the prior snapshot in place.
  const backup = join(options.dir, BOT_DIRECTORY_BOTS_DIR, `.old-${bot.folder}-${randomUUID()}`)
  let backedUp = false
  try {
    await rename(dest, backup)
    backedUp = true
  } catch (error) {
    if (errnoCodeOrUnknown(error) !== 'ENOENT') {
      throw error
    }
  }
  try {
    await rename(temporary, dest)
  } catch (error) {
    if (backedUp) {
      await rename(backup, dest).catch(() => undefined)
    }
    throw error
  }
  if (backedUp) {
    await rm(backup, { recursive: true, force: true })
  }
  return { botId: bot.id, folder: bot.folder, files: files.length + 2, warnings }
}

export async function exportBotDirectory(
  options: BotDirectoryExportOptions
): Promise<BotDirectoryExportResult> {
  const dir = resolve(options.dir)
  await mkdir(join(dir, BOT_DIRECTORY_BOTS_DIR), { recursive: true })
  const previous = await readPreviousManifest(dir)
  const exported: BotDirectoryExportResult['exported'] = []
  const failed: BotDirectoryExportResult['failed'] = []
  const warnings: string[] = []
  for (const bot of options.bots) {
    try {
      const result = await exportOne({ ...options, dir }, bot)
      exported.push(result)
      warnings.push(...result.warnings.map((warning) => `${bot.name}: ${warning}`))
    } catch (error) {
      failed.push({ botId: bot.id, name: bot.name, error: errorText(error) })
    }
  }
  const selectedFolders = new Set(options.bots.map((bot) => bot.folder))
  const stale = await staleSnapshotFolders(dir, selectedFolders)
  if (options.prune === true) {
    if (options.isFiltered === true) {
      warnings.push('prune skipped: this export is filtered')
    } else {
      for (const folder of stale) {
        await rm(join(dir, BOT_DIRECTORY_BOTS_DIR, folder), { recursive: true, force: true })
      }
    }
  }
  const failedFolders = new Set(
    options.bots
      .filter((bot) => failed.some((entry) => entry.botId === bot.id))
      .map((bot) => bot.folder)
  )
  const exportedFolders = new Set(exported.map((entry) => entry.folder))
  // A filtered export must leave unselected bots in the index; a failed one keeps its previous entry.
  const carried = [
    ...new Map((previous?.bots ?? []).map((entry) => [entry.folder, entry])).values()
  ]
    .filter((entry) => !exportedFolders.has(entry.folder))
    .filter((entry) => options.isFiltered === true || failedFolders.has(entry.folder))
  const entries = [
    ...exported.map((entry) => ({
      folder: entry.folder,
      name: options.bots.find((bot) => bot.id === entry.botId)?.name ?? entry.folder,
      sourceId: entry.botId,
      path: `${BOT_DIRECTORY_BOTS_DIR}/${entry.folder}`
    })),
    ...carried
  ].sort((a, b) => a.folder.localeCompare(b.folder, 'en'))
  const manifest = {
    kind: BOT_DIRECTORY_KIND,
    schemaVersion: BOT_DIRECTORY_SCHEMA_VERSION,
    orcaVersion: options.orcaVersion,
    exportedAt: new Date(options.now).toISOString(),
    bots: entries
  }
  await writeAtomically(join(dir, BOT_DIRECTORY_MANIFEST_FILE), serializeBotDirectoryJson(manifest))
  return { manifestPath: join(dir, BOT_DIRECTORY_MANIFEST_FILE), exported, failed, stale, warnings }
}
