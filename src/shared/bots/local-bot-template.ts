// A local bot template: ~/.orca/bot-templates/<id>/ with template.json, SOUL.md and skills/.
import * as z from 'zod'
import { BOT_MASCOT_IDS } from '../bot-avatar'
import { AUTOMATION_EVENT_KINDS, automationEventKind } from '../automation-event-triggers'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import { validateSkillPackageName } from '../skills/packages/skill-package-manifest'
import { BOT_PACKAGE_CONNECTORS } from './bot-package'
import { BOT_NAME_MAX_LENGTH } from './bot-record-schemas'
import { BOT_PURPOSE_MAX_LENGTH, proposalIdentity } from './bot-proposal'
import {
  BOT_TEMPLATE_CATEGORIES,
  BOT_TEMPLATE_SKILLS_MAX,
  type BotTemplateEvent,
  type BotTemplateView
} from './bot-templates'

export const LOCAL_BOT_TEMPLATE_SCHEMA_VERSION = 1
export const LOCAL_BOT_TEMPLATE_MANIFEST = 'template.json'
export const LOCAL_BOT_TEMPLATE_SOUL = 'SOUL.md'
export const LOCAL_BOT_TEMPLATE_MAX_MANIFEST_BYTES = 256 * 1024
export const LOCAL_BOT_TEMPLATE_MAX_SOUL_BYTES = 1024 * 1024
export const LOCAL_BOT_TEMPLATE_MAX_SKILL_FILE_BYTES = 2 * 1024 * 1024
export const LOCAL_BOT_TEMPLATE_MAX_TOTAL_BYTES = 32 * 1024 * 1024
export const LOCAL_BOT_TEMPLATE_MAX_FILES = 5_000
export const LOCAL_BOT_TEMPLATE_FOLDER = /^(?=.{1,64}$)[a-z0-9]+(?:-[a-z0-9]+)*$/

const PartId = lazyZodSchema(() => z.string().regex(/^[a-z0-9-]{1,32}$/))
const Text = lazyZodSchema(() => z.string().min(1).max(20_000))

const Schedule = lazyZodSchema(() =>
  z
    .object({
      id: PartId,
      when: z.string().min(1).max(200),
      what: z.string().min(1).max(200),
      rrule: z.string().min(1).max(512),
      prompt: Text
    })
    .strict()
)

const Event = lazyZodSchema(() =>
  z
    .object({
      id: PartId,
      name: z.string().min(1).max(200),
      source: z.string().min(1).max(32),
      event: z.string().min(1).max(64),
      prompt: Text
    })
    .strict()
    .superRefine((event, context) => {
      if (
        !Object.hasOwn(AUTOMATION_EVENT_KINDS, event.source) ||
        !automationEventKind(event.source, event.event)
      ) {
        context.addIssue({
          code: 'custom',
          path: ['event'],
          message: 'Unknown event for its source'
        })
      }
    })
)

export const LocalBotTemplateManifestSchema = lazyZodSchema(() =>
  z
    .object({
      schemaVersion: z.literal(LOCAL_BOT_TEMPLATE_SCHEMA_VERSION),
      name: z.string().trim().min(1).max(BOT_NAME_MAX_LENGTH),
      category: z.enum(BOT_TEMPLATE_CATEGORIES),
      line: z.string().trim().min(1).max(300),
      firstChat: z.string().trim().min(1).max(1000),
      mascot: z.enum(BOT_MASCOT_IDS),
      watches: z.string().trim().min(1).max(300),
      does: z.string().trim().min(1).max(500),
      reports: z.string().trim().min(1).max(200),
      connectors: z.array(z.enum(BOT_PACKAGE_CONNECTORS)).max(8),
      schedules: z.array(Schedule).max(32),
      events: z.array(Event).max(32),
      skills: z
        .array(z.string().min(1).max(64))
        .max(BOT_TEMPLATE_SKILLS_MAX)
        .refine(
          (skills) =>
            skills.every((skill) => {
              try {
                validateSkillPackageName(skill)
                return true
              } catch {
                return false
              }
            }),
          'Skill names use lowercase letters, digits and dashes'
        )
        .refine((skills) => new Set(skills).size === skills.length, 'Duplicate skill names'),
      needsSetup: z.string().trim().min(1).max(2000).optional(),
      example: z.tuple([z.string().max(300), z.string().max(300)]).optional()
    })
    .strict()
    // Why: the identity box is read-only here, so an over-limit one could never be fixed.
    .superRefine((manifest, context) => {
      if (proposalIdentity(manifest).length > BOT_PURPOSE_MAX_LENGTH) {
        context.addIssue({
          code: 'custom',
          message: 'Watches, does and reports are too long together'
        })
      }
    })
)

export type LocalBotTemplateManifest = z.infer<typeof LocalBotTemplateManifestSchema>

export function localBotTemplateView(
  folder: string,
  manifest: LocalBotTemplateManifest
): BotTemplateView {
  const { schemaVersion: _schemaVersion, ...rest } = manifest
  return {
    ...rest,
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the manifest schema rejected any source/event pair not in AUTOMATION_EVENT_KINDS.
    events: rest.events as BotTemplateEvent[],
    id: folder,
    skills: [...manifest.skills],
    source: 'local'
  }
}

export type BotTemplateCatalog = {
  templates: BotTemplateView[]
  errors: { folder: string; message: string }[]
  warnings: { folder: string; message: string }[]
  root: string
}
