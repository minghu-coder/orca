import type { AutomationEventTrigger } from '../../../shared/automation-event-triggers'
import type { AutomationBotResultsTo } from '../../../shared/automation-bot-target'

export type BotDirectoryAutomationUpdate = {
  name?: string
  prompt?: string
  on?: AutomationEventTrigger[]
  rrule?: string
  dtstart?: number
  timezone?: string
  timezoneExplicit?: boolean
  enabled?: boolean
  bot?: { botId: string; runsIn: 'new' | 'chat'; resultsTo: AutomationBotResultsTo }
}
