// Create from a template: the bot is made from the owner's reviewed seed (SOUL.md), then gets the
// template's package: local first, else this host's built-in catalog. Either way only the skills the
// owner kept, with schedules turned off and a setup note offering its events and connectors.
import type { Bot } from '../../shared/bot-types'
import { BOT_OWN_SKILLS_FOLDER } from '../../shared/bots/bot-package'
import {
  botTemplate,
  type BotTemplate,
  type BotTemplateView
} from '../../shared/bots/bot-templates'
import type { BotCreateParams } from '../../shared/rpc-contract/bots-params'
import type { BotController, BotOrigin } from './bot-controller'
import {
  applyBotPackage,
  type BotPackageApply,
  type BotPackageApplyDeps
} from './bot-package-apply'
import { BOT_TEMPLATE_SKILL_TEXT } from './bot-template-skill-text'
import { localTemplatePackage } from './templates/local-bot-template-package'

export type BotTemplateCreateParams = BotCreateParams & {
  fromTemplate: NonNullable<BotCreateParams['fromTemplate']>
}

export type BotTemplateCreationDeps = BotPackageApplyDeps & {
  /** Local template by id, read at create time; null when the id is built-in or unknown. */
  loadLocalTemplate?: (id: string) => Promise<{ dir: string; view: BotTemplateView } | null>
  /** Tests may replace the package application; production uses applyBotPackage. */
  applyPackage?: (bot: Bot, pkg: BotPackageApply) => Promise<Bot>
}

export type BotTemplateCreateDeps = BotTemplateCreationDeps & {
  bots: Pick<BotController, 'create' | 'delete'>
}

export function templatePackage(
  template: BotTemplate,
  keptSkills: readonly string[]
): BotPackageApply {
  const kept = new Set(keptSkills)
  return {
    files: template.skills
      .filter((skill) => kept.has(skill))
      .map((skill) => ({
        to: `${BOT_OWN_SKILLS_FOLDER}/${skill}/SKILL.md`,
        text: BOT_TEMPLATE_SKILL_TEXT[skill]
      })),
    tools: [],
    schedules: template.schedules.map((schedule) => ({
      name: `${template.name}: ${schedule.what}`,
      prompt: schedule.prompt,
      rrule: schedule.rrule
    })),
    setup: {
      template: template.name,
      firstSteps: template.firstChat,
      connectors: [...template.connectors],
      toolsToSignIn: [],
      schedulesOff: template.schedules.map((schedule) => `${template.name}: ${schedule.what}`),
      eventsSuggested: template.events.map(({ name, source, event, prompt }) => ({
        name,
        source,
        event,
        prompt
      })),
      ...(template.needsSetup ? { sharerNote: template.needsSetup } : {})
    }
  }
}

/** How a template makes a bot: its create params and origin, then its package once the bot exists. A
 *  local template wins over a built-in of the same id; one this host doesn't have makes the bot from
 *  its seed alone. */
export function botTemplateCreation(
  deps: BotTemplateCreationDeps,
  input: BotTemplateCreateParams
): { params: BotCreateParams; origin?: BotOrigin; finish: (bot: Bot) => Promise<Bot> } {
  const { fromTemplate, ...params } = input
  const agent = params.agent ?? 'claude'
  const apply = (bot: Bot, pkg: BotPackageApply) =>
    deps.applyPackage ? deps.applyPackage(bot, pkg) : applyBotPackage(deps, bot, pkg)
  return {
    params: { ...params, agent },
    origin: { templateId: fromTemplate.id },
    finish: async (bot) => {
      let local: { dir: string; view: BotTemplateView } | null = null
      try {
        local = deps.loadLocalTemplate ? await deps.loadLocalTemplate(fromTemplate.id) : null
        if (local) {
          return await apply(
            bot,
            await localTemplatePackage(local.dir, local.view, fromTemplate.skills)
          )
        }
      } catch (error) {
        // A local template that fails before the package applies would leave a seed-only bot behind.
        await deps.bots.delete({ botId: bot.id, deleteFolder: true }).catch(() => undefined)
        throw error
      }
      const template = botTemplate(fromTemplate.id)
      return template ? apply(bot, templatePackage(template, fromTemplate.skills)) : bot
    }
  }
}

export async function createBotFromTemplate(
  deps: BotTemplateCreateDeps,
  input: BotTemplateCreateParams
): Promise<Bot> {
  const made = botTemplateCreation(deps, input)
  return made.finish(await deps.bots.create(made.params, made.origin))
}
