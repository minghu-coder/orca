// Exporting bots to a folder, and importing them back: scan builds a short-lived plan, apply runs it.
import { randomUUID } from 'node:crypto'
import { getAppEnvironment } from '../../../../shared/app-lifecycle/app-environment'
import {
  BotDirectoryExport,
  BotDirectoryImportApply,
  BotDirectoryImportScan
} from '../../../../shared/rpc-contract/bots-directory-params'
import { botDirectorySnapshot } from '../../../../shared/bots/bot-directory-format'
import type { BotDirectoryRow } from '../../../../shared/bots/bot-directory-plan'
import { exportBotDirectory } from '../../../bots/directory/bot-directory-export'
import { scanBotDirectory } from '../../../bots/directory/bot-directory-scan'
import { applyBotDirectoryPlan } from '../../../bots/directory/bot-directory-apply'
import { botsRootFolder, localBotHomeFilesystem } from '../../../bots/bot-home'
import { runtimeBotChats } from '../../../bots/bot-chat-session'
import type { OrcaRuntimeService } from '../../orca-runtime'
import { defineMethod, InvalidArgumentError } from '../core'
import { ownerOnly } from './bots-caller-gates'

type StoredPlan = {
  expiresAt: number
  rows: BotDirectoryRow[]
  exportedAt?: string
}

const PLANS = new Map<string, StoredPlan>()
const PLAN_TTL_MS = 10 * 60_000
const MAX_STORED_PLANS = 32

// A stored plan keeps a scan's rows, file text included, so expired plans must not linger.
function sweepPlans(now: number): void {
  for (const [planId, plan] of PLANS) {
    if (plan.expiresAt <= now) {
      PLANS.delete(planId)
    }
  }
  while (PLANS.size > MAX_STORED_PLANS) {
    const oldest = [...PLANS].sort((a, b) => a[1].expiresAt - b[1].expiresAt)[0]
    if (!oldest) {
      break
    }
    PLANS.delete(oldest[0])
  }
}

function storedPlan(planId: string): StoredPlan {
  const plan = PLANS.get(planId)
  if (!plan || plan.expiresAt < Date.now()) {
    PLANS.delete(planId)
    throw new InvalidArgumentError('This import plan expired. Scan the folder again.')
  }
  return plan
}

function automationsOf(runtime: OrcaRuntimeService, botId: string) {
  return runtime
    .listAutomationsForScope()
    .automations.filter((automation) => automation.bot?.botId === botId)
}

// Scan diffs against export-shaped automations, so reuse the export conversion.
function directoryAutomationsOf(runtime: OrcaRuntimeService, botId: string) {
  const bot = runtime.bots.list().find((candidate) => candidate.id === botId)
  return bot ? botDirectorySnapshot(bot, automationsOf(runtime, botId), []).automations : []
}

export const BOT_DIRECTORY_METHODS = [
  defineMethod({
    name: 'bots.directory.export',
    permission: 'workspace',
    params: BotDirectoryExport,
    handler: async (params, context) => {
      ownerOnly(context, 'Only your owner exports bots.')
      context.runtime.bots.assertEnabled()
      const bots = context.runtime.bots.list()
      const chosen = params.botIds ? bots.filter((bot) => params.botIds?.includes(bot.id)) : bots
      return exportBotDirectory({
        dir: params.dir,
        bots: chosen,
        botsRoot: botsRootFolder(),
        automationsFor: (botId) => automationsOf(context.runtime, botId),
        orcaVersion: getAppEnvironment().getVersion(),
        now: Date.now(),
        ...(params.includeGenerated ? { includeGenerated: true } : {}),
        ...(params.strict ? { strict: true } : {}),
        ...(params.force ? { force: true } : {}),
        ...(params.prune ? { prune: true } : {}),
        isFiltered: params.botIds !== undefined
      })
    }
  }),
  defineMethod({
    name: 'bots.directory.import.scan',
    permission: 'workspace',
    params: BotDirectoryImportScan,
    handler: async (params, context) => {
      ownerOnly(context, 'Only your owner imports bots.')
      context.runtime.bots.assertEnabled()
      sweepPlans(Date.now())
      const scanned = await scanBotDirectory({
        dir: params.dir,
        bots: context.runtime.bots.list(),
        botsRoot: botsRootFolder(),
        automationsFor: (botId) => directoryAutomationsOf(context.runtime, botId)
      })
      const filter = params.botFilter?.map((value) => value.toLowerCase())
      const rows = filter?.length
        ? scanned.rows.filter((row) =>
            filter.some(
              (value) =>
                value === row.rowId ||
                value === row.name.toLowerCase() ||
                value === row.snapshot?.sourceId
            )
          )
        : scanned.rows
      const planId = randomUUID()
      const expiresAt = Date.now() + PLAN_TTL_MS
      PLANS.set(planId, { expiresAt, rows, exportedAt: scanned.exportedAt })
      sweepPlans(Date.now())
      return {
        planId,
        expiresAt,
        exportedAt: scanned.exportedAt,
        rows,
        warnings: scanned.warnings
      }
    }
  }),
  defineMethod({
    name: 'bots.directory.import.apply',
    permission: 'workspace',
    params: BotDirectoryImportApply,
    handler: async (params, context) => {
      ownerOnly(context, 'Only your owner imports bots.')
      context.runtime.bots.assertEnabled()
      sweepPlans(Date.now())
      const plan = storedPlan(params.planId)
      PLANS.delete(params.planId)
      const chats = runtimeBotChats(context.runtime)
      return applyBotDirectoryPlan(
        {
          bots: context.runtime.bots,
          botsList: () => context.runtime.bots.list(),
          filesystem: localBotHomeFilesystem,
          botsRoot: botsRootFolder(),
          createAutomation: (input) => context.runtime.createAutomation(input),
          updateAutomation: (id, updates) => context.runtime.updateAutomation(id, updates),
          deleteAutomation: (id) => context.runtime.deleteAutomation(id),
          automationsFor: (botId) => automationsOf(context.runtime, botId),
          sendFirstTurn: (bot, text) => {
            void chats.sendToChat(bot.id, text, 'bot-created').catch(() => undefined)
          },
          now: Date.now(),
          exportedAt: plan.exportedAt
        },
        plan.rows,
        params.decisions
      )
    }
  })
]
