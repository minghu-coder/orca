import { describe, expect, it } from 'vitest'
import { botDirectoryKickoff } from './bot-directory-kickoff'

describe('botDirectoryKickoff', () => {
  it('names what to reconnect and repick', () => {
    const text = botDirectoryKickoff({
      exportedAt: '2026-12-02T05:00:00.000Z',
      connectors: ['Slack', 'Linear'],
      targets: ['Weekly: #help']
    })
    expect(text).toContain('2026-12-02')
    expect(text).toContain('Slack, Linear')
    expect(text).toContain('Weekly: #help')
  })
})
