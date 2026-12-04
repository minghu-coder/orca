import { useMemo } from 'react'
import {
  matchPaletteExtraFields,
  type PaletteExtraResult,
  type PaletteExtraSource
} from '@/components/cmd-j/palette-extra-results'
import { useTranslate } from '@/i18n/use-translate'
import { useBotsEnabled } from '@/lib/bot-catalog'
import { openBotDirectoryExport, openBotDirectoryImport } from './bot-directory-open'

/** Export and import commands in Cmd+J, for a typed query only. */
export function useBotDirectoryPaletteSource({
  query,
  visible
}: {
  query: string
  visible: boolean
}): PaletteExtraSource | null {
  const t = useTranslate()
  const shown = useBotsEnabled()
  const results = useMemo((): PaletteExtraResult[] => {
    if (!shown || !visible || !query.trim()) {
      return []
    }
    const entries = [
      {
        id: 'bot-directory:export',
        title: t('bots.directory.export.palette', 'Export bots to a folder'),
        onSelect: openBotDirectoryExport
      },
      {
        id: 'bot-directory:import',
        title: t('bots.directory.import.palette', 'Import bots from a folder'),
        onSelect: openBotDirectoryImport
      }
    ]
    return entries.flatMap((entry, order): PaletteExtraResult[] => {
      const match = matchPaletteExtraFields(
        entry.id,
        [{ id: 'title', text: entry.title, role: 'primary' }],
        query
      )
      return match
        ? [
            {
              id: entry.id,
              title: entry.title,
              titleRanges: match.rangesByField.get('title') ?? [],
              rank: match.rank,
              qualityClass: match.qualityClass,
              lastActiveAt: null,
              order,
              line: t('bots.directory.paletteLine', 'Bots'),
              onSelect: entry.onSelect
            }
          ]
        : []
    })
  }, [query, shown, t, visible])
  return useMemo(
    () =>
      shown
        ? {
            id: 'bot-directory',
            sectionLabel: (translate) => translate('bots.directory.title', 'Bots'),
            emptyQueryCap: 0,
            typedPlacement: 'after-workspaces',
            leadsOnTie: false,
            results
          }
        : null,
    [results, shown]
  )
}
