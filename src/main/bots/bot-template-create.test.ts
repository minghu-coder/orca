import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { BotPackageApply } from './bot-package-apply'
import { botTemplateCreation } from './bot-template-create'

describe('botTemplateCreation', () => {
  it('applies a local package for a local template id', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'orca-template-create-'))
    writeFileSync(join(dir, 'SOUL.md'), '# Local\n')
    const applied: BotPackageApply[] = []
    const made = botTemplateCreation(
      {
        bots: { delete: async () => ({ deleted: true }) },
        // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: applyPackage replaces the filesystem, which is never read.
        filesystem: {} as never,
        botsRoot: () => 'root',
        createPausedSchedule: async () => undefined,
        loadLocalTemplate: async (id) =>
          id === 'local-one'
            ? {
                dir,
                // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: localTemplatePackage only reads the fields set here.
                view: {
                  id,
                  name: 'Local',
                  skills: [],
                  schedules: [],
                  events: [],
                  connectors: []
                } as never
              }
            : null,
        applyPackage: async (bot, pkg) => {
          applied.push(pkg)
          return bot
        }
      },
      { name: 'Local', fromTemplate: { id: 'local-one', skills: [] } }
    )
    expect(made.origin).toEqual({ templateId: 'local-one' })
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: applyPackage only reads the bot's id and name.
    await made.finish({ folder: 'local', id: 'bot-1' } as never)
    expect(applied[0]?.files).toContainEqual({ to: 'SOUL.md', text: '# Local\n' })
  })

  it('deletes the bot when the local package cannot be built', async () => {
    const deleted: unknown[] = []
    const made = botTemplateCreation(
      {
        bots: {
          delete: async (params) => {
            deleted.push(params)
            return { deleted: true }
          }
        },
        // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the package never reaches the filesystem.
        filesystem: {} as never,
        botsRoot: () => 'root',
        createPausedSchedule: async () => undefined,
        loadLocalTemplate: async (id) => ({
          dir: 'template-dir',
          // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only id, name and skills are read before the failure.
          view: {
            id,
            name: 'Local',
            skills: [],
            schedules: [],
            events: [],
            connectors: []
          } as never
        }),
        applyPackage: async (bot) => bot
      },
      { name: 'Local', fromTemplate: { id: 'local-one', skills: ['missing'] } }
    )
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only the bot's id and name are read on the failure path.
    await expect(made.finish({ folder: 'local', id: 'bot-1' } as never)).rejects.toThrow(
      'Unknown template skill: missing'
    )
    expect(deleted).toEqual([{ botId: 'bot-1', deleteFolder: true }])
  })
})
