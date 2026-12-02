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
import { uiDateTimeFormat } from '@/i18n/ui-intl-formatters'
import { useIntlLocale, useTranslate, type Translate } from '@/i18n/use-translate'
import { useAppStore } from '@/store'
import type {
  BotDirectoryRow,
  BotDirectoryStatus
} from '../../../../../shared/bots/bot-directory-plan'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../../shared/execution-host/execution-host'
import {
  applyBotsDirectory,
  scanBotsDirectory,
  type BotDirectoryApplyResponse,
  type BotDirectoryScanResponse
} from './bot-directory-rpc'

type Choice = 'create' | 'update' | 'skip'

function defaultChoice(row: BotDirectoryRow): Choice {
  // Conflicts and invalid rows wait for the owner instead of overwriting.
  return row.status === 'create' ? 'create' : row.status === 'update' ? 'update' : 'skip'
}

function rowStatusLabel(t: Translate, status: BotDirectoryStatus): string {
  if (status === 'create') {
    return t('bots.directory.action.create', 'Create')
  }
  if (status === 'update') {
    return t('bots.directory.action.update', 'Update')
  }
  if (status === 'conflict') {
    return t('bots.directory.status.conflict', 'Conflict')
  }
  return t('bots.directory.status.invalid', 'Invalid')
}

function nameOfRow(rows: readonly BotDirectoryRow[], rowId: string): string {
  return rows.find((row) => row.rowId === rowId)?.name ?? rowId
}

function attentionText(t: Translate, entry: { kind: string; name: string }): string {
  if (entry.kind === 'connector') {
    return t('bots.directory.needsAttention.connector', 'Connect {{name}}', { name: entry.name })
  }
  if (entry.kind === 'automation-target') {
    return t(
      'bots.directory.needsAttention.automationTarget',
      'Choose a target for the automation {{name}}',
      { name: entry.name }
    )
  }
  return `${entry.name} (${entry.kind})`
}

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error)

async function pickAndScan(
  onBusy: (busy: boolean) => void,
  onError: (message: string | null) => void,
  onScan: (scan: BotDirectoryScanResponse) => void,
  onChoices: (choices: Record<string, Choice>) => void
): Promise<void> {
  onBusy(true)
  onError(null)
  try {
    const dir = await window.api.repos.pickFolder()
    if (!dir) {
      return
    }
    const scanned = await scanBotsDirectory(LOCAL_EXECUTION_HOST_ID, dir)
    onScan(scanned)
    onChoices(Object.fromEntries(scanned.rows.map((row) => [row.rowId, defaultChoice(row)])))
  } catch (caught) {
    onError(messageOf(caught))
  } finally {
    onBusy(false)
  }
}

async function applyScannedPlan(
  planId: string,
  decisions: Parameters<typeof applyBotsDirectory>[2],
  onBusy: (busy: boolean) => void,
  onError: (message: string | null) => void,
  onApplied: (result: BotDirectoryApplyResponse) => void
): Promise<void> {
  onBusy(true)
  onError(null)
  try {
    onApplied(await applyBotsDirectory(LOCAL_EXECUTION_HOST_ID, planId, decisions))
  } catch (caught) {
    onError(messageOf(caught))
  } finally {
    onBusy(false)
  }
}

