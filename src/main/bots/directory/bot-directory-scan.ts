// Reading an export directory: validate every path, then plan each bot as create, update, conflict or invalid.
import { lstat, readdir, readFile, realpath } from 'node:fs/promises'
import { isAbsolute, join, relative, resolve } from 'node:path'
import type { Bot } from '../../../shared/bot-types'
import { isBotAvatarImage } from '../../../shared/bot-avatar'
import { scanBotText } from '../../../shared/bots/bot-text-scan'
import { errnoCodeOrUnknown } from '../../../shared/errors/errno-code'
import {
  BOT_DIRECTORY_AUTOMATIONS_FILE,
  BOT_DIRECTORY_KIND,
  BOT_DIRECTORY_MANIFEST_FILE,
  BOT_DIRECTORY_MAX_BOT_BYTES,
  BOT_DIRECTORY_MAX_FILE_BYTES,
  BOT_DIRECTORY_MAX_FILES,
  BOT_DIRECTORY_SCHEMA_VERSION,
  BotDirectoryAutomationsFileSchema,
  BotDirectoryManifestSchema,
  BotDirectorySnapshotSchema,
  botDirectoryFileRole,
  type BotDirectoryAutomation,
  type BotDirectorySnapshot
} from '../../../shared/bots/bot-directory-format'
import {
  diffBotDirectoryAutomations,
  diffBotDirectoryFiles,
  matchBotDirectorySnapshot,
  type BotDirectoryRow
} from '../../../shared/bots/bot-directory-plan'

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

class InvalidSnapshot extends Error {}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function inside(root: string, target: string): boolean {
  const path = relative(root, target)
  return path === '' || (!path.startsWith('..') && !isAbsolute(path))
}

async function readTextFile(
  path: string
): Promise<{ path: string; text: string | null; bytes: Buffer }> {
  const stat = await lstat(path)
  if (stat.isSymbolicLink()) {
    throw new InvalidSnapshot(`${path} is a symbolic link`)
  }
  if (!stat.isFile()) {
    throw new InvalidSnapshot(`${path} is not a file`)
  }
  if (stat.size > BOT_DIRECTORY_MAX_FILE_BYTES) {
    throw new InvalidSnapshot(`${path} is too large`)
  }
  const bytes = await readFile(path)
  const text = bytes.toString('utf8')
  return {
    path,
    bytes,
    text: Buffer.from(text, 'utf8').equals(bytes) ? text : null
  }
}

async function readMetadataText(path: string): Promise<string> {
  const file = await readTextFile(path)
  return file.bytes.toString('utf8')
}

async function readOptionalMetadataText(path: string): Promise<string | null> {
  try {
    return await readMetadataText(path)
  } catch (error) {
    if (errnoCodeOrUnknown(error) === 'ENOENT') {
      return null
    }
    throw error
  }
}

async function walkFiles(
  home: string
): Promise<{ path: string; bytes: Buffer; text: string | null }[]> {
  const files: { path: string; bytes: Buffer; text: string | null }[] = []
  let total = 0
  const walk = async (dir: string): Promise<void> => {
    const entries = await readdir(join(home, dir || '.'), { withFileTypes: true })
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name, 'en'))) {
      const path = dir ? `${dir}/${entry.name}` : entry.name
      if (path === 'bot.json' || path === BOT_DIRECTORY_AUTOMATIONS_FILE) {
        continue
      }
      const absolute = join(home, path)
      const stat = await lstat(absolute)
      if (stat.isSymbolicLink()) {
        throw new InvalidSnapshot(`${path} is a symbolic link`)
      }
      if (stat.isDirectory()) {
        const isSnapshotDir =
          path === 'memory' ||
          path.startsWith('memory/') ||
          path === 'skills' ||
          path.startsWith('skills/')
        if (isSnapshotDir) {
          await walk(path)
        }
        continue
      }
      const role = botDirectoryFileRole(path)
      if (!role || role === 'generated') {
        continue
      }
      const file = await readTextFile(absolute)
      total += file.bytes.length
      if (total > BOT_DIRECTORY_MAX_BOT_BYTES) {
        throw new InvalidSnapshot('The bot is too large')
      }
      files.push({ path, bytes: file.bytes, text: file.text })
      if (files.length > BOT_DIRECTORY_MAX_FILES) {
        throw new InvalidSnapshot('The bot has too many files')
      }
    }
  }
  await walk('')
  return files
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
  const files = await walkFiles(home).catch(() => [])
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
  const manifestText = await readMetadataText(join(dir, BOT_DIRECTORY_MANIFEST_FILE))
  const manifest = BotDirectoryManifestSchema.parse(JSON.parse(manifestText))
  if (manifest.kind !== BOT_DIRECTORY_KIND) {
    throw new Error('Not a bot directory export')
  }
  if (manifest.schemaVersion > BOT_DIRECTORY_SCHEMA_VERSION) {
    throw new Error('This bot directory was made by a newer Orca. Update Orca to import it.')
  }
  const rows: BotDirectoryRow[] = []
  const warnings: string[] = []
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
      const snapshotRaw = JSON.parse(await readMetadataText(join(home, 'bot.json')))
      const snapshot = BotDirectorySnapshotSchema.parse(snapshotRaw)
      if (snapshot.schemaVersion > BOT_DIRECTORY_SCHEMA_VERSION) {
        throw new InvalidSnapshot('This bot snapshot was made by a newer Orca')
      }
      if (snapshot.folder !== entry.folder) {
        throw new InvalidSnapshot('Folder does not match the manifest')
      }
      const files = await walkFiles(home)
      refuseSkillsWithoutManifest(files)
      const avatar = files.find((file) => file.path === 'avatar.png')
      if (avatar && !isBotAvatarImage(avatar.bytes)) {
        throw new InvalidSnapshot('avatar.png is not an avatar')
      }
      // Older and hand-made exports may omit automations.json.
      const automationsRaw = await readOptionalMetadataText(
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
