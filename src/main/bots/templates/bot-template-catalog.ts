import { lstat, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { scanBotText } from '../../../shared/bots/bot-text-scan'
import {
  LOCAL_BOT_TEMPLATE_FOLDER,
  LOCAL_BOT_TEMPLATE_MANIFEST,
  LOCAL_BOT_TEMPLATE_MAX_FILES,
  LOCAL_BOT_TEMPLATE_MAX_MANIFEST_BYTES,
  LOCAL_BOT_TEMPLATE_MAX_SKILL_FILE_BYTES,
  LOCAL_BOT_TEMPLATE_MAX_SOUL_BYTES,
  LOCAL_BOT_TEMPLATE_MAX_TOTAL_BYTES,
  LOCAL_BOT_TEMPLATE_SOUL,
  LocalBotTemplateManifestSchema,
  localBotTemplateView,
  type BotTemplateCatalog
} from '../../../shared/bots/local-bot-template'
import {
  BOT_TEMPLATES,
  builtinBotTemplateView,
  type BotTemplateView
} from '../../../shared/bots/bot-templates'
import { errnoCodeOrUnknown } from '../../../shared/errors/errno-code'
import { currentBotsRootPaths, profileContentFolder, type BotsRootPaths } from '../bot-home'
import { readLocalTemplateTextFile, walkLocalTemplateSkillFiles } from './local-bot-template-files'

export function botTemplatesRootFolder(paths?: BotsRootPaths): string {
  return profileContentFolder('bot-templates', paths ?? currentBotsRootPaths())
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export async function loadLocalBotTemplate(
  dir: string,
  folder: string
): Promise<{ view: BotTemplateView; warnings: string[] }> {
  if (!LOCAL_BOT_TEMPLATE_FOLDER.test(folder)) {
    throw new Error('Invalid template folder name')
  }
  const info = await lstat(dir)
  if (info.isSymbolicLink()) {
    throw new Error('The template folder is a symbolic link')
  }
  if (!info.isDirectory()) {
    throw new Error('The template folder is not a directory')
  }

  const manifestText = await readLocalTemplateTextFile(
    join(dir, LOCAL_BOT_TEMPLATE_MANIFEST),
    LOCAL_BOT_TEMPLATE_MAX_MANIFEST_BYTES
  )
  let parsed: unknown
  try {
    parsed = JSON.parse(manifestText.replace(/^\uFEFF/u, ''))
  } catch {
    throw new Error('template.json is not valid JSON')
  }
  const manifest = LocalBotTemplateManifestSchema.parse(parsed)
  const soul = await readLocalTemplateTextFile(
    join(dir, LOCAL_BOT_TEMPLATE_SOUL),
    LOCAL_BOT_TEMPLATE_MAX_SOUL_BYTES
  )
  if (!soul.trim()) {
    throw new Error('SOUL.md is empty')
  }

  const warnings: string[] = []
  const soulSecret = scanBotText(soul).find((flag) => flag.kind === 'secret')
  if (soulSecret) {
    warnings.push(`SOUL.md:${soulSecret.line} looks like a secret`)
  }
  if (manifest.skills.length > 0) {
    const skillsInfo = await lstat(join(dir, 'skills'))
    if (skillsInfo.isSymbolicLink()) {
      throw new Error('skills is a symbolic link')
    }
    if (!skillsInfo.isDirectory()) {
      throw new Error('skills is not a directory')
    }
  }
  let total = 0
  let count = 0
  for (const skill of manifest.skills) {
    const skillDir = join(dir, 'skills', skill)
    const skillInfo = await lstat(skillDir)
    if (skillInfo.isSymbolicLink()) {
      throw new Error(`skills/${skill} is a symbolic link`)
    }
    if (!skillInfo.isDirectory()) {
      throw new Error(`skills/${skill} is not a directory`)
    }
    const skillFile = join(skillDir, 'SKILL.md')
    await readLocalTemplateTextFile(skillFile, LOCAL_BOT_TEMPLATE_MAX_SKILL_FILE_BYTES)
    for (const file of await walkLocalTemplateSkillFiles(skillDir)) {
      total += file.bytes
      count += 1
      if (total > LOCAL_BOT_TEMPLATE_MAX_TOTAL_BYTES) {
        throw new Error('The template is too large')
      }
      if (count > LOCAL_BOT_TEMPLATE_MAX_FILES) {
        throw new Error('The template has too many files')
      }
      const secret = scanBotText(file.text).find((flag) => flag.kind === 'secret')
      if (secret) {
        warnings.push(`skills/${skill}/${file.path}:${secret.line} looks like a secret`)
      }
    }
  }
  return { view: localBotTemplateView(folder, manifest), warnings }
}

async function readRoot(root: string): Promise<{ entries: string[]; warning: string | null }> {
  try {
    const entries = await readdir(root, { withFileTypes: true })
    return {
      entries: entries
        .filter((entry) => entry.isDirectory() || entry.isSymbolicLink())
        .map((entry) => entry.name)
        .sort((a, b) => a.localeCompare(b, 'en')),
      warning: null
    }
  } catch (error) {
    const code = errnoCodeOrUnknown(error)
    if (code === 'ENOENT' || code === 'ENOTDIR') {
      return { entries: [], warning: null }
    }
    return { entries: [], warning: `Couldn't read ${root}: ${messageOf(error)}` }
  }
}

export async function loadBotTemplates(
  options: { root?: string } = {}
): Promise<BotTemplateCatalog> {
  const root = options.root ?? botTemplatesRootFolder()
  const builtins = BOT_TEMPLATES.map(builtinBotTemplateView)
  const local: BotTemplateView[] = []
  const errors: BotTemplateCatalog['errors'] = []
  const warnings: BotTemplateCatalog['warnings'] = []
  const { entries, warning } = await readRoot(root)
  if (warning) {
    warnings.push({ folder: '', message: warning })
  }
  for (const folder of entries) {
    try {
      const loaded = await loadLocalBotTemplate(join(root, folder), folder)
      local.push(loaded.view)
      warnings.push(...loaded.warnings.map((message) => ({ folder, message })))
    } catch (error) {
      errors.push({ folder, message: messageOf(error) })
    }
  }
  const localById = new Map(local.map((template) => [template.id, template]))
  const templates = builtins.map((template) => localById.get(template.id) ?? template)
  const builtinIds = new Set(builtins.map((template) => template.id))
  templates.push(...local.filter((template) => !builtinIds.has(template.id)))
  return { templates, errors, warnings, root }
}

export async function loadLocalBotTemplateById(
  id: string,
  root = botTemplatesRootFolder()
): Promise<{ dir: string; view: BotTemplateView } | null> {
  if (!LOCAL_BOT_TEMPLATE_FOLDER.test(id)) {
    return null
  }
  const dir = join(root, id)
  const info = await lstat(dir).catch((error: unknown) => {
    const code = errnoCodeOrUnknown(error)
    if (code === 'ENOENT' || code === 'ENOTDIR') {
      return null
    }
    throw error
  })
  if (!info) {
    return null
  }
  if (info.isSymbolicLink()) {
    throw new Error('The template folder is a symbolic link')
  }
  if (!info.isDirectory()) {
    throw new Error('The template folder is not a directory')
  }
  return { dir, view: (await loadLocalBotTemplate(dir, id)).view }
}
