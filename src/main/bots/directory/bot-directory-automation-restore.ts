// Turning an exported automation's target and triggers back into this host's: the parts that need no
// live bot record.
import { randomUUID } from 'node:crypto'
import type { Automation } from '../../../shared/automations/automation-definition'
import type { AutomationBotResultsTo } from '../../../shared/automation-bot-target'
import type { AutomationEventTrigger } from '../../../shared/automation-event-triggers'
import type { BotDirectoryAutomation } from '../../../shared/bots/bot-directory-format'

export function resultsToOf(
  item: BotDirectoryAutomation,
  existing?: Automation
): { resultsTo: AutomationBotResultsTo; needsPick: boolean } {
  const target = item.resultsTo
  if (target === 'chat' || target === 'none') {
    return { resultsTo: target, needsPick: false }
  }
  if (target === 'thread') {
    const restorable =
      item.runsIn === 'new' &&
      (item.on ?? []).length > 0 &&
      (item.on ?? []).every((trigger) => !['webhook', 'gmail', 'calendar'].includes(trigger.source))
    return restorable
      ? { resultsTo: 'thread', needsPick: false }
      : { resultsTo: 'chat', needsPick: true }
  }
  const same = existing?.bot?.resultsTo
  if (same && typeof same === 'object' && 'channel' in same && target.kind === 'slack-channel') {
    return { resultsTo: same, needsPick: false }
  }
  if (same && typeof same === 'object' && 'linearIssue' in same && target.kind === 'linear-issue') {
    return { resultsTo: same, needsPick: false }
  }
  return { resultsTo: 'chat', needsPick: true }
}

// Cloud rule ids are meaningless here; each host rebuilds them, and several need distinct ones.
export const restoredTriggers = (item: BotDirectoryAutomation): AutomationEventTrigger[] =>
  (item.on ?? []).map((trigger) =>
    trigger.source === 'webhook' ? { ...trigger, id: '', rev: 0 } : { ...trigger, id: randomUUID() }
  )

// The export marks the stored EVENT_ONLY_SCHEDULE dtstart; range equality alone also matched midnight.
export const isEventOnly = (
  item: BotDirectoryAutomation,
  resultsTo: AutomationBotResultsTo
): boolean => item.eventOnly === true || (item.eventOnly === undefined && resultsTo === 'thread')
