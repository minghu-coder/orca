export function botDirectoryKickoff(input: {
  exportedAt?: string
  connectors: readonly string[]
  targets: readonly string[]
}): string {
  const when = input.exportedAt ? ` on ${input.exportedAt}` : ''
  const lines = [
    `You were restored from a bot directory snapshot${when}.`,
    input.connectors.length > 0
      ? `Reconnect: ${input.connectors.join(', ')}.`
      : 'No connectors to reconnect.',
    input.targets.length > 0 ? `Pick targets for: ${input.targets.join(', ')}.` : ''
  ]
  return lines.filter(Boolean).join('\n')
}
