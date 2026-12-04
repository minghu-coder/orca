import { join } from 'node:path'
import {
  LOCAL_BOT_TEMPLATE_MAX_SOUL_BYTES,
  LOCAL_BOT_TEMPLATE_SOUL
} from '../../../shared/bots/local-bot-template'
import type { BotTemplateView } from '../../../shared/bots/bot-templates'
import type { BotPackageApply } from '../bot-package-apply'
import { readLocalTemplateTextFile, walkLocalTemplateSkillFiles } from './local-bot-template-files'

export async function localTemplatePackage(
  dir: string,
  view: BotTemplateView,
  keptSkills: readonly string[]
): Promise<BotPackageApply> {
  const wanted = new Set(keptSkills)
  for (const skill of wanted) {
    if (!view.skills.includes(skill)) {
      throw new Error(`Unknown template skill: ${skill}`)
    }
  }
  const soul = await readLocalTemplateTextFile(
    join(dir, LOCAL_BOT_TEMPLATE_SOUL),
    LOCAL_BOT_TEMPLATE_MAX_SOUL_BYTES
  )
  const files: { to: string; text: string }[] = [{ to: 'SOUL.md', text: soul }]
  for (const skill of view.skills) {
    if (!wanted.has(skill)) {
      continue
    }
    for (const file of await walkLocalTemplateSkillFiles(join(dir, 'skills', skill))) {
      files.push({ to: `skills/${skill}/${file.path}`, text: file.text })
    }
  }
  return {
    files,
    tools: [],
    schedules: view.schedules.map((schedule) => ({
      name: `${view.name}: ${schedule.what}`,
      prompt: schedule.prompt,
      rrule: schedule.rrule
    })),
    setup: {
      template: view.name,
      firstSteps: view.firstChat,
      connectors: [...view.connectors],
      toolsToSignIn: [],
      schedulesOff: view.schedules.map((schedule) => `${view.name}: ${schedule.what}`),
      eventsSuggested: view.events.map(({ name, source, event, prompt }) => ({
        name,
        source,
        event,
        prompt
      })),
      ...(view.needsSetup ? { sharerNote: view.needsSetup } : {})
    }
  }
}
