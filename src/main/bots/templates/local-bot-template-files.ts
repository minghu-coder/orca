import { lstat, readFile, readdir } from 'node:fs/promises'
import { extname, join } from 'node:path'
import {
  LOCAL_BOT_TEMPLATE_MAX_FILES,
  LOCAL_BOT_TEMPLATE_MAX_SKILL_FILE_BYTES,
  LOCAL_BOT_TEMPLATE_MAX_TOTAL_BYTES
} from '../../../shared/bots/local-bot-template'

const SCRIPT_OR_EXECUTABLE_EXTENSIONS = new Set([
  '.sh',
  '.bash',
  '.zsh',
  '.fish',
  '.ps1',
  '.psm1',
  '.bat',
  '.cmd',
  '.com',
  '.exe',
  '.dll',
  '.so',
  '.dylib',
  '.msi',
  '.scr',
  '.vbs',
  '.vbe',
  '.wsf',
  '.wsh',
  '.jar',
  '.app',
  '.py',
  '.rb',
  '.pl',
  '.php',
  '.lua',
  '.js',
  '.mjs',
  '.cjs',
  '.ts'
])

export type LocalTemplateFile = { path: string; text: string; bytes: number }

export async function readLocalTemplateTextFile(path: string, maxBytes: number): Promise<string> {
  const info = await lstat(path)
  if (info.isSymbolicLink()) {
    throw new Error(`${path} is a symbolic link`)
  }
  if (!info.isFile()) {
    throw new Error(`${path} is not a file`)
  }
  if (info.size > maxBytes) {
    throw new Error(`${path} is too large`)
  }
  const bytes = await readFile(path)
  const text = bytes.toString('utf8')
  if (!Buffer.from(text, 'utf8').equals(bytes)) {
    throw new Error(`${path} is not UTF-8 text`)
  }
  return text
}

export async function walkLocalTemplateSkillFiles(skillDir: string): Promise<LocalTemplateFile[]> {
  const files: LocalTemplateFile[] = []
  let total = 0
  const walk = async (dir: string, relative: string): Promise<void> => {
    const entries = (await readdir(dir, { withFileTypes: true })).sort((a, b) =>
      a.name.localeCompare(b.name, 'en')
    )
    for (const entry of entries) {
      const path = relative ? `${relative}/${entry.name}` : entry.name
      const absolute = join(dir, entry.name)
      const info = await lstat(absolute)
      if (info.isSymbolicLink()) {
        throw new Error(`${path} is a symbolic link`)
      }
      if (info.isDirectory()) {
        await walk(absolute, path)
        continue
      }
      if (!info.isFile()) {
        continue
      }
      // Why: skills are read as text, never run; a script or executable would be a way around that.
      if (
        SCRIPT_OR_EXECUTABLE_EXTENSIONS.has(extname(entry.name).toLowerCase()) ||
        (info.mode & 0o111) !== 0
      ) {
        throw new Error(`${path} is a script or executable file`)
      }
      if (info.size > LOCAL_BOT_TEMPLATE_MAX_SKILL_FILE_BYTES) {
        throw new Error(`${path} is too large`)
      }
      const text = await readLocalTemplateTextFile(
        absolute,
        LOCAL_BOT_TEMPLATE_MAX_SKILL_FILE_BYTES
      )
      total += info.size
      if (total > LOCAL_BOT_TEMPLATE_MAX_TOTAL_BYTES) {
        throw new Error('The template is too large')
      }
      files.push({ path, text, bytes: info.size })
      if (files.length > LOCAL_BOT_TEMPLATE_MAX_FILES) {
        throw new Error('The template has too many files')
      }
    }
  }
  await walk(skillDir, '')
  return files
}
