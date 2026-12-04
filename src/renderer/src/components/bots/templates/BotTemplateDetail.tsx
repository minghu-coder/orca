// A template's detail: what it is, what its bot posts, what it does first, and what it comes with. Its
// header (picture, name, line, Use template…) stays pinned; the rest scrolls under it.
import { useState } from 'react'
import { BadgeCheck, ChevronRight } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { cn } from '@/lib/class-names'
import { useTranslate } from '@/i18n/use-translate'
import type { BotTemplateView } from '../../../../../shared/bots/bot-templates'
import type { BotTemplateCatalog } from '../../../../../shared/bots/local-bot-template'
import { botTemplateWord } from '../../../../../shared/bots/bot-template-text'
import { BotTemplateComesWith, BotTemplateComesWithHeading } from './BotTemplateComesWith'
import { BotTemplateMascot } from './BotTemplateMascot'
import { botTemplateCategoryLabel } from './bot-template-labels'

const SECTION_TITLE = 'mb-1.5 text-xs font-medium text-muted-foreground'

export function BotTemplateNeedsSetupBadge(): React.JSX.Element {
  const t = useTranslate()
  return <Badge variant="referenceLabel">{t('bots.templates.needsSetup', 'Needs setup')}</Badge>
}

export function BotTemplateLocalBadge(): React.JSX.Element {
  const t = useTranslate()
  return <Badge variant="referenceLabel">{t('bots.templates.local', 'Local template')}</Badge>
}

/** Local template folders that failed to load or carry a warning, folded under the list. */
export function BotTemplateCatalogNotes({
  errors,
  warnings
}: {
  errors: BotTemplateCatalog['errors']
  warnings: BotTemplateCatalog['warnings']
}): React.JSX.Element {
  const t = useTranslate()
  const notes = (
    entries: BotTemplateCatalog['errors'],
    label: string,
    tone: string
  ): React.JSX.Element => (
    <Collapsible>
      <CollapsibleTrigger variant="summary">
        <span className={tone}>{label}</span>
        <ChevronRight
          className="size-3.5 shrink-0 transition-transform group-data-[state=open]:rotate-90"
          aria-hidden
        />
      </CollapsibleTrigger>
      <CollapsibleContent animation="height">
        <ul className="space-y-1 pt-1 pb-2 pl-5">
          {entries.map((entry) => (
            <li
              key={`${entry.folder}\u0000${entry.message}`}
              className="text-xs text-muted-foreground"
            >
              {entry.folder ? (
                <span className="font-mono text-foreground">{entry.folder}: </span>
              ) : null}
              {entry.message}
            </li>
          ))}
        </ul>
      </CollapsibleContent>
    </Collapsible>
  )
  return (
    <div className="mx-6 mb-8 rounded-md border border-border bg-muted/40 px-3 py-2">
      <p className="text-xs font-medium text-muted-foreground">
        {t('bots.templates.localTemplates', 'Local templates')}
      </p>
      {errors.length > 0
        ? notes(
            errors,
            t('bots.templates.loadErrors', "{{count}} local templates couldn't load", {
              count: errors.length
            }),
            'text-destructive'
          )
        : null}
      {warnings.length > 0
        ? notes(
            warnings,
            t('bots.templates.loadWarnings', '{{count}} local template warnings', {
              count: warnings.length
            }),
            'text-status-warning-text'
          )
        : null}
    </div>
  )
}

export function BotTemplateDetail({
  template,
  onUse
}: {
  template: BotTemplateView
  onUse: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const [scrolled, setScrolled] = useState(false)
  const name = botTemplateWord(template, 'name', t)
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div
        className={cn(
          'flex shrink-0 flex-col gap-5 border-b border-transparent px-6 pt-6 pb-5',
          scrolled && 'border-border'
        )}
      >
        <div className="flex items-center gap-3">
          <BotTemplateMascot template={template} className="size-14 rounded-xl" />
          <div className="min-w-0">
            <h2 className="flex items-center gap-2 text-lg font-semibold text-foreground">
              <span className="truncate">{name}</span>
              {template.source === 'local' ? <BotTemplateLocalBadge /> : null}
              {template.needsSetup ? <BotTemplateNeedsSetupBadge /> : null}
            </h2>
            <p className="flex flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground">
              <span>{botTemplateCategoryLabel(template.category, t)}</span>
              {template.source === 'builtin' ? (
                <span className="inline-flex items-center gap-1">
                  <span aria-hidden="true">·</span>
                  {t('bots.templates.publisher', 'by Orca')}
                  <BadgeCheck
                    className="size-3.5 shrink-0 text-callout-note"
                    role="img"
                    aria-label={t('bots.templates.official', 'Official Orca template')}
                  />
                </span>
              ) : null}
            </p>
          </div>
        </div>
        <p className="text-sm text-foreground">{botTemplateWord(template, 'line', t)}</p>
        <Button type="button" onClick={onUse}>
          {t('bots.templates.useTemplate', 'Use template…')}
        </Button>
      </div>
      <div
        role="region"
        aria-label={t('bots.templates.aboutTemplate', 'About {{name}}', { name })}
        onScroll={(event) => setScrolled(event.currentTarget.scrollTop > 0)}
        className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-6 pb-6 scrollbar-sleek"
      >
        {template.example ? (
          <div className="rounded-lg border border-border bg-muted/40 p-3">
            <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <BotTemplateMascot template={template} className="size-4 rounded" />
              <span className="font-medium text-foreground">{name}</span>
              {t('bots.templates.inItsChat', 'in its chat')}
            </p>
            {(['example1', 'example2'] as const).map((field) => (
              <p key={field} className="mt-1.5 text-sm text-foreground">
                {botTemplateWord(template, field, t)}
              </p>
            ))}
          </div>
        ) : null}
        <section>
          <h3 className={SECTION_TITLE}>{t('bots.templates.firstChat', 'What it does first')}</h3>
          <p className="text-sm text-foreground">{botTemplateWord(template, 'firstChat', t)}</p>
        </section>
        {template.needsSetup ? (
          <section className="rounded-md border border-border bg-muted/40 p-3">
            <h3 className={SECTION_TITLE}>{t('bots.templates.needsSetup', 'Needs setup')}</h3>
            <p className="text-sm text-foreground">{botTemplateWord(template, 'needsSetup', t)}</p>
          </section>
        ) : null}
        <section>
          <BotTemplateComesWithHeading />
          <BotTemplateComesWith template={template} />
        </section>
      </div>
    </div>
  )
}
