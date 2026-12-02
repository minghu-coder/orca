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
import { exportBotsDirectory, type BotDirectoryExportResponse } from './bot-directory-rpc'

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error)

async function exportToFolder(
  dir: string,
  options: { includeGenerated: boolean; strict: boolean },
  onBusy: (busy: boolean) => void,
  onError: (message: string | null) => void,
  onResponse: (response: BotDirectoryExportResponse | null) => void
): Promise<void> {
  onBusy(true)
  onError(null)
  try {
    onResponse(await exportBotsDirectory(LOCAL_EXECUTION_HOST_ID, dir, undefined, options))
  } catch (caught) {
    onResponse(null)
    onError(messageOf(caught))
  } finally {
    onBusy(false)
  }
}

/** Exports every bot's folder and automations to a folder the owner picks. Local host only. */
export function BotDirectoryExportDialog(): React.JSX.Element {
  const t = useTranslate()
  const close = useAppStore((state) => state.closeModal)
  const [dir, setDir] = useState<string | null>(null)
  const [includeGenerated, setIncludeGenerated] = useState(false)
  const [strict, setStrict] = useState(false)
  const [busy, setBusy] = useState(false)
  const [response, setResponse] = useState<BotDirectoryExportResponse | null>(null)
  const [error, setError] = useState<string | null>(null)

  const pick = async (): Promise<void> => {
    try {
      const picked = await window.api.repos.pickFolder()
      if (picked) {
        setDir(picked)
        setResponse(null)
        setError(null)
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught))
    }
  }

  const run = (): void => {
    if (!dir) {
      return
    }
    void exportToFolder(dir, { includeGenerated, strict }, setBusy, setError, setResponse)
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
          {response ? (
            <div className="space-y-2">
              <p className="text-muted-foreground">
                {t('bots.directory.export.done', 'Exported {{count}} bots to {{dir}}', {
                  count: response.exported.length,
                  dir
                })}
              </p>
              {response.failed.length ? (
                <section className="space-y-1">
                  <p className="font-medium text-destructive">
                    {t('bots.directory.export.failed', 'Could not export')}
                  </p>
                  <ul className="list-disc space-y-0.5 pl-4 text-muted-foreground">
                    {response.failed.map((entry) => (
                      <li key={entry.botId}>{`${entry.name}: ${entry.error}`}</li>
                    ))}
                  </ul>
                </section>
              ) : null}
              {response.stale.length ? (
                <section className="space-y-1">
                  <p className="font-medium">
                    {t('bots.directory.export.stale', 'Not in this export')}
                  </p>
                  <ul className="list-disc space-y-0.5 pl-4 text-muted-foreground">
                    {response.stale.map((folder) => (
                      <li key={folder}>{folder}</li>
                    ))}
                  </ul>
                </section>
              ) : null}
              {response.warnings.length ? (
                <section className="space-y-1">
                  <p className="font-medium">{t('bots.directory.export.warnings', 'Warnings')}</p>
                  <ul className="list-disc space-y-0.5 pl-4 text-muted-foreground">
                    {response.warnings.map((warning) => (
                      <li key={warning}>{warning}</li>
                    ))}
                  </ul>
                </section>
              ) : null}
            </div>
          ) : null}
          {error ? (
            <p role="alert" className="text-destructive">
              {error}
            </p>
          ) : null}
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={close}>
            {t('common.close', 'Close')}
          </Button>
          <Button type="button" disabled={!dir || busy} onClick={run}>
            {t('bots.directory.export.run', 'Export')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