/** Scans a folder into a plan, lets the owner choose per bot, then applies it. Local host only. */
export function BotDirectoryImportDialog(): React.JSX.Element {
  const t = useTranslate()
  const intlLocale = useIntlLocale()
  const close = useAppStore((state) => state.closeModal)
  const [scan, setScan] = useState<BotDirectoryScanResponse | null>(null)
  const [choices, setChoices] = useState<Record<string, Choice>>({})
  const [prune, setPrune] = useState(false)
  const [busy, setBusy] = useState(false)
  const [applied, setApplied] = useState<BotDirectoryApplyResponse | null>(null)
  const [error, setError] = useState<string | null>(null)

  const pick = (): void => {
    void pickAndScan(
      setBusy,
      setError,
      (scanned) => {
        setScan(scanned)
        setApplied(null)
      },
      setChoices
    )
  }

  const run = (): void => {
    if (!scan) {
      return
    }
    void applyScannedPlan(
      scan.planId,
      Object.entries(choices).map(([rowId, action]) => ({
        rowId,
        action,
        ...(action === 'update' && prune ? { prune: true } : {})
      })),
      setBusy,
      setError,
      setApplied
    )
  }

  const rows = scan?.rows ?? []
  const locked = busy || applied !== null
  const expiresAt = scan
    ? uiDateTimeFormat({ hour: 'numeric', minute: 'numeric' }, intlLocale).format(scan.expiresAt)
    : null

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
          <Button type="button" variant="outline" onClick={pick} disabled={busy}>
            {t('bots.directory.chooseFolder', 'Choose folder…')}
          </Button>
          {scan && expiresAt ? (
            <p className="text-muted-foreground">
              {t('bots.directory.import.expires', 'This plan expires at {{time}}', {
                time: expiresAt
              })}
            </p>
          ) : null}
          {scan && scan.warnings.length ? (
            <section className="space-y-1">
              <p className="font-medium">{t('bots.directory.import.warnings', 'Warnings')}</p>
              <ul className="list-disc space-y-0.5 pl-4 text-muted-foreground">
                {scan.warnings.map((warning) => (
                  <li key={warning}>{warning}</li>
                ))}
              </ul>
            </section>
          ) : null}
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
                      disabled={locked}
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
                            status: rowStatusLabel(t, row.status),
                            files: row.changes.files.length,
                            automations: row.changes.automations.length
                          }
                        )}
                        {row.error ? ` · ${row.error}` : ''}
                      </div>
                      {row.warnings.length ? (
                        <ul className="list-disc space-y-0.5 pl-4 text-muted-foreground">
                          {row.warnings.map((warning) => (
                            <li key={warning}>{warning}</li>
                          ))}
                        </ul>
                      ) : null}
                    </div>
                    <Select
                      value={choices[row.rowId] ?? 'skip'}
                      disabled={locked}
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
                  disabled={locked}
                  onCheckedChange={(checked) => setPrune(checked === true)}
                />
                {t(
                  'bots.directory.import.prune',
                  'Delete files and automations the snapshot does not have'
                )}
              </label>
            </>
          ) : null}
          {applied ? (
            <div className="space-y-2">
              <p className="text-muted-foreground">
                {t(
                  'bots.directory.import.done',
                  'Created {{created}}, updated {{updated}}, skipped {{skipped}}',
                  {
                    created: applied.created.length,
                    updated: applied.updated.length,
                    skipped: applied.skipped.length
                  }
                )}
              </p>
              {applied.failed.length ? (
                <section className="space-y-1">
                  <p className="font-medium text-destructive">
                    {t('bots.directory.import.failed', 'Could not import')}
                  </p>
                  <ul className="list-disc space-y-0.5 pl-4 text-muted-foreground">
                    {applied.failed.map((entry) => (
                      <li key={entry.rowId}>{`${nameOfRow(rows, entry.rowId)}: ${entry.error}`}</li>
                    ))}
                  </ul>
                </section>
              ) : null}
              {applied.warnings.length ? (
                <section className="space-y-1">
                  <p className="font-medium">{t('bots.directory.import.warnings', 'Warnings')}</p>
                  <ul className="list-disc space-y-0.5 pl-4 text-muted-foreground">
                    {applied.warnings.map((warning) => (
                      <li key={`${warning.rowId}:${warning.message}`}>
                        {`${nameOfRow(rows, warning.rowId)}: ${warning.message}`}
                      </li>
                    ))}
                  </ul>
                </section>
              ) : null}
              {applied.needsAttention.length ? (
                <section className="space-y-1">
                  <p className="font-medium">
                    {t('bots.directory.import.needsAttention', 'Needs attention')}
                  </p>
                  <ul className="list-disc space-y-0.5 pl-4 text-muted-foreground">
                    {applied.needsAttention.map((entry) => (
                      <li key={`${entry.rowId}:${entry.kind}:${entry.name}`}>
                        {attentionText(t, entry)}
                      </li>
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
          <Button type="button" disabled={!scan || locked} onClick={run}>
            {t('bots.directory.import.run', 'Apply')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
