import React, { useEffect } from 'react';
import { Mountain, Trees, Waves, SunMedium, Pause, Play } from 'lucide-react';
import mountainsImg from '../assets/images/tanzania_mountains_1795759991748.jpg';
import evergreenImg from '../assets/images/evergreen_forest_1795759994056.jpg';
import waterImg from '../assets/images/tanzania_water_bodies_1795759994149.jpg';
import miomboImg from '../assets/images/miombo_woodlands_1795759996631.jpg';

export interface ForestryThemeItem {
  id: 'mountains' | 'evergreen' | 'water' | 'miombo';
  name: string;
  shortLabel: string;
  subtitle: string;
  imageUrl: string;
  accentHex: string;
}

export const FORESTRY_THEMES: ForestryThemeItem[] = [
  {
    id: 'mountains',
    name: 'Eastern Arc Mountains',
    shortLabel: 'Mountains',
    subtitle: 'Forested highland ridges & mist valleys',
    imageUrl: mountainsImg,
    accentHex: '#047857',
  },
  {
    id: 'evergreen',
    name: 'Evergreen Montane Forest',
    shortLabel: 'Evergreen Forest',
    subtitle: 'Dense closed-canopy biodiversity reserves',
    imageUrl: evergreenImg,
    accentHex: '#15803d',
  },
  {
    id: 'water',
    name: 'Tanzania Water Bodies',
    shortLabel: 'Water Bodies',
    subtitle: 'Riparian river basins & highland lakes',
    imageUrl: waterImg,
    accentHex: '#0369a1',
  },
  {
    id: 'miombo',
    name: 'Miombo Woodlands',
    shortLabel: 'Miombo Woodlands',
    subtitle: 'Brachystegia savanna-forest ecosystems',
    imageUrl: miomboImg,
    accentHex: '#b45309',
  },
];

export const FORESTRY_ROTATION_MS = 5000;

export function useForestryThemeCycle(autoRotate = true) {
  const [themeIndex, setThemeIndex] = React.useState(0);
  const [isAutoPlaying, setIsAutoPlaying] = React.useState(autoRotate);

  useEffect(() => {
    if (!isAutoPlaying) return;
    const timer = window.setInterval(() => {
      setThemeIndex((prev) => (prev + 1) % FORESTRY_THEMES.length);
    }, FORESTRY_ROTATION_MS);
    return () => window.clearInterval(timer);
  }, [isAutoPlaying]);

  return {
    themeIndex,
    activeTheme: FORESTRY_THEMES[themeIndex],
    isAutoPlaying,
    setThemeIndex,
    toggleAutoPlay: () => setIsAutoPlaying((v) => !v),
  };
}

interface ForestryThemeBackdropProps {
  themeIndex: number;
  variant?: 'app' | 'auth';
}

export const ForestryThemeBackdrop: React.FC<ForestryThemeBackdropProps> = ({
  themeIndex,
  variant = 'app',
}) => {
  return (
    <div
      aria-hidden="true"
      className="fixed inset-0 z-0 pointer-events-none overflow-hidden select-none no-print"
    >
      {FORESTRY_THEMES.map((theme, idx) => {
        const active = idx === themeIndex;
        return (
          <img
            key={theme.id}
            src={theme.imageUrl}
            alt=""
            className={`absolute inset-0 w-full h-full object-cover transition-all duration-1000 ease-in-out ${
              active ? 'opacity-100 scale-100' : 'opacity-0 scale-105'
            }`}
          />
        );
      })}

      {/* Measured legibility scrim so photography stays vibrant while UI cards remain WCAG AA crisp */}
      {variant === 'auth' ? (
        <div className="absolute inset-0 bg-gradient-to-br from-slate-950/65 via-emerald-950/45 to-slate-950/75" />
      ) : (
        <div className="absolute inset-0 bg-gradient-to-br from-slate-50/72 via-emerald-50/58 to-slate-100/76 dark:from-slate-950/84 dark:via-emerald-950/76 dark:to-slate-950/88" />
      )}
    </div>
  );
};

