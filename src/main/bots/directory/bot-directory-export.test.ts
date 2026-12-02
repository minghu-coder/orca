import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { makeTestBot } from '../bot.test-fixture'
import { exportBotDirectory } from './bot-directory-export'

function makeHome(root: string, folder: string): string {
  const home = join(root, folder)
  mkdirSync(join(home, 'memory'), { recursive: true })
  mkdirSync(join(home, 'skills', 'review'), { recursive: true })
  writeFileSync(join(home, 'SOUL.md'), '# Reviewer\n')
  writeFileSync(join(home, 'MEMORY.md'), '- fact\n')
  writeFileSync(join(home, 'memory', 'topic.md'), 'note\n')
  writeFileSync(join(home, 'skills', 'review', 'SKILL.md'), '# Review\n')
  return home
}

describe('exportBotDirectory', () => {
  it('writes the same bytes twice for the same input', async () => {
    const root = mkdtempSync(join(tmpdir(), 'orca-bots-export-'))
    const botsRoot = join(root, 'home')
    const target = join(root, 'export')
    makeHome(botsRoot, 'reviewer')
    const bot = makeTestBot({ folder: 'reviewer', name: 'Reviewer' })
    const options = {
      dir: target,
      bots: [bot],
      botsRoot,
      automationsFor: () => [],
      orcaVersion: '1.4.214',
      now: 1_800_000_000_000
    }
    await exportBotDirectory(options)
    const first = readFileSync(join(target, 'bots', 'reviewer', 'bot.json'), 'utf8')
    const secondManifest = readFileSync(join(target, 'orca-bots-export.json'), 'utf8')
    await exportBotDirectory({ ...options, force: true })
    expect(readFileSync(join(target, 'bots', 'reviewer', 'bot.json'), 'utf8')).toBe(first)
    expect(readFileSync(join(target, 'orca-bots-export.json'), 'utf8')).toBe(secondManifest)
  })

  it('omits credentials and runtime fields', async () => {
    const root = mkdtempSync(join(tmpdir(), 'orca-bots-export-'))
    const botsRoot = join(root, 'home')
    const target = join(root, 'export')
    makeHome(botsRoot, 'reviewer')
    const bot = makeTestBot({ folder: 'reviewer', name: 'Reviewer', chatSessionId: 'chat-1' })
    await exportBotDirectory({
      dir: target,
      bots: [bot],
      botsRoot,
      automationsFor: () => [],
      orcaVersion: '1.4.214',
      now: 1
    })
    const snapshot = readFileSync(join(target, 'bots', 'reviewer', 'bot.json'), 'utf8')
    expect(snapshot).not.toContain('chat-1')
    expect(snapshot).not.toContain('folderWorkspaceId')
  })

  it('sorts manifest entries by folder', async () => {
    const root = mkdtempSync(join(tmpdir(), 'orca-bots-export-'))
    const botsRoot = join(root, 'home')
    const target = join(root, 'export')
    makeHome(botsRoot, 'zeta')
    makeHome(botsRoot, 'alpha')
    const bots = [
      makeTestBot({ id: 'bot-z', folder: 'zeta', name: 'Zeta' }),
      makeTestBot({ id: 'bot-a', folder: 'alpha', name: 'Alpha' })
    ]
    await exportBotDirectory({
      dir: target,
      bots,
      botsRoot,
      automationsFor: () => [],
      orcaVersion: '1.4.214',
      now: 1
    })
    const manifest: { bots: { folder: string }[] } = JSON.parse(
      readFileSync(join(target, 'orca-bots-export.json'), 'utf8')
    )
    expect(manifest.bots.map((entry) => entry.folder)).toEqual(['alpha', 'zeta'])
  })

  it('skips prune for a filtered export but still reports stale folders', async () => {
    const root = mkdtempSync(join(tmpdir(), 'orca-bots-export-'))
    const botsRoot = join(root, 'home')
    const target = join(root, 'export')
    makeHome(botsRoot, 'reviewer')
    const bot = makeTestBot({ folder: 'reviewer', name: 'Reviewer' })
    const base = {
      dir: target,
      botsRoot,
      automationsFor: () => [],
      orcaVersion: '1.4.214',
      now: 1
    }
    await exportBotDirectory({ ...base, bots: [bot] })
    const result = await exportBotDirectory({
      ...base,
      bots: [],
      prune: true,
      isFiltered: true
    })
    expect(result.stale).toEqual(['reviewer'])
    expect(result.warnings).toContain('prune skipped: this export is filtered')
    expect(existsSync(join(target, 'bots', 'reviewer'))).toBe(true)
  })
})
