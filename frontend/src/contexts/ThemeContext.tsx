import { createContext, useContext, useEffect, useState, ReactNode } from 'react'

export type AppThemeId =
  | 'ocean-light'
  | 'indigo-day'
  | 'emerald-light'
  | 'warm-sand'
  | 'midnight-dark'
  | 'cyber-neon'
  | 'rog-crimson'
  | 'emerald-matrix'

export interface AppThemeOption {
  id: AppThemeId
  name: string
  mode: 'light' | 'dark'
  description: string
  bgSwatch: string
  surfaceSwatch: string
  accentSwatch: string
}

export const APP_THEMES: AppThemeOption[] = [
  {
    id: 'ocean-light',
    name: 'Ocean Blue',
    mode: 'light',
    description: 'Crisp white & cobalt daylight counter theme',
    bgSwatch: '#f8fafc',
    surfaceSwatch: '#ffffff',
    accentSwatch: '#2563eb',
  },
  {
    id: 'indigo-day',
    name: 'Classic Indigo',
    mode: 'light',
    description: 'Clean indigo accents on soft cool slate',
    bgSwatch: '#f4f5ff',
    surfaceSwatch: '#ffffff',
    accentSwatch: '#4f46e5',
  },
  {
    id: 'emerald-light',
    name: 'Mint Retail',
    mode: 'light',
    description: 'Soft sage daylight with emerald accents',
    bgSwatch: '#f2faf6',
    surfaceSwatch: '#ffffff',
    accentSwatch: '#059669',
  },
  {
    id: 'warm-sand',
    name: 'Warm Copper',
    mode: 'light',
    description: 'Warm stone background with copper-orange highlights',
    bgSwatch: '#fbf7f0',
    surfaceSwatch: '#ffffff',
    accentSwatch: '#ea580c',
  },
  {
    id: 'midnight-dark',
    name: 'Midnight Slate',
    mode: 'dark',
    description: 'Balanced navy-slate dark mode for evening billing',
    bgSwatch: '#0f172a',
    surfaceSwatch: '#1e293b',
    accentSwatch: '#3b82f6',
  },
  {
    id: 'cyber-neon',
    name: 'Cyber RGB',
    mode: 'dark',
    description: 'Pitch-dark gaming PC rig look with neon cyan',
    bgSwatch: '#070b14',
    surfaceSwatch: '#0f1628',
    accentSwatch: '#06b6d4',
  },
  {
    id: 'rog-crimson',
    name: 'ROG Crimson',
    mode: 'dark',
    description: 'Matte carbon dark with sharp crimson-red accents',
    bgSwatch: '#0f0f13',
    surfaceSwatch: '#18181f',
    accentSwatch: '#dc2626',
  },
  {
    id: 'emerald-matrix',
    name: 'Emerald Matrix',
    mode: 'dark',
    description: 'Deep obsidian with crisp emerald-green accents',
    bgSwatch: '#071310',
    surfaceSwatch: '#0e201b',
    accentSwatch: '#10b981',
  },
]

const STORAGE_KEY = 'scratch_app_theme'

function resolveInitialTheme(): AppThemeId {
  const saved = localStorage.getItem(STORAGE_KEY) || localStorage.getItem('theme') || ''
  if (saved === 'dark') return 'midnight-dark'
  if (saved === 'light') return 'ocean-light'
  const match = APP_THEMES.find((t) => t.id === saved)
  return match ? match.id : 'ocean-light'
}

interface ThemeContextValue {
  themeId: AppThemeId
  currentTheme: AppThemeOption
  theme: 'light' | 'dark'
  isDark: boolean
  setTheme: (id: AppThemeId) => void
  toggleTheme: () => void
  toggleDarkLight: () => void
  themes: AppThemeOption[]
}

const ThemeContext = createContext<ThemeContextValue>({
  themeId: 'ocean-light',
  currentTheme: APP_THEMES[0],
  theme: 'light',
  isDark: false,
  setTheme: () => {},
  toggleTheme: () => {},
  toggleDarkLight: () => {},
  themes: APP_THEMES,
})

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [themeId, setThemeId] = useState<AppThemeId>(resolveInitialTheme)

  const currentTheme = APP_THEMES.find((t) => t.id === themeId) || APP_THEMES[0]
  const isDark = currentTheme.mode === 'dark'

  useEffect(() => {
    const root = document.documentElement
    root.setAttribute('data-theme', currentTheme.id)
    if (isDark) {
      root.classList.add('dark')
    } else {
      root.classList.remove('dark')
    }
    localStorage.setItem(STORAGE_KEY, currentTheme.id)
    localStorage.setItem('theme', isDark ? 'dark' : 'light')
  }, [currentTheme.id, isDark])

  const setTheme = (id: AppThemeId) => {
    if (APP_THEMES.some((t) => t.id === id)) {
      setThemeId(id)
    }
  }

  const toggleDarkLight = () => {
    setThemeId((prev) => {
      const cur = APP_THEMES.find((t) => t.id === prev) || APP_THEMES[0]
      return cur.mode === 'dark' ? 'ocean-light' : 'midnight-dark'
    })
  }

  return (
    <ThemeContext.Provider
      value={{
        themeId: currentTheme.id,
        currentTheme,
        theme: isDark ? 'dark' : 'light',
        isDark,
        setTheme,
        toggleTheme: toggleDarkLight,
        toggleDarkLight,
        themes: APP_THEMES,
      }}
    >
      {children}
    </ThemeContext.Provider>
  )
}

export function useTheme() {
  return useContext(ThemeContext)
}