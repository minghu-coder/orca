import React, { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../../shared/execution-host/execution-host'
import { exportBotsDirectory } from './bot-directory-rpc'

/** Exports every bot's folder and automations to a folder the owner picks. Local host only. */
export function BotDirectoryExportDialog(): React.JSX.Element {
  const t = useTranslate()
  const close = useAppStore((state) => state.closeModal)
  const [dir, setDir] = useState<string | null>(null)
  const [includeGenerated, setIncludeGenerated] = useState(false)
  const [strict, setStrict] = useState(false)
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<string | null>(null)

  const pick = async (): Promise<void> => {
    try {
      const picked = await window.api.repos.pickFolder()
      if (picked) {
        setDir(picked)
      }
    } catch (error) {
      setResult(error instanceof Error ? error.message : String(error))
    }
  }

  const run = async (): Promise<void> => {
    if (!dir) {
      return
    }
    setBusy(true)
    try {
      const response = await exportBotsDirectory(LOCAL_EXECUTION_HOST_ID, dir, undefined, {
        includeGenerated,
        strict
      })
      setResult(
        t('bots.directory.export.done', 'Exported {{count}} bots to {{dir}}', {
          count: response.exported.length,
          dir
        })
      )
    } catch (error) {
      setResult(error instanceof Error ? error.message : String(error))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next) {
          close()
        }
      }}
    >
      <DialogContent size="confirm" showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>{t('bots.directory.export.title', 'Export bots to a folder')}</DialogTitle>
        </DialogHeader>
        <div className="space-y-3 text-[13px]">
          <Button
            type="button"
            variant="outline"
            className="max-w-full justify-start"
            title={dir ?? undefined}
            onClick={() => void pick()}
            disabled={busy}
          >
            <span className="truncate">
              {dir ?? t('bots.directory.chooseFolder', 'Choose folder…')}
            </span>
          </Button>
          <label className="flex cursor-pointer items-center gap-2">
            <Checkbox
              checked={includeGenerated}
              onCheckedChange={(checked) => setIncludeGenerated(checked === true)}
            />
            {t(
              'bots.directory.export.includeGenerated',
              'Include generated files (AGENTS.md, CLAUDE.md, import/)'
            )}
          </label>
          <label className="flex cursor-pointer items-center gap-2">
            <Checkbox checked={strict} onCheckedChange={(checked) => setStrict(checked === true)} />
            {t(
              'bots.directory.export.strict',
              'Fail a bot whose files look like they hold a secret'
            )}
          </label>
          {result ? <p className="text-muted-foreground">{result}</p> : null}
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={close}>
            {t('common.close', 'Close')}
          </Button>
          <Button type="button" disabled={!dir || busy} onClick={() => void run()}>
            {t('bots.directory.export.run', 'Export')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
