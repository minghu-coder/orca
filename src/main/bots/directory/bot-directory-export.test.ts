import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { Automation } from '../../../shared/automations/automation-definition'
import { makeTestBot } from '../bot.test-fixture'
import { exportBotDirectory } from './bot-directory-export'

function makeAutomation(name: string): Automation {
  return {
    id: `a-${name}`,
    name,
    prompt: 'Check things',
    precheck: null,
    agentId: 'codex',
    bot: { botId: 'bot-1', runsIn: 'new', resultsTo: 'chat' },
    projectId: '',
    executionTargetType: 'local',
    executionTargetId: 'local',
    schedulerOwner: 'local_host_service',
    workspaceMode: 'new_per_run',
    workspaceId: null,
    baseBranch: null,
    reuseSession: false,
    timezone: 'Europe/Berlin',
    rrule: '0 9 * * 1',
    dtstart: 1,
    enabled: true,
    nextRunAt: 1,
    missedRunPolicy: 'run_once_within_grace',
    missedRunGraceMinutes: 30,
    createdAt: 1,
    updatedAt: 1
  }
}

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

  it('keeps unselected bots in the manifest of a filtered export', async () => {
    const root = mkdtempSync(join(tmpdir(), 'orca-bots-export-'))
    const botsRoot = join(root, 'home')
    const target = join(root, 'export')
    makeHome(botsRoot, 'alpha')
    makeHome(botsRoot, 'zeta')
    const bots = [
      makeTestBot({ id: 'bot-a', folder: 'alpha', name: 'Alpha' }),
      makeTestBot({ id: 'bot-z', folder: 'zeta', name: 'Zeta' })
    ]
    const base = {
      dir: target,
      botsRoot,
      automationsFor: () => [],
      orcaVersion: '1.4.214',
      now: 1
    }
    await exportBotDirectory({ ...base, bots })
    const result = await exportBotDirectory({
      ...base,
      bots: bots.slice(0, 1),
      isFiltered: true
    })
    expect(result.exported.map((entry) => entry.folder)).toEqual(['alpha'])
    const manifest: { bots: { folder: string }[] } = JSON.parse(
      readFileSync(join(target, 'orca-bots-export.json'), 'utf8')
    )
    expect(manifest.bots.map((entry) => entry.folder)).toEqual(['alpha', 'zeta'])
  })

  it('prunes a folder an earlier non-pruning export dropped from the manifest', async () => {
    const root = mkdtempSync(join(tmpdir(), 'orca-bots-export-'))
    const botsRoot = join(root, 'home')
    const target = join(root, 'export')
    makeHome(botsRoot, 'reviewer')
    makeHome(botsRoot, 'zeta')
    const reviewer = makeTestBot({ id: 'bot-r', folder: 'reviewer', name: 'Reviewer' })
    const zeta = makeTestBot({ id: 'bot-z', folder: 'zeta', name: 'Zeta' })
    const base = {
      dir: target,
      botsRoot,
      automationsFor: () => [],
      orcaVersion: '1.4.214',
      now: 1
    }
    await exportBotDirectory({ ...base, bots: [reviewer, zeta] })
    await exportBotDirectory({ ...base, bots: [reviewer] })
    const result = await exportBotDirectory({ ...base, bots: [reviewer], prune: true })
    expect(result.stale).toContain('zeta')
    expect(existsSync(join(target, 'bots', 'zeta'))).toBe(false)
  })

  it('fails a bot whose automations exceed the import limits', async () => {
    const root = mkdtempSync(join(tmpdir(), 'orca-bots-export-'))
    const botsRoot = join(root, 'home')
    const target = join(root, 'export')
    makeHome(botsRoot, 'reviewer')
    const bot = makeTestBot({ folder: 'reviewer', name: 'Reviewer' })
    const automations = Array.from({ length: 33 }, (_, index) => makeAutomation(`a${index}`))
    const result = await exportBotDirectory({
      dir: target,
      bots: [bot],
      botsRoot,
      automationsFor: () => automations,
      orcaVersion: '1.4.214',
      now: 1
    })
    expect(result.exported).toHaveLength(0)
    expect(result.failed[0]?.error).toMatch(/import limits/)
    expect(existsSync(join(target, 'bots', 'reviewer'))).toBe(false)
  })
})
