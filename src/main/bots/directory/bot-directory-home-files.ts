// Reading the files a bot's home contributes to a snapshot, within the import's per-bot limits.
import { lstat, readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import {
  BOT_DIRECTORY_MAX_BOT_BYTES,
  BOT_DIRECTORY_MAX_FILE_BYTES,
  BOT_DIRECTORY_MAX_FILES,
  botDirectoryFileRole
} from '../../../shared/bots/bot-directory-format'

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
      if (stat.size > BOT_DIRECTORY_MAX_FILE_BYTES) {
        throw new Error(`${relativePath} is larger than ${BOT_DIRECTORY_MAX_FILE_BYTES} bytes`)
      }
      const bytes = await readFile(absolute)
      total += bytes.length
      if (total > BOT_DIRECTORY_MAX_BOT_BYTES) {
        throw new Error(`The bot's files are larger than ${BOT_DIRECTORY_MAX_BOT_BYTES} bytes`)
      }
      files.push({ path: relativePath, bytes, text: await textOf(bytes) })
      if (files.length > BOT_DIRECTORY_MAX_FILES) {
        throw new Error(`The bot has more than ${BOT_DIRECTORY_MAX_FILES} files`)
      }
    }
  }
  await walk('')
  return files
}