interface ForestryThemeControlProps {
  themeIndex: number;
  isAutoPlaying: boolean;
  onSelectIndex: (idx: number) => void;
  onToggleAutoPlay: () => void;
  compact?: boolean;
}

const THEME_ICONS = [Mountain, Trees, Waves, SunMedium];

export const ForestryThemeControl: React.FC<ForestryThemeControlProps> = ({
  themeIndex,
  isAutoPlaying,
  onSelectIndex,
  onToggleAutoPlay,
  compact = false,
}) => {
  const active = FORESTRY_THEMES[themeIndex];
  const ActiveIcon = THEME_ICONS[themeIndex] ?? Trees;

  if (compact) {
    return (
      <div className="flex items-center gap-1.5 px-2 py-1 rounded-md border border-emerald-200/80 dark:border-emerald-800/80 bg-white/85 dark:bg-slate-900/85 backdrop-blur-sm text-[11px]">
        <ActiveIcon className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400 shrink-0" />
        <span className="font-medium text-slate-800 dark:text-slate-200 hidden xl:inline whitespace-nowrap">
          {active.shortLabel}
        </span>
        <div className="flex items-center gap-1 ml-0.5">
          {FORESTRY_THEMES.map((t, idx) => (
            <button
              key={t.id}
              type="button"
              onClick={() => onSelectIndex(idx)}
              title={`Theme: ${t.name}`}
              className={`w-2 h-2 rounded-full transition-all cursor-pointer ${
                idx === themeIndex
                  ? 'bg-emerald-700 dark:bg-emerald-400 scale-110'
                  : 'bg-slate-300 dark:bg-slate-600 hover:bg-emerald-500'
              }`}
            />
          ))}
        </div>
        <button
          type="button"
          onClick={onToggleAutoPlay}
          title={isAutoPlaying ? 'Auto-rotating every 5s (Click to pause)' : 'Paused (Click to auto-rotate every 5s)'}
          className="ml-0.5 p-0.5 text-slate-500 hover:text-emerald-700 dark:hover:text-emerald-300 cursor-pointer"
        >
          {isAutoPlaying ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
        </button>
      </div>
    );
  }

  return (
    <div className="rounded-xl border border-emerald-200/80 dark:border-emerald-800/70 bg-white/90 dark:bg-slate-900/90 backdrop-blur-md p-2.5 space-y-2">
      <div className="flex items-center justify-between gap-2 text-[11px]">
        <div className="flex items-center gap-1.5 font-semibold text-emerald-900 dark:text-emerald-300 truncate">
          <ActiveIcon className="w-3.5 h-3.5 shrink-0" />
          <span className="truncate">{active.name}</span>
        </div>
        <button
          type="button"
          onClick={onToggleAutoPlay}
          className="px-1.5 py-0.5 rounded bg-emerald-50 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 font-mono text-[10px] flex items-center gap-1 cursor-pointer shrink-0"
        >
          {isAutoPlaying ? <Pause className="w-2.5 h-2.5" /> : <Play className="w-2.5 h-2.5" />}
          <span>{isAutoPlaying ? '5s Auto' : 'Paused'}</span>
        </button>
      </div>
      <div className="grid grid-cols-4 gap-1">
        {FORESTRY_THEMES.map((t, idx) => (
          <button
            key={t.id}
            type="button"
            onClick={() => onSelectIndex(idx)}
            title={t.name}
            className={`relative h-8 rounded overflow-hidden border transition-all cursor-pointer ${
              idx === themeIndex
                ? 'border-emerald-600 ring-2 ring-emerald-500/40'
                : 'border-slate-200 dark:border-slate-700 opacity-70 hover:opacity-100'
            }`}
          >
            <img src={t.imageUrl} alt={t.shortLabel} className="w-full h-full object-cover" />
          </button>
        ))}
      </div>
    </div>
  );
};
