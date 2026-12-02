import { describe, expect, it } from 'vitest'
import { makeTestBot } from './bot.test-fixture'
import {
  botDirectoryFileRole,
  botDirectorySnapshot,
  BotDirectorySnapshotSchema
} from './bot-directory-format'

describe('bot directory format', () => {
  it('allows only snapshot paths', () => {
    expect(botDirectoryFileRole('SOUL.md')).toBe('soul')
    expect(botDirectoryFileRole('memory/todo.md')).toBe('memory-topic')
    expect(botDirectoryFileRole('memory/journal/day.md')).toBe('memory-topic')
    expect(botDirectoryFileRole('skills/review/SKILL.md')).toBe('skill')
    expect(botDirectoryFileRole('skills/review/nested/run.sh')).toBe('skill')
    expect(botDirectoryFileRole('../escape.md')).toBeNull()
    expect(botDirectoryFileRole('memory/../SOUL.md')).toBeNull()
    expect(botDirectoryFileRole('agents/notes.md')).toBeNull()
  })

  it('round-trips a snapshot through its schema', () => {
    const bot = makeTestBot({ name: 'Reviewer', folder: 'reviewer', agent: 'claude' })
    const { snapshot } = botDirectorySnapshot(bot, [], [])
    const parsed = BotDirectorySnapshotSchema.parse(JSON.parse(JSON.stringify(snapshot)))
    expect(parsed).toEqual(snapshot)
    expect(parsed).not.toHaveProperty('folderWorkspaceId')
    expect(parsed).not.toHaveProperty('chatSessionId')
  })

  it('writes automations without chat session ids or target ids', () => {
    const bot = makeTestBot()
    const { automations } = botDirectorySnapshot(
      bot,
      [
        {
          id: 'a1',
          name: 'Weekly',
          prompt: 'Check things',
          precheck: null,
          agentId: 'claude',
          bot: { botId: 'bot-1', runsIn: 'new', resultsTo: { channel: 'C1', label: '#help' } },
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
      ],
      []
    )
    expect(automations[0]?.resultsTo).toEqual({ kind: 'slack-channel', label: '#help' })
    expect(JSON.stringify(automations)).not.toContain('C1')
  })

  it('exports uploaded avatars as the avatar.png sentinel', () => {
    const uploaded = makeTestBot({ avatar: 'upload:abc123' })
    expect(botDirectorySnapshot(uploaded, [], []).snapshot.avatar).toBe('image:avatar.png')
    const mascot = makeTestBot({ avatar: 'mascot:A1' })
    expect(botDirectorySnapshot(mascot, [], []).snapshot.avatar).toBe('mascot:A1')
  })
})
