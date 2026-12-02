import { botHostTarget } from '@/lib/bot-hosts'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import type {
  BotDirectoryDecision,
  BotDirectoryRow
} from '../../../../../shared/bots/bot-directory-plan'
import type { ExecutionHostId } from '../../../../../shared/execution-host/execution-host'

export type BotDirectoryExportResponse = {
  manifestPath: string
  exported: { botId: string; folder: string; files: number; warnings: string[] }[]
  failed: { botId: string; name: string; error: string }[]
  stale: string[]
  warnings: string[]
}

export type BotDirectoryScanResponse = {
  planId: string
  expiresAt: number
  exportedAt?: string
  rows: BotDirectoryRow[]
  warnings: string[]
}

export type BotDirectoryApplyResponse = {
  created: { rowId: string; botId: string }[]
  updated: { rowId: string; botId: string }[]
  skipped: string[]
  failed: { rowId: string; error: string }[]
  warnings: { rowId: string; message: string }[]
  needsAttention: { rowId: string; kind: string; name: string }[]
}

export async function exportBotsDirectory(
  hostId: ExecutionHostId,
  dir: string,
  botIds: string[] | undefined,
  options: { includeGenerated?: boolean; strict?: boolean; force?: boolean; prune?: boolean }
): Promise<BotDirectoryExportResponse> {
  return callRuntimeRpc<BotDirectoryExportResponse>(
    botHostTarget(hostId),
    'bots.directory.export',
    {
      dir,
      ...(botIds ? { botIds } : {}),
      ...options
    }
  )
}

export async function scanBotsDirectory(
  hostId: ExecutionHostId,
  dir: string
): Promise<BotDirectoryScanResponse> {
  return callRuntimeRpc<BotDirectoryScanResponse>(
    botHostTarget(hostId),
    'bots.directory.import.scan',
    {
      dir
    }
  )
}

export async function applyBotsDirectory(
  hostId: ExecutionHostId,
  planId: string,
  decisions: BotDirectoryDecision[]
): Promise<BotDirectoryApplyResponse> {
  return callRuntimeRpc<BotDirectoryApplyResponse>(
    botHostTarget(hostId),
    'bots.directory.import.apply',
    {
      planId,
      decisions
    }
  )
}
