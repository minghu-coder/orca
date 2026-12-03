import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  localBotTemplateView,
  LocalBotTemplateManifestSchema
} from '../../../shared/bots/local-bot-template'
import { localTemplatePackage } from './local-bot-template-package'

const manifest = LocalBotTemplateManifestSchema.parse({
  schemaVersion: 1,
  name: 'Weekly notes',
  category: 'releases',
  line: 'One line.',
  firstChat: 'First chat.',
  mascot: 'R3',
  watches: 'PRs',
  does: 'Notes',
  reports: 'Fridays',
  connectors: ['github'],
  schedules: [
    { id: 'weekly', when: 'Fridays', what: 'Notes', rrule: '0 16 * * 5', prompt: 'Draft.' }
  ],
  events: [],
  skills: ['notes']
})

describe('localTemplatePackage', () => {
  it('copies SOUL and only the kept skills', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'orca-template-package-'))
    writeFileSync(join(dir, 'SOUL.md'), '# Weekly\n')
    mkdirSync(join(dir, 'skills', 'notes'), { recursive: true })
    writeFileSync(join(dir, 'skills', 'notes', 'SKILL.md'), '# Notes\n')
    const view = localBotTemplateView('weekly', manifest)
    const pkg = await localTemplatePackage(dir, view, [])
    expect(pkg.files.some((file) => file.to === 'SOUL.md' && file.text === '# Weekly\n')).toBe(true)
    expect(pkg.files.some((file) => file.to.startsWith('skills/notes/'))).toBe(false)
    expect(pkg.schedules).toEqual([
      { name: 'Weekly notes: Notes', prompt: 'Draft.', rrule: '0 16 * * 5' }
    ])
    expect(pkg.setup.connectors).toEqual(['github'])
  })

  it('copies a kept skill', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'orca-template-package-'))
    writeFileSync(join(dir, 'SOUL.md'), '# Weekly\n')
    mkdirSync(join(dir, 'skills', 'notes'), { recursive: true })
    writeFileSync(join(dir, 'skills', 'notes', 'SKILL.md'), '# Notes\n')
    const view = localBotTemplateView('weekly', manifest)
    const pkg = await localTemplatePackage(dir, view, ['notes'])
    expect(pkg.files).toContainEqual({ to: 'skills/notes/SKILL.md', text: '# Notes\n' })
  })
})
