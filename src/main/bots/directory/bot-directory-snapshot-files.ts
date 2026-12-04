// Reading one snapshot's files within the per-bot and whole-export import limits.
import { lstat, readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { errnoCodeOrUnknown } from '../../../shared/errors/errno-code'
import {
  BOT_DIRECTORY_AUTOMATIONS_FILE,
  BOT_DIRECTORY_MAX_BOT_BYTES,
  BOT_DIRECTORY_MAX_FILE_BYTES,
  BOT_DIRECTORY_MAX_FILES,
  BOT_DIRECTORY_MAX_SCAN_BYTES,
  BOT_DIRECTORY_MAX_SCAN_FILES,
  botDirectoryFileRole
} from '../../../shared/bots/bot-directory-format'

export class InvalidSnapshot extends Error {}
export class ScanLimitExceeded extends Error {}

export type ScanBudget = { bytes: number; files: number }

export async function readSnapshotTextFile(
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

export async function readSnapshotMetadataText(path: string): Promise<string> {
  const file = await readSnapshotTextFile(path)
  return file.bytes.toString('utf8')
}

export async function readOptionalSnapshotMetadataText(path: string): Promise<string | null> {
  try {
    return await readSnapshotMetadataText(path)
  } catch (error) {
    if (errnoCodeOrUnknown(error) === 'ENOENT') {
      return null
    }
    throw error
  }
}

export async function walkSnapshotFiles(
  home: string,
  budget?: ScanBudget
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
      const file = await readSnapshotTextFile(absolute)
      total += file.bytes.length
      if (total > BOT_DIRECTORY_MAX_BOT_BYTES) {
        throw new InvalidSnapshot('The bot is too large')
      }
      files.push({ path, bytes: file.bytes, text: file.text })
      if (files.length > BOT_DIRECTORY_MAX_FILES) {
        throw new InvalidSnapshot('The bot has too many files')
      }
      if (budget) {
        budget.bytes += file.bytes.length
        budget.files += 1
        if (budget.bytes > BOT_DIRECTORY_MAX_SCAN_BYTES) {
          throw new ScanLimitExceeded('This export is larger than the import limit')
        }
        if (budget.files > BOT_DIRECTORY_MAX_SCAN_FILES) {
          throw new ScanLimitExceeded('This export has more files than the import limit')
        }
      }
    }
  }
  await walk('')
  return files
}
