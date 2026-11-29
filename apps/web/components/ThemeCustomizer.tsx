'use client';

import React, { useState, useRef, useEffect } from 'react';
import { useTheme } from './ThemeProvider';
import { PortalScope, THEME_ACCENT_PRESETS, ThemeMode } from '../lib/theme-config';
import styles from './ThemeCustomizer.module.css';

function SunIcon({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2" />
      <path d="M12 20v2" />
      <path d="m4.93 4.93 1.41 1.41" />
      <path d="m17.66 17.66 1.41 1.41" />
      <path d="M2 12h2" />
      <path d="M20 12h2" />
      <path d="m6.34 17.66-1.41 1.41" />
      <path d="m19.07 4.93-1.41 1.41" />
    </svg>
  );
}

function MoonIcon({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z" />
    </svg>
  );
}

function PaletteIcon({ size = 15 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="13.5" cy="6.5" r=".5" fill="currentColor" />
      <circle cx="17.5" cy="10.5" r=".5" fill="currentColor" />
      <circle cx="8.5" cy="7.5" r=".5" fill="currentColor" />
      <circle cx="6.5" cy="12.5" r=".5" fill="currentColor" />
      <path d="M12 2C6.5 2 2 6.5 2 12s4.5 10 10 10c.926 0 1.648-.746 1.648-1.688 0-.437-.18-.835-.437-1.125-.29-.289-.438-.652-.438-1.125a1.64 1.64 0 0 1 1.668-1.668h1.996c3.051 0 5.555-2.503 5.555-5.554C21.965 6.012 17.461 2 12 2z" />
    </svg>
  );
}

interface ThemeControlsProps {
  variant?: 'navbar' | 'topbar';
  showLabel?: boolean;
}

/**
 * Compact header controls strictly scoped to their own portal:
 * - variant="navbar" -> ONLY modifies User/Public Portal theme
 * - variant="topbar" -> ONLY modifies Admin Portal theme
 */
