import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { BOT_DIRECTORY_MAX_FILE_BYTES } from '../../../shared/bots/bot-directory-format'
import { makeTestBot } from '../bot.test-fixture'
import { scanBotDirectory } from './bot-directory-scan'

function snapshotJson(folder: string): string {
  return JSON.stringify({
    kind: 'orca-bot-snapshot',
    schemaVersion: 1,
    sourceId: 'bot-a',
    folder,
    name: 'Reviewer',
    agent: 'claude',
    notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
    connectors: [],
    tools: []
  })
}

function writeBotFiles(home: string, folder: string): void {
  mkdirSync(home, { recursive: true })
  writeFileSync(join(home, 'bot.json'), snapshotJson(folder))
  writeFileSync(join(home, 'SOUL.md'), '# Reviewer\n')
}

function writeManifest(dir: string, folder: string): void {
  writeFileSync(
    join(dir, 'orca-bots-export.json'),
    JSON.stringify({
      kind: 'orca-bots-export',
      schemaVersion: 1,
      orcaVersion: '1.4.214',
      bots: [{ folder, name: 'Reviewer', sourceId: 'bot-a', path: `bots/${folder}` }]
    })
  )
}

function writeSnapshot(dir: string, folder: string): void {
  writeBotFiles(join(dir, 'bots', folder), folder)
  writeManifest(dir, folder)
}

describe('scanBotDirectory', () => {
  it('plans a create, then an update by folder match', async () => {
    const root = mkdtempSync(join(tmpdir(), 'orca-bots-scan-'))
    const dir = join(root, 'export')
    mkdirSync(dir, { recursive: true })
    writeSnapshot(dir, 'reviewer')
    const missing = await scanBotDirectory({
      dir,
      bots: [],
      botsRoot: join(root, 'home'),
      automationsFor: () => []
    })
    expect(missing.rows[0]?.status).toBe('create')

    const existing = await scanBotDirectory({
      dir,
      bots: [makeTestBot({ id: 'other', folder: 'reviewer' })],
      botsRoot: join(root, 'home'),
      automationsFor: () => []
    })
    expect(existing.rows[0]?.status).toBe('update')
    expect(existing.rows[0]?.match).toEqual({ kind: 'folder', botId: 'other' })
  })

  it('refuses a snapshot that links outside its folder', async () => {
    const root = mkdtempSync(join(tmpdir(), 'orca-bots-scan-'))
    const dir = join(root, 'export')
    mkdirSync(dir, { recursive: true })
    writeSnapshot(dir, 'reviewer')
    symlinkSync(
      join(root, 'outside'),
      join(dir, 'bots', 'reviewer', 'memory'),
      process.platform === 'win32' ? 'junction' : 'dir'
    )
    const scanned = await scanBotDirectory({
      dir,
      bots: [],
      botsRoot: join(root, 'home'),
      automationsFor: () => []
    })
    expect(scanned.rows[0]?.status).toBe('invalid')
    expect(scanned.rows[0]?.error).toMatch(/memory is a symbolic link/)
  })

  it('refuses a bot home that links outside the export', async () => {
    const root = mkdtempSync(join(tmpdir(), 'orca-bots-scan-'))
    const dir = join(root, 'export')
    mkdirSync(join(dir, 'bots'), { recursive: true })
    const outside = join(root, 'outside', 'reviewer')
    writeBotFiles(outside, 'reviewer')
    symlinkSync(
      outside,
      join(dir, 'bots', 'reviewer'),
      process.platform === 'win32' ? 'junction' : 'dir'
    )
    writeManifest(dir, 'reviewer')
    const scanned = await scanBotDirectory({
      dir,
      bots: [],
      botsRoot: join(root, 'home'),
      automationsFor: () => []
    })
    expect(scanned.rows[0]?.status).toBe('invalid')
    expect(scanned.rows[0]?.error).toMatch(/links outside/)
  })

  it('refuses an oversized bot.json', async () => {
    const root = mkdtempSync(join(tmpdir(), 'orca-bots-scan-'))
    const dir = join(root, 'export')
    mkdirSync(dir, { recursive: true })
    writeSnapshot(dir, 'reviewer')
    writeFileSync(
      join(dir, 'bots', 'reviewer', 'bot.json'),
      `${snapshotJson('reviewer')}${' '.repeat(BOT_DIRECTORY_MAX_FILE_BYTES)}`
    )
    const scanned = await scanBotDirectory({
      dir,
      bots: [],
      botsRoot: join(root, 'home'),
      automationsFor: () => []
    })
    expect(scanned.rows[0]?.status).toBe('invalid')
    expect(scanned.rows[0]?.error).toMatch(/too large/)
  })

  it('rejects a skill folder with no SKILL.md', async () => {
    const root = mkdtempSync(join(tmpdir(), 'orca-bots-scan-'))
    const dir = join(root, 'export')
    mkdirSync(dir, { recursive: true })
    writeSnapshot(dir, 'reviewer')
    const skill = join(dir, 'bots', 'reviewer', 'skills', 'review')
    mkdirSync(skill, { recursive: true })
    writeFileSync(join(skill, 'notes.md'), 'no manifest here\n')
    const scanned = await scanBotDirectory({
      dir,
      bots: [],
      botsRoot: join(root, 'home'),
      automationsFor: () => []
    })
    expect(scanned.rows[0]?.status).toBe('invalid')
    expect(scanned.rows[0]?.error).toMatch(/SKILL\.md/)
  })
})
