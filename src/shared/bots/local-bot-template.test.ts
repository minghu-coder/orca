import { describe, expect, it } from 'vitest'
import {
  LOCAL_BOT_TEMPLATE_FOLDER,
  LocalBotTemplateManifestSchema,
  localBotTemplateView
} from './local-bot-template'
import { proposalCreateParams, templateProposal } from './bot-proposal'
import { builtinBotTemplateView, BOT_TEMPLATES } from './bot-templates'

const manifest = {
  schemaVersion: 1,
  name: 'Weekly release notes',
  category: 'releases',
  line: 'Drafts release notes every Friday.',
  firstChat: 'Asks which repos to cover.',
  mascot: 'R3',
  watches: 'Merged pull requests',
  does: 'Groups merged changes into notes.',
  reports: 'Here, Fridays at 4 PM',
  connectors: ['github'],
  schedules: [
    {
      id: 'weekly',
      when: 'Fridays',
      what: 'Release notes',
      rrule: '0 16 * * 5',
      prompt: 'Draft notes.'
    }
  ],
  events: [],
  skills: ['release-notes-style']
}

describe('local bot template', () => {
  it('maps a manifest to a local view', () => {
    const parsed = LocalBotTemplateManifestSchema.parse(manifest)
    const view = localBotTemplateView('weekly-notes', parsed)
    expect(view.id).toBe('weekly-notes')
    expect(view.source).toBe('local')
    expect(view.skills).toEqual(['release-notes-style'])
  })

  it('rejects unknown fields and invalid events', () => {
    expect(LocalBotTemplateManifestSchema.safeParse({ ...manifest, extra: true }).success).toBe(
      false
    )
    expect(
      LocalBotTemplateManifestSchema.safeParse({
        ...manifest,
        events: [{ id: 'e1', name: 'N', source: 'github', event: 'nope', prompt: 'P' }]
      }).success
    ).toBe(false)
  })

  it('rejects more skills than bots.create accepts', () => {
    const skills = Array.from({ length: 33 }, (_, index) => `skill-${index}`)
    expect(LocalBotTemplateManifestSchema.safeParse({ ...manifest, skills }).success).toBe(false)
  })

  it('rejects a folder id longer than bots.create accepts', () => {
    expect(LOCAL_BOT_TEMPLATE_FOLDER.test('a'.repeat(64))).toBe(true)
    expect(LOCAL_BOT_TEMPLATE_FOLDER.test('a'.repeat(65))).toBe(false)
  })

  it('rejects a name longer than a bot name', () => {
    expect(
      LocalBotTemplateManifestSchema.safeParse({ ...manifest, name: 'n'.repeat(65) }).success
    ).toBe(false)
  })

  it('rejects an identity that joins past the purpose limit', () => {
    const joined = {
      ...manifest,
      watches: 'w'.repeat(300),
      does: 'd'.repeat(500),
      reports: 'r'.repeat(200)
    }
    expect(LocalBotTemplateManifestSchema.safeParse(joined).success).toBe(false)
  })

  it('keeps the source on a proposal and sends fromTemplate for local ids', () => {
    const view = localBotTemplateView(
      'weekly-notes',
      LocalBotTemplateManifestSchema.parse(manifest)
    )
    const proposal = templateProposal(view)
    expect(proposal.templateSource).toBe('local')
    const params = proposalCreateParams(proposal, 'claude', { templatePackages: true })
    expect(params.fromTemplate).toEqual({ id: 'weekly-notes', skills: ['release-notes-style'] })
  })

  it('marks built-in views', () => {
    expect(builtinBotTemplateView(BOT_TEMPLATES[0]!).source).toBe('builtin')
  })
})