export function ThemeHeaderControls({ variant = 'topbar', showLabel = false }: ThemeControlsProps) {
  const scope: PortalScope = variant === 'navbar' ? 'user' : 'admin';
  const { mode, mounted, toggleMode, setMode, resetToDefault } = useTheme();
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const handleOutside = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, [open]);

  const defaultPreset = THEME_ACCENT_PRESETS[0]!;
  const isDefault = mode === 'light';
  const btnClass = variant === 'navbar' ? styles.navSurfaceBtn : styles.iconBtn;
  const activeClass = variant === 'navbar' ? styles.navSurfaceBtnActive : styles.iconBtnActive;

  return (
    <div className={styles.controlsWrap} ref={wrapRef}>
      {/* Instant Sun / Moon Mode Toggle (strictly scoped to this portal) */}
      <button
        type="button"
        className={btnClass}
        onClick={() => toggleMode(scope)}
        title={mode === 'dark' ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
        aria-label={mode === 'dark' ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
      >
        {mounted && mode === 'dark' ? <SunIcon size={15} /> : <MoonIcon size={15} />}
        {showLabel && <span className={styles.btnLabel}>{mounted && mode === 'dark' ? 'LIGHT' : 'DARK'}</span>}
      </button>

      {/* Theme Popover Trigger */}
      <button
        type="button"
        className={`${btnClass} ${open ? activeClass : ''}`}
        onClick={() => setOpen((v) => !v)}
        title="Theme Options (Light, Dark & Default)"
        aria-label="Theme Options"
        aria-expanded={open}
      >
        <PaletteIcon size={15} />
        <span
          className={styles.swatchDotMini}
          style={{ background: mode === 'dark' ? defaultPreset.darkSwatch : defaultPreset.swatch }}
        />
        {showLabel && <span className={styles.btnLabel}>THEME</span>}
      </button>

      {open && (
        <div className={styles.popover} role="dialog" aria-label="Theme Mode">
          <div className={styles.popoverHeader}>
            <div>
              <h4 className={styles.popoverTitle}>Theme Mode</h4>
              <p className={styles.popoverSub}>
                {scope === 'admin'
                  ? 'Applies to Admin Portal only'
                  : 'Applies to Public Portal only'}
              </p>
            </div>
            <span className={styles.portalTag}>{scope === 'admin' ? 'Admin Only' : 'Public Only'}</span>
          </div>

          <div className={styles.popoverBody}>
            {/* Light / Dark Mode Switcher */}
            <div>
              <div className={styles.sectionLabel}>
                <span>Display Mode</span>
                <span>{mode === 'dark' ? 'Dark' : 'Light'}</span>
              </div>
              <div className={styles.modeGrid}>
                <button
                  type="button"
                  className={`${styles.modeBtn} ${mode === 'light' ? styles.modeBtnActive : ''}`}
                  onClick={() => setMode('light', scope)}
                >
                  <SunIcon size={15} />
                  <span>Light Mode</span>
                </button>
                <button
                  type="button"
                  className={`${styles.modeBtn} ${mode === 'dark' ? styles.modeBtnActive : ''}`}
                  onClick={() => setMode('dark', scope)}
                >
                  <MoonIcon size={15} />
                  <span>Dark Mode</span>
                </button>
              </div>
            </div>

            {/* Default Color Only */}
            <div>
              <div className={styles.sectionLabel}>
                <span>Theme Color</span>
                <span>Default</span>
              </div>
              <button
                type="button"
                className={`${styles.swatchCard} ${styles.swatchCardActive}`}
                onClick={() => resetToDefault(scope)}
                style={{ width: '100%' }}
              >
                <span
                  className={styles.swatchCircle}
                  style={{ background: mode === 'dark' ? defaultPreset.darkSwatch : defaultPreset.swatch }}
                >
                  ✓
                </span>
                <span className={styles.swatchName}>Default Color — {defaultPreset.name}</span>
              </button>
            </div>
          </div>

          <div className={styles.popoverFooter}>
            <button
              type="button"
              className={styles.resetBtn}
              onClick={() => resetToDefault(scope)}
              disabled={isDefault}
            >
              Restore Default
            </button>
            <button type="button" className={styles.doneBtn} onClick={() => setOpen(false)}>
              Done
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

interface EmbeddedThemeCustomizerProps {
  onModeChange?: (mode: ThemeMode) => void;
}

/**
 * Full-width embedded Theme selector for Admin Settings -> Appearance tab.
 * Strictly scoped to Admin Portal ('admin') only.
 */
export function EmbeddedThemeCustomizer({ onModeChange }: EmbeddedThemeCustomizerProps) {
  const { mode, setMode, resetToDefault } = useTheme();
  const defaultPreset = THEME_ACCENT_PRESETS[0]!;
  const isDefault = mode === 'light';

  const handleMode = (nextMode: ThemeMode) => {
    setMode(nextMode, 'admin');
    onModeChange?.(nextMode);
  };

  const handleReset = () => {
    resetToDefault('admin');
    onModeChange?.('light');
  };

  return (
    <div className={styles.embeddedWrap}>
      {/* Display Mode Selection */}
      <div>
        <div className={styles.sectionLabel}>
          <span>Display Mode (Admin Portal Only)</span>
          <span>Active: {mode === 'dark' ? 'Dark Mode' : 'Light Mode'}</span>
        </div>
        <div className={styles.modeGrid}>
          <button
            type="button"
            className={`${styles.modeBtn} ${mode === 'light' ? styles.modeBtnActive : ''}`}
            onClick={() => handleMode('light')}
            style={{ padding: '14px 16px' }}
          >
            <SunIcon size={18} />
            <span>Light Mode</span>
          </button>
          <button
            type="button"
            className={`${styles.modeBtn} ${mode === 'dark' ? styles.modeBtnActive : ''}`}
            onClick={() => handleMode('dark')}
            style={{ padding: '14px 16px' }}
          >
            <MoonIcon size={18} />
            <span>Dark Mode</span>
          </button>
        </div>
      </div>

      {/* Default Color Card */}
      <div>
        <div className={styles.sectionLabel}>
          <span>Color Theme</span>
          <span>Default Color</span>
        </div>
        <button
          type="button"
          className={`${styles.embeddedSwatchCard} ${styles.embeddedSwatchCardActive}`}
          onClick={handleReset}
          style={{ width: '100%', maxWidth: '360px' }}
        >
          <span
            className={styles.embeddedSwatchCircle}
            style={{ background: mode === 'dark' ? defaultPreset.darkSwatch : defaultPreset.swatch }}
          >
            ✓
          </span>
          <div className={styles.embeddedSwatchMeta}>
            <span className={styles.embeddedSwatchTitle}>Default Color — {defaultPreset.name}</span>
            <span className={styles.embeddedSwatchDesc}>
              {defaultPreset.description} ({defaultPreset.swatch})
            </span>
          </div>
        </button>
      </div>

      {/* Live Preview & Restore Default */}
      <div className={styles.embeddedPreview}>
        <div className={styles.embeddedPreviewBar}>
          <div>
            <div className={styles.previewTitle}>Live Admin Portal Preview</div>
            <div className={styles.previewText}>
              {mode === 'dark' ? 'Dark Mode' : 'Light Mode'} · Default Color ({defaultPreset.name}) — Applies to Admin Portal only
            </div>
          </div>
          <button
            type="button"
            className={styles.resetBtn}
            onClick={handleReset}
            disabled={isDefault}
          >
            ↺ Restore Default
          </button>
        </div>
        <div className={styles.embeddedPreviewActions}>
          <span className={styles.previewCta}>Primary Button</span>
          <span className={styles.previewSecondaryBtn}>Secondary Action</span>
          <span className={styles.previewOkBadge}>Verified · Cleared</span>
          <span className={styles.previewWarnBadge}>Pending · Reserved</span>
        </div>
      </div>
    </div>
  );
}
