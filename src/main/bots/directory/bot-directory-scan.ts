// Reading an export directory: validate every path, then plan each bot as create, update, conflict or invalid.
import { realpath } from 'node:fs/promises'
import { isAbsolute, join, relative, resolve } from 'node:path'
import type { Bot } from '../../../shared/bot-types'
import { isBotAvatarImage } from '../../../shared/bot-avatar'
import { scanBotText } from '../../../shared/bots/bot-text-scan'
import {
  BOT_DIRECTORY_AUTOMATIONS_FILE,
  BOT_DIRECTORY_KIND,
  BOT_DIRECTORY_MANIFEST_FILE,
  BOT_DIRECTORY_SCHEMA_VERSION,
  BotDirectoryAutomationsFileSchema,
  BotDirectoryManifestSchema,
  BotDirectorySnapshotSchema,
  type BotDirectoryAutomation,
  type BotDirectorySnapshot
} from '../../../shared/bots/bot-directory-format'
import {
  diffBotDirectoryAutomations,
  diffBotDirectoryFiles,
  matchBotDirectorySnapshot,
  type BotDirectoryRow
} from '../../../shared/bots/bot-directory-plan'
import {
  InvalidSnapshot,
  ScanLimitExceeded,
  readOptionalSnapshotMetadataText,
  readSnapshotMetadataText,
  walkSnapshotFiles,
  type ScanBudget
} from './bot-directory-snapshot-files'

export type BotDirectoryScanOptions = {
  dir: string
  bots: readonly Bot[]
  botsRoot: string
  automationsFor: (botId: string) => readonly BotDirectoryAutomation[]
}

