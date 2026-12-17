import { defineStore } from 'pinia'

export const RESEARCH_VIDEO_NAME_PRIVACY_STORAGE_KEY = 'medicalAnnotation.hideResearchVideoNames'
export const VISUAL_PRIVACY_STORAGE_KEY = 'medicalAnnotation.visualPrivacy'

function browserStorage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage
  } catch {
    return null
  }
}

function readStoredBoolean(storage: Pick<Storage, 'getItem'> | null | undefined, key: string): boolean {
  if (!storage) return false
  try {
    return storage.getItem(key) === 'true'
  } catch {
    return false
  }
}

function writeStoredBoolean(storage: Pick<Storage, 'setItem'> | null | undefined, key: string, value: boolean): void {
  if (!storage) return
  try {
    storage.setItem(key, String(value))
  } catch {
    // A blocked or full browser store must not prevent a display-only toggle.
  }
}

export const usePrivacyStore = defineStore('privacy', {
  state: () => ({
    visualPrivacyEnabled: readStoredBoolean(browserStorage(), VISUAL_PRIVACY_STORAGE_KEY),
    hideResearchVideoNames: readStoredBoolean(
      browserStorage(),
      RESEARCH_VIDEO_NAME_PRIVACY_STORAGE_KEY,
    ),
  }),
  actions: {
    setVisualPrivacy(value: boolean) {
      this.visualPrivacyEnabled = value
      writeStoredBoolean(browserStorage(), VISUAL_PRIVACY_STORAGE_KEY, value)
    },
    toggleVisualPrivacy() {
      this.setVisualPrivacy(!this.visualPrivacyEnabled)
    },
    setHideResearchVideoNames(value: boolean) {
      this.hideResearchVideoNames = value
      writeStoredBoolean(
        browserStorage(),
        RESEARCH_VIDEO_NAME_PRIVACY_STORAGE_KEY,
        value,
      )
    },
    toggleResearchVideoNames() {
      this.setHideResearchVideoNames(!this.hideResearchVideoNames)
    },
  },
})
