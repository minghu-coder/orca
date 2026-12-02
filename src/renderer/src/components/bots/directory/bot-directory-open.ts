import { useAppStore } from '@/store'

export function openBotDirectoryExport(): void {
  useAppStore.getState().openModal('bot-directory-export')
}

export function openBotDirectoryImport(): void {
  useAppStore.getState().openModal('bot-directory-import')
}