export type BotDirectoryScanResult = {
  manifestPath: string
  exportedAt?: string
  rows: BotDirectoryRow[]
  warnings: string[]
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function inside(root: string, target: string): boolean {
  const path = relative(root, target)
  return path === '' || (!path.startsWith('..') && !isAbsolute(path))
}

function refuseSkillsWithoutManifest(files: readonly { path: string }[]): void {
  const paths = new Set(files.map((file) => file.path))
  for (const path of paths) {
    const [root, name] = path.split('/')
    if (root !== 'skills' || name === undefined) {
      continue
    }
    if (!paths.has(`skills/${name}/SKILL.md`)) {
      throw new InvalidSnapshot(`The skill "${name}" has no SKILL.md`)
    }
  }
}

async function readExistingFiles(
  botsRoot: string,
  folder: string
): Promise<{ path: string; text: string | null }[]> {
  const home = join(botsRoot, folder)
  const files = await walkSnapshotFiles(home).catch(() => [])
  return files.map((file) => ({ path: file.path, text: file.text }))
}

function rowOf(input: {
  snapshot: BotDirectorySnapshot
  sourcePath: string
  files: { path: string; text: string | null }[]
  automations: BotDirectoryAutomation[]
  existing: readonly Bot[]
  existingFiles: (botId: string) => readonly { path: string; text: string | null }[]
  existingAutomations: (botId: string) => readonly BotDirectoryAutomation[]
  warnings: string[]
}): BotDirectoryRow {
  const match = matchBotDirectorySnapshot(input.snapshot, input.existing)
  const status = match === null ? 'create' : match.kind === 'name' ? 'conflict' : 'update'
  const matched = match ? input.existing.find((bot) => bot.id === match.botId) : undefined
  return {
    rowId: input.snapshot.folder,
    folder: input.snapshot.folder,
    name: input.snapshot.name,
    status,
    match,
    snapshot: input.snapshot,
    sourcePath: input.sourcePath,
    files: input.files,
    automations: input.automations,
    changes: {
      files: diffBotDirectoryFiles(input.files, matched ? input.existingFiles(matched.id) : []),
      automations: diffBotDirectoryAutomations(
        input.automations,
        matched ? input.existingAutomations(matched.id) : []
      )
    },
    warnings: input.warnings
  }
}

function invalidRow(
  entry: { folder: string; name: string },
  sourcePath: string,
  error: string
): BotDirectoryRow {
  return {
    rowId: entry.folder,
    folder: entry.folder,
    name: entry.name,
    status: 'invalid',
    match: null,
    sourcePath,
    files: [],
    automations: [],
    changes: { files: [], automations: [] },
    warnings: [],
    error
  }
}

export async function scanBotDirectory(
  options: BotDirectoryScanOptions
): Promise<BotDirectoryScanResult> {
  const dir = await realpath(resolve(options.dir)).catch(() => resolve(options.dir))
  const manifestText = await readSnapshotMetadataText(join(dir, BOT_DIRECTORY_MANIFEST_FILE))
  const manifest = BotDirectoryManifestSchema.parse(JSON.parse(manifestText))
  if (manifest.kind !== BOT_DIRECTORY_KIND) {
    throw new Error('Not a bot directory export')
  }
  if (manifest.schemaVersion > BOT_DIRECTORY_SCHEMA_VERSION) {
    throw new Error('This bot directory was made by a newer Orca. Update Orca to import it.')
  }
  const rows: BotDirectoryRow[] = []
  const warnings: string[] = []
  const budget: ScanBudget = { bytes: 0, files: 0 }
  const existingFiles = new Map<string, { path: string; text: string | null }[]>()
  for (const bot of options.bots) {
    existingFiles.set(bot.id, await readExistingFiles(options.botsRoot, bot.folder))
  }
  for (const entry of manifest.bots) {
    const lexicalHome = resolve(join(dir, ...entry.path.split('/')))
    if (!inside(dir, lexicalHome)) {
      rows.push(invalidRow(entry, lexicalHome, 'The manifest path leaves the export folder'))
      continue
    }
    let home = lexicalHome
    try {
      home = await realpath(lexicalHome)
      // A linked bot folder or bots/ directory must not resolve outside the export.
      if (!inside(dir, home)) {
        throw new InvalidSnapshot('The bot home links outside the export folder')
      }
      const snapshotRaw = JSON.parse(await readSnapshotMetadataText(join(home, 'bot.json')))
      const snapshot = BotDirectorySnapshotSchema.parse(snapshotRaw)
      if (snapshot.schemaVersion > BOT_DIRECTORY_SCHEMA_VERSION) {
        throw new InvalidSnapshot('This bot snapshot was made by a newer Orca')
      }
      if (snapshot.folder !== entry.folder) {
        throw new InvalidSnapshot('Folder does not match the manifest')
      }
      const files = await walkSnapshotFiles(home, budget)
      refuseSkillsWithoutManifest(files)
      const avatar = files.find((file) => file.path === 'avatar.png')
      if (avatar && !isBotAvatarImage(avatar.bytes)) {
        throw new InvalidSnapshot('avatar.png is not an avatar')
      }
      // Older and hand-made exports may omit automations.json.
      const automationsRaw = await readOptionalSnapshotMetadataText(
        join(home, BOT_DIRECTORY_AUTOMATIONS_FILE)
      )
      const automations =
        automationsRaw === null
          ? []
          : BotDirectoryAutomationsFileSchema.parse(JSON.parse(automationsRaw)).items
      const rowWarnings: string[] = []
      for (const file of files) {
        if (file.text === null) {
          continue
        }
        const secret = scanBotText(file.text).find((flag) => flag.kind === 'secret')
        if (secret) {
          rowWarnings.push(`${file.path}:${secret.line} looks like a secret`)
        }
      }
      rows.push(
        rowOf({
          snapshot,
          sourcePath: home,
          files: files.map((file) => ({ path: file.path, text: file.text })),
          automations,
          existing: options.bots,
          existingFiles: (botId) => existingFiles.get(botId) ?? [],
          existingAutomations: (botId) => options.automationsFor(botId),
          warnings: rowWarnings
        })
      )
    } catch (error) {
      if (error instanceof ScanLimitExceeded) {
        throw error
      }
      rows.push(invalidRow(entry, home, errorText(error)))
    }
  }
  return {
    manifestPath: join(dir, BOT_DIRECTORY_MANIFEST_FILE),
    exportedAt: manifest.exportedAt,
    rows,
    warnings
  }
}
