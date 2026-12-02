// `orca bot export` and `orca bot import dir`: moving every bot, or some, to a folder and back.
import {
  getOptionalStringFlag,
  getRepeatedStringFlag,
  getRequiredStringFlag
} from '../arguments/flags'
import type { CommandHandler } from '../dispatch/dispatch'
import { RuntimeClientError } from '../runtime/connection/types'
import { printResult } from '../output/command-result-output'
import type { BotDirectoryDecision, BotDirectoryRow } from '../../shared/bots/bot-directory-plan'
import { callBots, type BotsListResult } from './bot'

/** Mirrors BotDirectoryExportResult; the CLI keeps its own copy so it doesn't import the main graph. */
type ExportResult = {
  manifestPath: string
  exported: { botId: string; folder: string; files: number; warnings: string[] }[]
  failed: { botId: string; name: string; error: string }[]
  stale: string[]
  warnings: string[]
}

/** Mirrors BotDirectoryApplyResult. */
type ApplyResult = {
  created: { rowId: string; botId: string }[]
  updated: { rowId: string; botId: string }[]
  skipped: string[]
  failed: { rowId: string; error: string }[]
  warnings: { rowId: string; message: string }[]
  needsAttention: { rowId: string; kind: string; name: string }[]
}

type DirectoryScanResult = {
  planId: string
  expiresAt: number
  exportedAt?: string
  rows: BotDirectoryRow[]
  warnings: string[]
}

type ConflictAction = 'skip' | 'create' | 'update'

function conflictAction(value: string): ConflictAction {
  if (value === 'skip' || value === 'create' || value === 'update') {
    return value
  }
  throw new RuntimeClientError('invalid_argument', '--on-conflict must be skip, create or update.')
}

export const BOT_DIRECTORY_HANDLERS: Record<string, CommandHandler> = {
  'bot export': async ({ client, flags, json }) => {
    const dir = getRequiredStringFlag(flags, 'dir')
    const selected = getRepeatedStringFlag(flags, 'bot')
    let botIds: string[] | undefined
    if (selected.length > 0) {
      const { result } = await callBots<BotsListResult>(client, 'bots.list')
      const wanted = new Set(selected.map((value) => value.toLowerCase()))
      botIds = result.bots
        .filter(
          (bot) =>
            wanted.has(bot.id.toLowerCase()) ||
            wanted.has(bot.name.toLowerCase()) ||
            wanted.has(bot.folder.toLowerCase())
        )
        .map((bot) => bot.id)
      if (botIds.length === 0) {
        throw new RuntimeClientError('invalid_argument', 'No bot matches --bot.')
      }
    }
    const response = await callBots<ExportResult>(client, 'bots.directory.export', {
      dir,
      ...(botIds ? { botIds } : {}),
      ...(flags.has('include-generated') ? { includeGenerated: true } : {}),
      ...(flags.has('strict') ? { strict: true } : {}),
      ...(flags.has('force') ? { force: true } : {}),
      ...(flags.has('prune') ? { prune: true } : {})
    })
    printResult(response, json, (value) => {
      const lines = [
        `Exported ${value.exported.length} bot${value.exported.length === 1 ? '' : 's'} to ${value.manifestPath}`,
        ...value.exported.map((entry) => `  ${entry.folder}  ${entry.files} files`),
        ...value.failed.map((entry) => `  failed: ${entry.name} — ${entry.error}`),
        ...value.stale.map((folder) => `  stale: ${folder}`),
        ...value.warnings.map((warning) => `  warning: ${warning}`)
      ]
      return lines.join('\n')
    })
  },
  'bot import dir': async ({ client, flags, json }) => {
    const dir = getRequiredStringFlag(flags, 'path')
    const selected = getRepeatedStringFlag(flags, 'bot')
    const onConflict = conflictAction(getOptionalStringFlag(flags, 'on-conflict') ?? 'skip')
    const { result: scanned } = await callBots<DirectoryScanResult>(
      client,
      'bots.directory.import.scan',
      {
        dir,
        ...(selected.length > 0 ? { botFilter: selected } : {})
      }
    )
    const decisions: BotDirectoryDecision[] = scanned.rows.flatMap((row) => {
      if (row.status === 'create') {
        return [{ rowId: row.rowId, action: 'create' as const }]
      }
      if (row.status === 'update') {
        return [
          {
            rowId: row.rowId,
            action: 'update' as const,
            ...(flags.has('prune') ? { prune: true } : {})
          }
        ]
      }
      if (row.status === 'conflict' && onConflict !== 'skip') {
        return [
          {
            rowId: row.rowId,
            action: onConflict,
            ...(onConflict === 'update' && flags.has('prune') ? { prune: true } : {})
          }
        ]
      }
      return []
    })
    const plan = [
      ...scanned.rows.flatMap((row) => [
        `${row.status.padEnd(8)} ${row.rowId}  files:${row.changes.files.length} automations:${row.changes.automations.length}${row.error ? `  ${row.error}` : ''}`,
        ...row.warnings.map((warning) => `  warning: ${warning}`)
      ]),
      ...scanned.warnings.map((warning) => `warning: ${warning}`)
    ].join('\n')
    if (flags.has('dry-run')) {
      console.log(
        json
          ? JSON.stringify(
              {
                planId: scanned.planId,
                expiresAt: scanned.expiresAt,
                ...(scanned.exportedAt ? { exportedAt: scanned.exportedAt } : {}),
                // Row file text can hold secrets; the plan names counts only.
                rows: scanned.rows.map((row) => ({
                  rowId: row.rowId,
                  name: row.name,
                  status: row.status,
                  files: row.changes.files.length,
                  automations: row.changes.automations.length,
                  ...(row.error ? { error: row.error } : {}),
                  warnings: row.warnings
                })),
                warnings: scanned.warnings
              },
              null,
              2
            )
          : plan
      )
      return
    }
    const response = await callBots<ApplyResult>(client, 'bots.directory.import.apply', {
      planId: scanned.planId,
      decisions
    })
    printResult(response, json, (value) =>
      [
        `Created ${value.created.length}, updated ${value.updated.length}, skipped ${value.skipped.length}.`,
        ...value.failed.map((entry) => `  failed: ${entry.rowId} — ${entry.error}`),
        ...value.needsAttention.map((entry) => `  needs attention: ${entry.rowId} — ${entry.name}`),
        ...value.warnings.map((entry) => `  warning: ${entry.rowId} — ${entry.message}`),
        ...scanned.rows.flatMap((row) =>
          row.warnings.map((warning) => `  warning: ${row.rowId} — ${warning}`)
        )
      ].join('\n')
    )
  }
}
