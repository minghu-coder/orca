import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { EVENT_ONLY_SCHEDULE } from '../../../shared/automation-event-triggers'
import type { Automation } from '../../../shared/automations/automation-definition'
import type { Bot } from '../../../shared/bot-types'
import { botDirectorySnapshot } from '../../../shared/bots/bot-directory-format'
import type { BotDirectoryRow } from '../../../shared/bots/bot-directory-plan'
import { localBotHomeFilesystem } from '../bot-home'
import { makeTestBot } from '../bot.test-fixture'
import type { BotDirectoryAutomationUpdate } from './bot-directory-apply-deps'
import { applyBotDirectoryPlan, type BotDirectoryApplyDeps } from './bot-directory-apply'
import { exportBotDirectory } from './bot-directory-export'
import { scanBotDirectory } from './bot-directory-scan'

function makeAutomation(overrides: Partial<Automation> = {}): Automation {
  return {
    id: 'a1',
    name: 'Events',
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
    rrule: EVENT_ONLY_SCHEDULE.rrule,
    dtstart: 1,
    enabled: true,
    nextRunAt: 1,
    missedRunPolicy: 'run_once_within_grace',
    missedRunGraceMinutes: 30,
    createdAt: 1,
    updatedAt: 1,
    ...overrides
  }
}

function makeHome(root: string, folder: string): string {
  const home = join(root, folder)
  mkdirSync(home, { recursive: true })
  writeFileSync(join(home, 'SOUL.md'), '# Mascot\n')
  return home
}

function makeDeps(
  bot: Bot,
  botsRoot: string,
  options: {
    automationsFor?: (botId: string) => readonly Automation[]
    onUpdateAutomation?: (id: string, updates: BotDirectoryAutomationUpdate) => void
  } = {}
): {
  deps: BotDirectoryApplyDeps
  created: Parameters<BotDirectoryApplyDeps['bots']['create']>[0][]
  avatarSets: () => number
} {
  const created: Parameters<BotDirectoryApplyDeps['bots']['create']>[0][] = []
  let avatarSets = 0
  const deps: BotDirectoryApplyDeps = {
    bots: {
      create: async (input) => {
        created.push(input)
        return { ...bot, name: input.name }
      },
      update: async () => bot,
      delete: async () => ({ deleted: true }),
      setAvatarImage: async () => {
        avatarSets += 1
        return bot
      }
    },
    botsList: () => [bot],
    filesystem: localBotHomeFilesystem,
    botsRoot,
    createAutomation: async () => {
      throw new Error('unexpected automation create')
    },
    updateAutomation: async (id, updates) => {
      options.onUpdateAutomation?.(id, updates)
      return makeAutomation()
    },
    deleteAutomation: async () => undefined,
    automationsFor: options.automationsFor ?? (() => []),
    sendFirstTurn: () => undefined,
    now: 1_700_000_000_000
  }
  return { deps, created, avatarSets: () => avatarSets }
}

