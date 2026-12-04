import { describe, expect, it } from 'vitest'
import {
  botDirectoryRemovals,
  botDirectoryUpdateFields,
  diffBotDirectoryFiles,
  matchBotDirectorySnapshot
} from './bot-directory-plan'
import type { BotDirectorySnapshot } from './bot-directory-format'

const snapshot = {
  kind: 'orca-bot-snapshot',
  schemaVersion: 1,
  sourceId: 'bot-a',
  folder: 'reviewer',
  name: 'Reviewer',
  agent: 'claude',
  notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
  connectors: [],
  tools: []
} satisfies BotDirectorySnapshot

describe('bot directory plan', () => {
  it('matches id first, then folder, then name case-insensitively', () => {
    expect(
      matchBotDirectorySnapshot(snapshot, [
        { id: 'other', folder: 'reviewer', name: 'Other' },
        { id: 'bot-a', folder: 'x', name: 'X' }
      ])
    ).toEqual({ kind: 'sourceId', botId: 'bot-a' })
    expect(
      matchBotDirectorySnapshot(snapshot, [{ id: 'b', folder: 'reviewer', name: 'B' }])
    ).toEqual({
      kind: 'folder',
      botId: 'b'
    })
    expect(
      matchBotDirectorySnapshot(snapshot, [{ id: 'c', folder: 'c', name: 'reviewER' }])
    ).toEqual({
      kind: 'name',
      botId: 'c'
    })
    expect(matchBotDirectorySnapshot(snapshot, [])).toBeNull()
  })

  it('defaults to no deletions; prune returns them', () => {
    const row = {
      rowId: 'reviewer',
      status: 'update' as const,
      changes: {
        files: [
          { path: 'SOUL.md', change: 'changed' as const },
          { path: 'memory/old.md', change: 'removed' as const }
        ],
        automations: [{ name: 'Old', change: 'removed' as const }]
      }
    }
    expect(botDirectoryRemovals(row, { rowId: 'reviewer', action: 'update' })).toEqual({
      files: [],
      automations: []
    })
    expect(botDirectoryRemovals(row, { rowId: 'reviewer', action: 'update', prune: true })).toEqual(
      {
        files: ['memory/old.md'],
        automations: ['Old']
      }
    )
  })

  it('never renames an existing bot onto another bot name', () => {
    const { updates, warnings } = botDirectoryUpdateFields(
      snapshot,
      [
        { id: 'bot-a', folder: 'reviewer', name: 'Reviewer' },
        { id: 'bot-b', folder: 'other', name: 'Reviewer' }
      ],
      'bot-a'
    )
    expect(updates.name).toBeUndefined()
    expect(warnings.join('\n')).toMatch(/name/)
  })

  it('diffs files by path and text', () => {
    expect(
      diffBotDirectoryFiles(
        [
          { path: 'SOUL.md', text: 'v2' },
          { path: 'memory/new.md', text: 'n' }
        ],
        [
          { path: 'SOUL.md', text: 'v1' },
          { path: 'memory/old.md', text: 'o' }
        ]
      )
    ).toEqual([
      { path: 'SOUL.md', change: 'changed' },
      { path: 'memory/new.md', change: 'added' },
      { path: 'memory/old.md', change: 'removed' }
    ])
  })
})
