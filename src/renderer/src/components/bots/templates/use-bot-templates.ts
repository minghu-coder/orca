import { useEffect, useState } from 'react'
import { botHostTarget } from '@/lib/bot-hosts'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { BOT_TEMPLATES, builtinBotTemplateView } from '../../../../../shared/bots/bot-templates'
import type { BotTemplateCatalog } from '../../../../../shared/bots/local-bot-template'
import type { ExecutionHostId } from '../../../../../shared/execution-host/execution-host'

export type BotTemplatesRead =
  | { status: 'loading' }
  | { status: 'ready'; catalog: BotTemplateCatalog; fallback: boolean }

// Why: an older host has no bots.templates.list, so its templates are the ones built into this build.
const builtInCatalog = (): BotTemplateCatalog => ({
  templates: BOT_TEMPLATES.map(builtinBotTemplateView),
  errors: [],
  warnings: [],
  root: ''
})

export function useBotTemplates(enabled: boolean, hostId: ExecutionHostId): BotTemplatesRead {
  const [read, setRead] = useState<BotTemplatesRead>({ status: 'loading' })
  useEffect(() => {
    if (!enabled) {
      return
    }
    let live = true
    setRead({ status: 'loading' })
    callRuntimeRpc<BotTemplateCatalog>(botHostTarget(hostId), 'bots.templates.list', {}).then(
      (catalog) => live && setRead({ status: 'ready', catalog, fallback: false }),
      () => live && setRead({ status: 'ready', catalog: builtInCatalog(), fallback: true })
    )
    return () => {
      live = false
    }
  }, [enabled, hostId])
  return read
}