describe('applyBotDirectoryPlan', () => {
  it('round-trips a mascot past a stale avatar.png in its home', async () => {
    const root = mkdtempSync(join(tmpdir(), 'orca-bots-apply-'))
    const botsRoot = join(root, 'home')
    const target = join(root, 'export')
    const home = makeHome(botsRoot, 'mascot')
    writeFileSync(join(home, 'avatar.png'), 'stale upload')
    const bot = makeTestBot({ id: 'bot-1', folder: 'mascot', name: 'Mascot', avatar: 'mascot:A1' })

    await exportBotDirectory({
      dir: target,
      bots: [bot],
      botsRoot,
      automationsFor: () => [],
      orcaVersion: '1.4.214',
      now: 1
    })

    expect(existsSync(join(target, 'bots', 'mascot', 'avatar.png'))).toBe(false)
    const snapshot = JSON.parse(readFileSync(join(target, 'bots', 'mascot', 'bot.json'), 'utf8'))
    expect(snapshot.avatar).toBe('mascot:A1')

    const scanned = await scanBotDirectory({
      dir: target,
      bots: [],
      botsRoot,
      automationsFor: () => []
    })
    expect(scanned.rows[0]?.files.some((file) => file.path === 'avatar.png')).toBe(false)
    const { deps, created, avatarSets } = makeDeps(bot, botsRoot)
    const result = await applyBotDirectoryPlan(deps, scanned.rows, [
      { rowId: 'mascot', action: 'create' }
    ])
    expect(result.created).toHaveLength(1)
    expect(created[0]?.avatar).toBe('mascot:A1')
    expect(avatarSets()).toBe(0)
  })

  it('does not apply an avatar.png when the snapshot names a mascot', async () => {
    const root = mkdtempSync(join(tmpdir(), 'orca-bots-apply-'))
    const botsRoot = join(root, 'home')
    const home = makeHome(botsRoot, 'mascot')
    writeFileSync(join(home, 'avatar.png'), 'stale upload')
    const bot = makeTestBot({ id: 'bot-1', folder: 'mascot', name: 'Mascot', avatar: 'mascot:A1' })
    const row: BotDirectoryRow = {
      rowId: 'mascot',
      folder: 'mascot',
      name: 'Mascot',
      status: 'update',
      match: { kind: 'folder', botId: bot.id },
      snapshot: botDirectorySnapshot(bot, [], []).snapshot,
      sourcePath: home,
      files: [{ path: 'avatar.png', text: null }],
      automations: [],
      changes: { files: [], automations: [] },
      warnings: []
    }
    const { deps, avatarSets } = makeDeps(bot, botsRoot)
    const result = await applyBotDirectoryPlan(deps, [row], [{ rowId: 'mascot', action: 'update' }])
    expect(result.updated).toHaveLength(1)
    expect(avatarSets()).toBe(0)
  })

  it('keeps a daily-midnight schedule unless the snapshot marks it event-only', async () => {
    const root = mkdtempSync(join(tmpdir(), 'orca-bots-apply-'))
    const botsRoot = join(root, 'home')
    makeHome(botsRoot, 'mascot')
    const bot = makeTestBot({ id: 'bot-1', folder: 'mascot', name: 'Mascot' })
    const on = [{ id: 't1', source: 'slack' as const, event: 'mentioned' as const }]

    const run = async (automation: Automation): Promise<BotDirectoryAutomationUpdate> => {
      const built = botDirectorySnapshot(bot, [automation], [])
      const row: BotDirectoryRow = {
        rowId: 'mascot',
        folder: 'mascot',
        name: 'Mascot',
        status: 'update',
        match: { kind: 'folder', botId: bot.id },
        snapshot: built.snapshot,
        sourcePath: join(botsRoot, 'mascot'),
        files: [],
        automations: built.automations,
        changes: { files: [], automations: [] },
        warnings: []
      }
      let payload: BotDirectoryAutomationUpdate | undefined
      const { deps } = makeDeps(bot, botsRoot, {
        automationsFor: () => [automation],
        onUpdateAutomation: (_id, updates) => {
          payload = updates
        }
      })
      await applyBotDirectoryPlan(deps, [row], [{ rowId: 'mascot', action: 'update' }])
      if (!payload) {
        throw new Error('The automation was not updated')
      }
      return payload
    }

    const midnight = await run(makeAutomation({ dtstart: Date.UTC(2026, 0, 1), on }))
    expect(midnight).not.toHaveProperty('dtstart')

    const eventOnly = await run(makeAutomation({ dtstart: EVENT_ONLY_SCHEDULE.dtstart, on }))
    expect(eventOnly.dtstart).toBe(EVENT_ONLY_SCHEDULE.dtstart)
  })

  it('keeps a live webhook when the snapshot has none', async () => {
    const root = mkdtempSync(join(tmpdir(), 'orca-bots-apply-'))
    const botsRoot = join(root, 'home')
    makeHome(botsRoot, 'mascot')
    const bot = makeTestBot({ id: 'bot-1', folder: 'mascot', name: 'Mascot' })
    const webhook = { id: 'hook-1', source: 'webhook' as const, event: 'call' as const, rev: 1 }
    const existing = makeAutomation({
      name: 'Hooked',
      dtstart: EVENT_ONLY_SCHEDULE.dtstart,
      on: [webhook]
    })
    const source = makeAutomation({
      name: 'Hooked',
      dtstart: EVENT_ONLY_SCHEDULE.dtstart,
      on: []
    })
    const built = botDirectorySnapshot(bot, [source], [])
    const row: BotDirectoryRow = {
      rowId: 'mascot',
      folder: 'mascot',
      name: 'Mascot',
      status: 'update',
      match: { kind: 'folder', botId: bot.id },
      snapshot: built.snapshot,
      sourcePath: join(botsRoot, 'mascot'),
      files: [],
      automations: built.automations,
      changes: { files: [], automations: [] },
      warnings: []
    }
    let payload: BotDirectoryAutomationUpdate | undefined
    const { deps } = makeDeps(bot, botsRoot, {
      automationsFor: () => [existing],
      onUpdateAutomation: (_id, updates) => {
        payload = updates
      }
    })
    const result = await applyBotDirectoryPlan(deps, [row], [{ rowId: 'mascot', action: 'update' }])
    expect(payload?.on?.some((trigger) => trigger.source === 'webhook')).toBe(true)
    expect(result.warnings.some((warning) => warning.message.includes('keeps its webhook'))).toBe(
      true
    )
  })

  it('reports a skipped decision as skipped even when its row is invalid', async () => {
    const root = mkdtempSync(join(tmpdir(), 'orca-bots-apply-'))
    const botsRoot = join(root, 'home')
    const bot = makeTestBot()
    const row: BotDirectoryRow = {
      rowId: 'broken',
      folder: 'broken',
      name: 'Broken',
      status: 'invalid',
      match: null,
      sourcePath: join(botsRoot, 'broken'),
      files: [],
      automations: [],
      changes: { files: [], automations: [] },
      warnings: [],
      error: 'bad snapshot'
    }
    const { deps } = makeDeps(bot, botsRoot)
    const result = await applyBotDirectoryPlan(deps, [row], [{ rowId: 'broken', action: 'skip' }])
    expect(result.skipped).toEqual(['broken'])
    expect(result.failed).toHaveLength(0)
  })
})
