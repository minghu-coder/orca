// A bot's directory snapshot: its home's source files, its portable record and its automations, written
// so two exports of the same state are byte-identical.
import { randomUUID } from 'node:crypto'
import { lstat, mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import type { Bot } from '../../../shared/bot-types'
import type { Automation } from '../../../shared/automations/automation-definition'
import { isBotAvatarImage } from '../../../shared/bot-avatar'
import { scanBotText } from '../../../shared/bots/bot-text-scan'
import { errnoCodeOrUnknown } from '../../../shared/errors/errno-code'
import {
  BOT_DIRECTORY_AUTOMATIONS_FILE,
  BOT_DIRECTORY_BOTS_DIR,
  BOT_DIRECTORY_KIND,
  BOT_DIRECTORY_MANIFEST_FILE,
  BOT_DIRECTORY_MAX_BOT_BYTES,
  BOT_DIRECTORY_MAX_FILE_BYTES,
  BOT_DIRECTORY_MAX_FILES,
  BOT_DIRECTORY_SCHEMA_VERSION,
  BOT_DIRECTORY_SNAPSHOT_KIND,
  BotDirectoryManifestSchema,
  botDirectoryAutomationsFile,
  botDirectoryFileRole,
  botDirectorySnapshot,
  serializeBotDirectoryJson
} from '../../../shared/bots/bot-directory-format'
import { readBotToolServers } from '../bot-tools-file'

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

const MAX_FILE_BYTES = BOT_DIRECTORY_MAX_FILE_BYTES
const MAX_BOT_BYTES = BOT_DIRECTORY_MAX_BOT_BYTES
const MAX_FILES = BOT_DIRECTORY_MAX_FILES

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

async function textOf(bytes: Buffer): Promise<string | null> {
  const text = bytes.toString('utf8')
  return Buffer.from(text, 'utf8').equals(bytes) ? text : null
}

export async function collectBotDirectoryFiles(
  home: string,
  includeGenerated: boolean
): Promise<{ path: string; bytes: Buffer; text: string | null }[]> {
  const files: { path: string; bytes: Buffer; text: string | null }[] = []
  let total = 0
  const walk = async (relativeDir: string): Promise<void> => {
    const entries = await readdir(join(home, relativeDir || '.'), { withFileTypes: true })
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name, 'en'))) {
      const relativePath = relativeDir ? `${relativeDir}/${entry.name}` : entry.name
      const absolute = join(home, relativePath)
      const stat = await lstat(absolute)
      if (stat.isSymbolicLink()) {
        continue
      }
      if (stat.isDirectory()) {
        const isSnapshotDir =
          relativePath === 'memory' ||
          relativePath.startsWith('memory/') ||
          relativePath === 'skills' ||
          relativePath.startsWith('skills/') ||
          relativePath === 'import' ||
          relativePath.startsWith('import/')
        if (isSnapshotDir) {
          await walk(relativePath)
        }
        continue
      }
      const role = botDirectoryFileRole(relativePath)
      if (!role || (role === 'generated' && !includeGenerated)) {
        continue
      }
      if (stat.size > MAX_FILE_BYTES) {
        throw new Error(`${relativePath} is larger than ${MAX_FILE_BYTES} bytes`)
      }
      const bytes = await readFile(absolute)
      total += bytes.length
      if (total > MAX_BOT_BYTES) {
        throw new Error(`The bot's files are larger than ${MAX_BOT_BYTES} bytes`)
      }
      files.push({ path: relativePath, bytes, text: await textOf(bytes) })
      if (files.length > MAX_FILES) {
        throw new Error(`The bot has more than ${MAX_FILES} files`)
      }
    }
  }
  await walk('')
  return files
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
  const warnings = [...built.warnings]
  const files = await collectBotDirectoryFiles(home, options.includeGenerated === true)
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
  const avatar = files.find((file) => file.path === 'avatar.png')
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
  await writeAtomically(join(temporary, 'bot.json'), serializeBotDirectoryJson(built.snapshot))
  await writeAtomically(
    join(temporary, BOT_DIRECTORY_AUTOMATIONS_FILE),
    serializeBotDirectoryJson(botDirectoryAutomationsFile(built.automations))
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
  const stale = (previous?.bots ?? [])
    .map((entry) => entry.folder)
    .filter((folder) => !options.bots.some((bot) => bot.folder === folder))
  if (options.prune === true) {
    if (options.isFiltered === true) {
      warnings.push('prune skipped: this export is filtered')
    } else {
      for (const folder of stale) {
        const dest = join(dir, BOT_DIRECTORY_BOTS_DIR, folder)
        if ((await readSnapshotKind(dest)) === 'snapshot') {
          await rm(dest, { recursive: true, force: true })
        }
      }
    }
  }
  const failedFolders = new Set(
    options.bots
      .filter((bot) => failed.some((entry) => entry.botId === bot.id))
      .map((bot) => bot.folder)
  )
  const carried = (previous?.bots ?? []).filter((entry) => failedFolders.has(entry.folder))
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
