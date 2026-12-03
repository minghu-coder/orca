import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { loadBotTemplates } from './bot-template-catalog'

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
})
