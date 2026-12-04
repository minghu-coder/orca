// Exporting bots to a folder and importing them back: what the owner names, and the plan they approve.
import * as z from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import { requiredString } from './rpc-param-primitives'

export const BotDirectoryExport = lazyZodSchema(() =>
  z.object({
    dir: requiredString('Missing folder'),
    botIds: z.array(z.string().min(1).max(128)).max(1_000).optional(),
    includeGenerated: z.boolean().optional(),
    strict: z.boolean().optional(),
    force: z.boolean().optional(),
    prune: z.boolean().optional()
  })
)

export const BotDirectoryImportScan = lazyZodSchema(() =>
  z.object({
    dir: requiredString('Missing folder'),
    botFilter: z.array(z.string().min(1).max(200)).max(1_000).optional()
  })
)

export const BotDirectoryImportApply = lazyZodSchema(() =>
  z.object({
    planId: requiredString('Missing plan'),
    decisions: z
      .array(
        z.object({
          rowId: requiredString('Missing row'),
          action: z.enum(['create', 'update', 'skip']),
          prune: z.boolean().optional()
        })
      )
      .max(1_000)
  })
)
