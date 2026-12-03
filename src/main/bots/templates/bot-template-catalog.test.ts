import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { loadBotTemplates, loadLocalBotTemplateById } from './bot-template-catalog'

function manifest(name: string) {
  return {
    schemaVersion: 1,
    name,
    category: 'coding',
    line: 'One line.',
    firstChat: 'First chat.',
    mascot: 'A1',
    watches: 'Things',
    does: 'Stuff',
    reports: 'Here',
    connectors: [],
    schedules: [],
    events: [],
    skills: []
  }
}

function template(root: string, id: string, text: unknown = manifest(id)): string {
  const dir = join(root, id)
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'template.json'), JSON.stringify(text))
  writeFileSync(join(dir, 'SOUL.md'), `# ${id}\n`)
  return dir
}

describe('loadBotTemplates', () => {
  it('adds a local template and lets it override a built-in id', async () => {
    const root = mkdtempSync(join(tmpdir(), 'orca-template-catalog-'))
    template(root, 'my-template', manifest('My template'))
    const added = await loadBotTemplates({ root })
    expect(
      added.templates.some((entry) => entry.id === 'my-template' && entry.source === 'local')
    ).toBe(true)

    template(root, 'support', manifest('My support'))
    const overridden = await loadBotTemplates({ root })
    const support = overridden.templates.find((entry) => entry.id === 'support')
    expect(support?.source).toBe('local')
    expect(support?.name).toBe('My support')
  })

  it('reports an invalid template without failing the others', async () => {
    const root = mkdtempSync(join(tmpdir(), 'orca-template-catalog-'))
    template(root, 'good', manifest('Good'))
    template(root, 'bad', { ...manifest('Bad'), extra: true })
    const catalog = await loadBotTemplates({ root })
    expect(catalog.templates.some((entry) => entry.id === 'good')).toBe(true)
    expect(catalog.errors.some((entry) => entry.folder === 'bad')).toBe(true)
  })

  it('rejects a symlinked template folder and missing skills', async () => {
    const root = mkdtempSync(join(tmpdir(), 'orca-template-catalog-'))
    const outside = mkdtempSync(join(tmpdir(), 'orca-template-outside-'))
    writeFileSync(join(outside, 'SOUL.md'), '# x\n')
    writeFileSync(join(outside, 'template.json'), JSON.stringify(manifest('Outside')))
    symlinkSync(outside, join(root, 'linked'), process.platform === 'win32' ? 'junction' : 'dir')

    template(root, 'missing-skill', { ...manifest('Missing'), skills: ['does-not-exist'] })
    const catalog = await loadBotTemplates({ root })
    expect(catalog.errors.some((entry) => entry.folder === 'linked')).toBe(true)
    expect(catalog.errors.some((entry) => entry.folder === 'missing-skill')).toBe(true)
  })

  it('treats a missing root as an empty directory without a warning', async () => {
    const parent = mkdtempSync(join(tmpdir(), 'orca-template-catalog-'))
    const catalog = await loadBotTemplates({ root: join(parent, 'absent') })
    expect(catalog.errors).toEqual([])
    expect(catalog.warnings).toEqual([])
  })

  it('rejects a symlinked skills folder', async () => {
    const root = mkdtempSync(join(tmpdir(), 'orca-template-catalog-'))
    const outside = mkdtempSync(join(tmpdir(), 'orca-template-skills-'))
    mkdirSync(join(outside, 'shared-skill'))
    writeFileSync(join(outside, 'shared-skill', 'SKILL.md'), '# skill\n')
    const dir = template(root, 'linked-skills', { ...manifest('Linked'), skills: ['shared-skill'] })
    symlinkSync(outside, join(dir, 'skills'), process.platform === 'win32' ? 'junction' : 'dir')
    const catalog = await loadBotTemplates({ root })
    expect(catalog.errors.some((entry) => entry.folder === 'linked-skills')).toBe(true)
  })

  it('accepts a template.json with a UTF-8 BOM', async () => {
    const root = mkdtempSync(join(tmpdir(), 'orca-template-catalog-'))
    const dir = join(root, 'bom')
    mkdirSync(dir, { recursive: true })
    writeFileSync(
      join(dir, 'template.json'),
      `${String.fromCharCode(0xfeff)}${JSON.stringify(manifest('Bom'))}`
    )
    writeFileSync(join(dir, 'SOUL.md'), '# bom\n')
    const catalog = await loadBotTemplates({ root })
    expect(catalog.templates.some((entry) => entry.id === 'bom')).toBe(true)
    expect(catalog.errors).toEqual([])
  })

  it('rejects a skill that holds a script but loads plain-text skills', async () => {
    const root = mkdtempSync(join(tmpdir(), 'orca-template-catalog-'))
    const scripted = template(root, 'scripted', { ...manifest('Scripted'), skills: ['run'] })
    mkdirSync(join(scripted, 'skills', 'run'), { recursive: true })
    writeFileSync(join(scripted, 'skills', 'run', 'SKILL.md'), '# run\n')
    writeFileSync(join(scripted, 'skills', 'run', 'install.sh'), 'echo hi\n')
    const plain = template(root, 'plain', { ...manifest('Plain'), skills: ['notes'] })
    mkdirSync(join(plain, 'skills', 'notes'), { recursive: true })
    writeFileSync(join(plain, 'skills', 'notes', 'SKILL.md'), '# notes\n')
    writeFileSync(join(plain, 'skills', 'notes', 'notes.md'), 'Plain text.\n')
    const catalog = await loadBotTemplates({ root })
    expect(catalog.errors.some((entry) => entry.folder === 'scripted')).toBe(true)
    expect(catalog.templates.some((entry) => entry.id === 'plain')).toBe(true)
  })

  it('loadLocalBotTemplateById: absent, symlinked or non-directory is null', async () => {
    const root = mkdtempSync(join(tmpdir(), 'orca-template-catalog-'))
    expect(await loadLocalBotTemplateById('absent', root)).toBeNull()

    const outside = mkdtempSync(join(tmpdir(), 'orca-template-outside-'))
    writeFileSync(join(outside, 'template.json'), JSON.stringify(manifest('Outside')))
    writeFileSync(join(outside, 'SOUL.md'), '# x\n')
    symlinkSync(outside, join(root, 'linked'), process.platform === 'win32' ? 'junction' : 'dir')
    expect(await loadLocalBotTemplateById('linked', root)).toBeNull()

    writeFileSync(join(root, 'plain-file'), 'not a folder')
    expect(await loadLocalBotTemplateById('plain-file', root)).toBeNull()

    template(root, 'invalid', { ...manifest('Invalid'), extra: true })
    await expect(loadLocalBotTemplateById('invalid', root)).rejects.toThrow()
  })
})
