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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store'
import type { BotDirectoryRow } from '../../../../../shared/bots/bot-directory-plan'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../../shared/execution-host/execution-host'
import { applyBotsDirectory, scanBotsDirectory } from './bot-directory-rpc'

type Choice = 'create' | 'update' | 'skip'

function defaultChoice(row: BotDirectoryRow): Choice {
  // Conflicts and invalid rows wait for the owner instead of overwriting.
  return row.status === 'create' ? 'create' : row.status === 'update' ? 'update' : 'skip'
}

/** Scans a folder into a plan, lets the owner choose per bot, then applies it. Local host only. */
export function BotDirectoryImportDialog(): React.JSX.Element {
  const t = useTranslate()
  const close = useAppStore((state) => state.closeModal)
  const [scan, setScan] = useState<{ planId: string; rows: BotDirectoryRow[] } | null>(null)
  const [choices, setChoices] = useState<Record<string, Choice>>({})
  const [prune, setPrune] = useState(false)
  const [busy, setBusy] = useState(false)
  const [summary, setSummary] = useState<string | null>(null)

  const pick = async (): Promise<void> => {
    try {
      const dir = await window.api.repos.pickFolder()
      if (!dir) {
        return
      }
      setBusy(true)
      setSummary(null)
      const scanned = await scanBotsDirectory(LOCAL_EXECUTION_HOST_ID, dir)
      setScan(scanned)
      setChoices(Object.fromEntries(scanned.rows.map((row) => [row.rowId, defaultChoice(row)])))
    } catch (error) {
      setSummary(error instanceof Error ? error.message : String(error))
    } finally {
      setBusy(false)
    }
  }

  const run = async (): Promise<void> => {
    if (!scan) {
      return
    }
    setBusy(true)
    try {
      const result = await applyBotsDirectory(
        LOCAL_EXECUTION_HOST_ID,
        scan.planId,
        Object.entries(choices).map(([rowId, action]) => ({
          rowId,
          action,
          ...(action === 'update' && prune ? { prune: true } : {})
        }))
      )
      setSummary(
        t(
          'bots.directory.import.done',
          'Created {{created}}, updated {{updated}}, skipped {{skipped}}',
          {
            created: result.created.length,
            updated: result.updated.length,
            skipped: result.skipped.length
          }
        )
      )
      setScan(null)
    } catch (error) {
      setSummary(error instanceof Error ? error.message : String(error))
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
      <DialogContent className="sm:max-w-2xl" scrollable showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>{t('bots.directory.import.title', 'Import bots from a folder')}</DialogTitle>
        </DialogHeader>
        <div className="space-y-3 text-[13px]">
          <Button type="button" variant="outline" onClick={() => void pick()} disabled={busy}>
            {t('bots.directory.chooseFolder', 'Choose folder…')}
          </Button>
          {scan ? (
            <>
              <div className="max-h-80 overflow-y-auto scrollbar-sleek rounded-lg border border-border">
                {scan.rows.map((row) => (
                  <div
                    key={row.rowId}
                    className="flex items-center gap-3 border-b border-border px-3 py-2 last:border-b-0"
                  >
                    <Checkbox
                      aria-label={row.name}
                      checked={choices[row.rowId] !== 'skip'}
                      onCheckedChange={(checked) =>
                        setChoices((current) => ({
                          ...current,
                          [row.rowId]:
                            checked === true
                              ? row.status === 'create'
                                ? 'create'
                                : 'update'
                              : 'skip'
                        }))
                      }
                    />
                    <div className="min-w-0 flex-1">
                      <div className="truncate" title={row.name}>
                        {row.name}
                      </div>
                      <div className="text-muted-foreground">
                        {t(
                          'bots.directory.rowSummary',
                          '{{status}} · {{files}} files · {{automations}} automations',
                          {
                            status: row.status,
                            files: row.changes.files.length,
                            automations: row.changes.automations.length
                          }
                        )}
                        {row.error ? ` · ${row.error}` : ''}
                      </div>
                    </div>
                    <Select
                      value={choices[row.rowId] ?? 'skip'}
                      onValueChange={(value) =>
                        setChoices((current) => ({
                          ...current,
                          [row.rowId]: value === 'create' || value === 'update' ? value : 'skip'
                        }))
                      }
                    >
                      <SelectTrigger size="xs" className="w-[110px]">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="skip">
                          {t('bots.directory.action.skip', 'Skip')}
                        </SelectItem>
                        <SelectItem value="create">
                          {t('bots.directory.action.create', 'Create')}
                        </SelectItem>
                        <SelectItem value="update">
                          {t('bots.directory.action.update', 'Update')}
                        </SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                ))}
              </div>
              <label className="flex cursor-pointer items-center gap-2">
                <Checkbox
                  checked={prune}
                  onCheckedChange={(checked) => setPrune(checked === true)}
                />
                {t(
                  'bots.directory.import.prune',
                  'Delete files and automations the snapshot does not have'
                )}
              </label>
            </>
          ) : null}
          {summary ? <p className="text-muted-foreground">{summary}</p> : null}
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={close}>
            {t('common.close', 'Close')}
          </Button>
          <Button type="button" disabled={!scan || busy} onClick={() => void run()}>
            {t('bots.directory.import.run', 'Apply')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
