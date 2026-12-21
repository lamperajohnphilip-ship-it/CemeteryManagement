'use client';

import React, { useEffect, useMemo, useState } from 'react';
import settingsStyles from '../app/(admin)/admin/settings/page.module.css';
import styles from './AdminShowcaseManager.module.css';
import {
  CameraIcon,
  CheckCircleIcon,
  RefreshCwIcon,
} from './AdminIcons';
import {
  MAX_SHOWCASE_SLIDES,
  inferShowcaseMediaType,
  type CemeteryShowcaseConfig,
  type ShowcaseMediaFit,
  type ShowcaseMediaType,
  type ShowcaseSlideItem,
} from '../lib/cemetery-showcase';
import {
  resetCemeteryShowcaseSettings,
  updateCemeteryShowcaseSettings,
} from '../app/actions/settings';

interface AdminShowcaseManagerProps {
  initialConfig: CemeteryShowcaseConfig;
  onConfigSaved: (nextConfig: CemeteryShowcaseConfig) => void;
  onShowToast: (message: string, type?: 'success' | 'error' | 'info') => void;
  onRefreshAudit?: () => void;
}

export default function AdminShowcaseManager({
  initialConfig,
  onConfigSaved,
  onShowToast,
  onRefreshAudit,
}: AdminShowcaseManagerProps) {
  const [config, setConfig] = useState<CemeteryShowcaseConfig>(initialConfig);
  const [savedSnapshot, setSavedSnapshot] = useState<string>(() => JSON.stringify(initialConfig));
  const [expandedSlideId, setExpandedSlideId] = useState<string | null>(
    initialConfig.slides[0]?.id ?? null
  );
  const [previewSlideId, setPreviewSlideId] = useState<string | null>(
    initialConfig.slides.find((s) => s.enabled)?.id ?? initialConfig.slides[0]?.id ?? null
  );
  const [uploadingSlideId, setUploadingSlideId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [resetModalOpen, setResetModalOpen] = useState(false);

  // Keep synced when settings reload from server
  useEffect(() => {
    const incoming = JSON.stringify(initialConfig);
    if (incoming !== savedSnapshot) {
      setConfig(initialConfig);
      setSavedSnapshot(incoming);
      setPreviewSlideId(
        initialConfig.slides.find((s) => s.enabled)?.id ?? initialConfig.slides[0]?.id ?? null
      );
    }
  }, [initialConfig, savedSnapshot]);

  const isDirty = useMemo(() => JSON.stringify(config) !== savedSnapshot, [config, savedSnapshot]);

  const activeSlideCount = useMemo(
    () => config.slides.filter((slide) => slide.enabled).length,
    [config.slides]
  );

  const previewSlide = useMemo(() => {
    return (
      config.slides.find((s) => s.id === previewSlideId) ??
      config.slides.find((s) => s.enabled) ??
      config.slides[0] ??
      null
    );
  }, [config.slides, previewSlideId]);

  const updateSlide = (slideId: string, patch: Partial<ShowcaseSlideItem>) => {
    setConfig((prev) => ({
      ...prev,
      slides: prev.slides.map((slide) =>
        slide.id === slideId ? { ...slide, ...patch } : slide
      ),
    }));
  };

  const handleAddSlide = () => {
    if (config.slides.length >= MAX_SHOWCASE_SLIDES) {
      onShowToast(`Maximum of ${MAX_SHOWCASE_SLIDES} showcase slides reached.`, 'info');
      return;
    }
    const newId = `slide-${Date.now()}`;
    const nextNumber = config.slides.length + 1;
    const newSlide: ShowcaseSlideItem = {
      id: newId,
      tag: 'Cemetery View',
      title: `Cemetery Highlight ${nextNumber}`,
      subtitle: 'Add a short description of this aerial view or memorial area.',
      src: '/public-cemetery-layout-cropped.png',
      alt: `Cemetery Highlight ${nextNumber}`,
      mediaType: 'image',
      fit: 'cover',
      highlight: `View ${nextNumber}`,
      enabled: true,
    };
    setConfig((prev) => ({
      ...prev,
      slides: [...prev.slides, newSlide],
    }));
    setExpandedSlideId(newId);
    setPreviewSlideId(newId);
    onShowToast('New slide added. Upload media or enter a URL, then click Save Showcase.', 'info');
  };

  const handleRemoveSlide = (slideId: string) => {
    setConfig((prev) => {
      const nextSlides = prev.slides.filter((s) => s.id !== slideId);
      if (previewSlideId === slideId) {
        setPreviewSlideId(nextSlides[0]?.id ?? null);
      }
      if (expandedSlideId === slideId) {
        setExpandedSlideId(null);
      }
      return { ...prev, slides: nextSlides };
    });
  };

  const handleMoveSlide = (index: number, direction: -1 | 1) => {
    const target = index + direction;
    if (target < 0 || target >= config.slides.length) return;
    setConfig((prev) => {
      const next = [...prev.slides];
      const [moved] = next.splice(index, 1);
      if (!moved) return prev;
      next.splice(target, 0, moved);
      return { ...prev, slides: next };
    });
  };

  const handleUploadSlideMedia = async (
    slideId: string,
    event: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    if (file.size > 4.2 * 1024 * 1024) {
      onShowToast(
        'File exceeds the 4.2 MB upload limit. Please compress the file or paste a hosted HTTPS URL.',
        'error'
      );
      return;
    }

    setUploadingSlideId(slideId);
    try {
      const formData = new FormData();
      formData.append('file', file);

      const response = await fetch('/api/admin/showcase/upload', {
        method: 'POST',
        body: formData,
      });
      const result = (await response.json().catch(() => null)) as
        | { success?: boolean; url?: string; mediaType?: ShowcaseMediaType; error?: string }
        | null;

      if (!response.ok || !result?.success || !result.url) {
        onShowToast(result?.error || `Upload failed (HTTP ${response.status}).`, 'error');
        return;
      }

      const detectedType = result.mediaType || inferShowcaseMediaType(result.url);
      updateSlide(slideId, {
        src: result.url,
        mediaType: detectedType,
        fit: detectedType === 'gif' || detectedType === 'video' ? 'cover' : 'cover',
      });
      setPreviewSlideId(slideId);
      onShowToast('Media uploaded! Click "Save Showcase" to publish it live.', 'success');
    } catch {
      onShowToast('Network error while uploading showcase media.', 'error');
    } finally {
      setUploadingSlideId(null);
    }
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const res = await updateCemeteryShowcaseSettings(config);
      if (res.success && res.showcaseConfig) {
        setConfig(res.showcaseConfig);
        setSavedSnapshot(JSON.stringify(res.showcaseConfig));
        onConfigSaved(res.showcaseConfig);
        onShowToast(
          res.message || 'Cemetery Showcase settings saved and published.',
          'success'
        );
        onRefreshAudit?.();
      } else {
        onShowToast(res.error || 'Failed to save Cemetery Showcase settings.', 'error');
      }
    } catch {
      onShowToast('Network error while saving Cemetery Showcase settings.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmReset = async () => {
    setSaving(true);
    try {
      const res = await resetCemeteryShowcaseSettings();
      if (res.success && res.showcaseConfig) {
        setConfig(res.showcaseConfig);
        setSavedSnapshot(JSON.stringify(res.showcaseConfig));
        setExpandedSlideId(res.showcaseConfig.slides[0]?.id ?? null);
        setPreviewSlideId(res.showcaseConfig.slides[0]?.id ?? null);
        onConfigSaved(res.showcaseConfig);
        setResetModalOpen(false);
        onShowToast(res.message || 'Default Cemetery Showcase restored.', 'success');
        onRefreshAudit?.();
      } else {
        onShowToast(res.error || 'Failed to restore default showcase.', 'error');
      }
    } catch {
      onShowToast('Network error while restoring defaults.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleDiscard = () => {
    const parsed = JSON.parse(savedSnapshot) as CemeteryShowcaseConfig;
    setConfig(parsed);
    onShowToast('Unsaved showcase edits discarded.', 'info');
  };

  return (
    <div className={settingsStyles.card}>
      <div className={settingsStyles.cardHeader}>
        <div className={settingsStyles.cardHeaderInfo}>
          <h4>Cemetery Showcase</h4>
        </div>
        <span
          className={`${settingsStyles.statusPill} ${
            config.enabled ? settingsStyles.statusSuccess : settingsStyles.statusWarning
          }`}
        >
          {config.enabled
            ? `LIVE · ${activeSlideCount} ACTIVE ${activeSlideCount === 1 ? 'SLIDE' : 'SLIDES'}`
            : 'HIDDEN ON PORTALS'}
        </span>
      </div>

      <div className={settingsStyles.cardBody}>
        <div className={styles.wrapper}>
          {isDirty && (
            <div className={styles.unsavedBanner}>
              <span>You have unsaved Cemetery Showcase changes.</span>
              <div style={{ display: 'flex', gap: 8 }}>
                <button
                  type="button"
                  className={`${settingsStyles.btnOutline} ${settingsStyles.btnSmall}`}
                  onClick={handleDiscard}
                  disabled={saving}
                >
                  Discard
                </button>
                <button
                  type="button"
                  className={`${settingsStyles.btnGold} ${settingsStyles.btnSmall}`}
                  onClick={handleSave}
                  disabled={saving}
                >
                  {saving && <span className={settingsStyles.spinner}></span>}
                  Save Now
                </button>
              </div>
            </div>
          )}

          {/* 1. Visibility, Heading & Playback Controls */}
          <div className={styles.sectionBox}>
            <div className={styles.sectionTitleRow}>
              <div>
                <h5 className={styles.sectionTitle}>Display &amp; Playback Controls</h5>
                <p className={styles.sectionHint}>
                  Control how the Cemetery Showcase appears on both the Public Web Portal and Mobile App Home screen.
                </p>
              </div>
            </div>

            <div className={styles.togglesGrid}>
              <div className={styles.toggleCard}>
                <div className={styles.toggleCardInfo}>
                  <span className={styles.toggleCardTitle}>Show Cemetery Showcase</span>
                  <span className={styles.toggleCardSub}>Display showcase on Web &amp; Mobile Home</span>
                </div>
                <label className={settingsStyles.switch}>
                  <input
                    type="checkbox"
                    checked={config.enabled}
                    onChange={(e) => setConfig((prev) => ({ ...prev, enabled: e.target.checked }))}
                  />
                  <span className={settingsStyles.slider}></span>
                </label>
              </div>

              <div className={styles.toggleCard}>
                <div className={styles.toggleCardInfo}>
                  <span className={styles.toggleCardTitle}>Auto-Play Tour</span>
                  <span className={styles.toggleCardSub}>Automatically cycle through active slides</span>
                </div>
                <label className={settingsStyles.switch}>
                  <input
                    type="checkbox"
                    checked={config.autoPlay}
                    onChange={(e) => setConfig((prev) => ({ ...prev, autoPlay: e.target.checked }))}
                  />
                  <span className={settingsStyles.slider}></span>
                </label>
              </div>

              <div className={styles.toggleCard}>
                <div className={styles.toggleCardInfo}>
                  <span className={styles.toggleCardTitle}>Interactive Map Button</span>
                  <span className={styles.toggleCardSub}>Show &ldquo;Explore Interactive Map&rdquo; CTA</span>
                </div>
                <label className={settingsStyles.switch}>
                  <input
                    type="checkbox"
                    checked={config.showExploreMapCta}
                    onChange={(e) =>
                      setConfig((prev) => ({ ...prev, showExploreMapCta: e.target.checked }))
                    }
                  />
                  <span className={settingsStyles.slider}></span>
                </label>
              </div>
            </div>

            <div className={settingsStyles.formGrid}>
              <div className={settingsStyles.formGroup}>
                <label className={settingsStyles.formLabel}>Section Eyebrow Label</label>
                <input
                  type="text"
                  className={settingsStyles.formInput}
                  maxLength={80}
                  value={config.eyebrow}
                  onChange={(e) => setConfig((prev) => ({ ...prev, eyebrow: e.target.value }))}
                  placeholder="A PLACE OF REMEMBRANCE"
                />
              </div>

              <div className={settingsStyles.formGroup}>
                <label className={settingsStyles.formLabel}>Section Heading</label>
                <input
                  type="text"
                  className={settingsStyles.formInput}
                  maxLength={100}
                  value={config.sectionTitle}
                  onChange={(e) => setConfig((prev) => ({ ...prev, sectionTitle: e.target.value }))}
                  placeholder="Cemetery Showcase"
                />
              </div>

              <div className={settingsStyles.formGroup}>
                <label className={settingsStyles.formLabel}>Slide Interval (Seconds)</label>
                <input
                  type="number"
                  className={settingsStyles.formInput}
                  min={3}
                  max={30}
                  step={0.5}
                  value={config.autoAdvanceSeconds}
                  onChange={(e) => {
                    const parsed = Number(e.target.value);
                    setConfig((prev) => ({
                      ...prev,
                      autoAdvanceSeconds: Number.isFinite(parsed) ? parsed : 7.5,
                    }));
                  }}
                />
                <span className={settingsStyles.formHint}>Between 3 and 30 seconds per slide.</span>
              </div>

              <div className={settingsStyles.formGroup}>
                <label className={settingsStyles.formLabel}>Section Description</label>
                <input
                  type="text"
                  className={settingsStyles.formInput}
                  maxLength={260}
                  value={config.sectionDescription}
                  onChange={(e) =>
                    setConfig((prev) => ({ ...prev, sectionDescription: e.target.value }))
                  }
                  placeholder="Experience an aerial tour of Jasaan Municipal Cemetery..."
                />
              </div>
            </div>
          </div>

          {/* 2. Live Preview Stage */}
          {previewSlide && (
            <div className={styles.previewCard}>
              <div className={styles.previewHeader}>
                <div>
                  <h5 className={styles.sectionTitle}>Live Slide Preview</h5>
                  <p className={styles.sectionHint}>
                    Previewing: <strong>{previewSlide.title}</strong> ({previewSlide.mediaType.toUpperCase()})
                  </p>
                </div>
                <span className={styles.mediaTypeChip}>
                  {previewSlide.fit === 'cover' ? 'Fill Frame (Cover)' : 'Full View (Contain)'}
                </span>
              </div>

              <div className={styles.previewStage}>
                {previewSlide.mediaType === 'video' ? (
                  <video
                    key={previewSlide.src}
                    src={previewSlide.src}
                    className={styles.previewMedia}
                    style={{ objectFit: previewSlide.fit }}
                    autoPlay
                    loop
                    muted
                    playsInline
                  />
                ) : (
                  <img
                    src={previewSlide.src}
                    alt={previewSlide.alt || previewSlide.title}
                    className={styles.previewMedia}
                    style={{
                      objectFit: previewSlide.fit,
                      padding: previewSlide.fit === 'contain' ? 10 : 0,
                    }}
                  />
                )}

                <div className={styles.previewOverlayTop}>
                  <span className={styles.previewBadge}>
                    <span className={styles.previewBadgeDot} />
                    {previewSlide.tag || 'Showcase'}
                  </span>
                </div>

                <div className={styles.previewCaption}>
                  <div>
                    <h6 className={styles.previewCaptionTitle}>{previewSlide.title}</h6>
                    {previewSlide.subtitle && (
                      <p className={styles.previewCaptionSub}>{previewSlide.subtitle}</p>
                    )}
                  </div>
                  {config.showExploreMapCta && (
                    <span className={styles.previewCtaChip}>Explore Interactive Map →</span>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* 3. Slide Manager */}
          <div className={styles.sectionBox}>
            <div className={styles.sectionTitleRow}>
              <div>
                <h5 className={styles.sectionTitle}>
                  Showcase Slides ({config.slides.length}/{MAX_SHOWCASE_SLIDES})
                </h5>
                <p className={styles.sectionHint}>
                  Upload aerial drone GIFs, cemetery photos, or short videos (up to 4.2 MB), reorder slides, or hide slides temporarily.
                </p>
              </div>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className={`${settingsStyles.btnOutline} ${settingsStyles.btnSmall}`}
                  onClick={() => setResetModalOpen(true)}
                  disabled={saving}
                >
                  <RefreshCwIcon size={14} />
                  <span>Restore Defaults</span>
                </button>
                <button
                  type="button"
                  className={`${settingsStyles.btnGold} ${settingsStyles.btnSmall}`}
                  onClick={handleAddSlide}
                  disabled={saving || config.slides.length >= MAX_SHOWCASE_SLIDES}
                >
                  + Add Slide
                </button>
              </div>
            </div>

            {config.slides.length === 0 ? (
              <div className={styles.emptySlides}>
                No showcase slides configured yet. Click <strong>+ Add Slide</strong> or{' '}
                <strong>Restore Defaults</strong> to add slides.
              </div>
            ) : (
              <div className={styles.slidesList}>
                {config.slides.map((slide, index) => {
                  const isExpanded = expandedSlideId === slide.id;
                  const isPreviewed = previewSlide?.id === slide.id;
                  const isUploading = uploadingSlideId === slide.id;

                  return (
                    <div
                      key={slide.id}
                      className={`${styles.slideCard} ${
                        isPreviewed ? styles.slideCardSelected : ''
                      } ${!slide.enabled ? styles.slideCardHidden : ''}`}
                    >
                      <div className={styles.slideRowHeader}>
                        <div
                          className={styles.slideThumb}
                          onClick={() => setPreviewSlideId(slide.id)}
                          title="Click to preview this slide"
                        >
                          {slide.mediaType === 'video' ? (
                            <video
                              src={slide.src}
                              className={styles.slideThumbMedia}
                              muted
                              playsInline
                            />
                          ) : (
                            <img
                              src={slide.src}
                              alt={slide.alt || slide.title}
                              className={styles.slideThumbMedia}
                            />
                          )}
                          <span className={styles.slideOrderBadge}>0{index + 1}</span>
                        </div>

                        <div
                          className={styles.slideSummary}
                          onClick={() => {
                            setPreviewSlideId(slide.id);
                            setExpandedSlideId(isExpanded ? null : slide.id);
                          }}
                        >
                          <div className={styles.slideTitleLine}>
                            <span className={styles.slideName}>{slide.title || 'Untitled Slide'}</span>
                            <span className={styles.mediaTypeChip}>{slide.mediaType}</span>
                            {!slide.enabled && <span className={styles.hiddenChip}>Hidden</span>}
                          </div>
                          <span className={styles.slideMetaText}>
                            {slide.tag} · {slide.highlight || 'Slide'} · {slide.src}
                          </span>
                        </div>

                        <div className={styles.slideActions}>
                          <button
                            type="button"
                            className={styles.iconActionBtn}
                            onClick={() => handleMoveSlide(index, -1)}
                            disabled={index === 0}
                            title="Move slide up"
                          >
                            ↑
                          </button>
                          <button
                            type="button"
                            className={styles.iconActionBtn}
                            onClick={() => handleMoveSlide(index, 1)}
                            disabled={index === config.slides.length - 1}
                            title="Move slide down"
                          >
                            ↓
                          </button>
                          <button
                            type="button"
                            className={styles.iconActionBtn}
                            onClick={() => updateSlide(slide.id, { enabled: !slide.enabled })}
                            title={slide.enabled ? 'Hide slide' : 'Show slide'}
                          >
                            {slide.enabled ? 'Hide' : 'Show'}
                          </button>
                          <button
                            type="button"
                            className={styles.iconActionBtn}
                            onClick={() => {
                              setPreviewSlideId(slide.id);
                              setExpandedSlideId(isExpanded ? null : slide.id);
                            }}
                          >
                            {isExpanded ? 'Done' : 'Edit'}
                          </button>
                          <button
                            type="button"
                            className={`${styles.iconActionBtn} ${styles.iconActionBtnDanger}`}
                            onClick={() => handleRemoveSlide(slide.id)}
                            title="Remove slide"
                          >
                            Remove
                          </button>
                        </div>
                      </div>

                      {isExpanded && (
                        <div className={styles.slideEditorBody}>
                          <div className={styles.uploadRow}>
                            <label className={styles.uploadBtn}>
                              <CameraIcon size={15} />
                              <span>
                                {isUploading
                                  ? 'Uploading to Cloud…'
                                  : 'Upload Photo / GIF / Video'}
                              </span>
                              <input
                                type="file"
                                accept="image/jpeg,image/png,image/webp,image/gif,video/mp4,video/webm"
                                onChange={(e) => handleUploadSlideMedia(slide.id, e)}
                                disabled={isUploading}
                                style={{ display: 'none' }}
                              />
                            </label>
                            <span className={styles.uploadHint}>
                              Supports JPG, PNG, WebP, GIF, MP4, WebM (max 4.2 MB direct upload), or paste any HTTPS URL below.
                            </span>
                          </div>

                          <div className={styles.editorGrid}>
                            <div className={`${settingsStyles.formGroup} ${styles.editorFullWidth}`}>
                              <label className={settingsStyles.formLabel}>Media URL or Public Asset Path</label>
                              <input
                                type="text"
                                className={settingsStyles.formInput}
                                value={slide.src}
                                onChange={(e) => {
                                  const nextSrc = e.target.value;
                                  updateSlide(slide.id, {
                                    src: nextSrc,
                                    mediaType: inferShowcaseMediaType(nextSrc),
                                  });
                                }}
                                placeholder="/cemetery-drone-showcase.gif or https://..."
                              />
                            </div>

                            <div className={settingsStyles.formGroup}>
                              <label className={settingsStyles.formLabel}>Slide Title</label>
                              <input
                                type="text"
                                className={settingsStyles.formInput}
                                maxLength={120}
                                value={slide.title}
                                onChange={(e) =>
                                  updateSlide(slide.id, {
                                    title: e.target.value,
                                    alt: e.target.value,
                                  })
                                }
                                placeholder="Jasaan Municipal Cemetery"
                              />
                            </div>

                            <div className={settingsStyles.formGroup}>
                              <label className={settingsStyles.formLabel}>Top Pill Tag</label>
                              <input
                                type="text"
                                className={settingsStyles.formInput}
                                maxLength={48}
                                value={slide.tag}
                                onChange={(e) => updateSlide(slide.id, { tag: e.target.value })}
                                placeholder="Aerial Drone Shot"
                              />
                            </div>

                            <div className={settingsStyles.formGroup}>
                              <label className={settingsStyles.formLabel}>Filmstrip Highlight Label</label>
                              <input
                                type="text"
                                className={settingsStyles.formInput}
                                maxLength={40}
                                value={slide.highlight}
                                onChange={(e) =>
                                  updateSlide(slide.id, { highlight: e.target.value })
                                }
                                placeholder="Live Drone Flyover"
                              />
                            </div>

                            <div className={settingsStyles.formGroup}>
                              <label className={settingsStyles.formLabel}>Display Fit &amp; Media Type</label>
                              <div style={{ display: 'flex', gap: 8 }}>
                                <select
                                  className={settingsStyles.formInput}
                                  value={slide.fit}
                                  onChange={(e) =>
                                    updateSlide(slide.id, {
                                      fit: e.target.value as ShowcaseMediaFit,
                                    })
                                  }
                                >
                                  <option value="cover">Cover (Fill Frame)</option>
                                  <option value="contain">Contain (Full View)</option>
                                </select>
                                <select
                                  className={settingsStyles.formInput}
                                  value={slide.mediaType}
                                  onChange={(e) =>
                                    updateSlide(slide.id, {
                                      mediaType: e.target.value as ShowcaseMediaType,
                                    })
                                  }
                                >
                                  <option value="image">Image</option>
                                  <option value="gif">Animated GIF</option>
                                  <option value="video">Video (MP4/WebM)</option>
                                </select>
                              </div>
                            </div>

                            <div className={`${settingsStyles.formGroup} ${styles.editorFullWidth}`}>
                              <label className={settingsStyles.formLabel}>Caption / Description</label>
                              <input
                                type="text"
                                className={settingsStyles.formInput}
                                maxLength={220}
                                value={slide.subtitle}
                                onChange={(e) =>
                                  updateSlide(slide.id, { subtitle: e.target.value })
                                }
                                placeholder="Continuous aerial overview of the peaceful memorial grounds"
                              />
                            </div>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>

      <div className={settingsStyles.cardFooter}>
        <button
          type="button"
          className={settingsStyles.btnOutline}
          onClick={handleDiscard}
          disabled={saving || !isDirty}
        >
          Discard Changes
        </button>
        <button
          type="button"
          className={settingsStyles.btnGold}
          onClick={handleSave}
          disabled={saving || uploadingSlideId !== null}
        >
          {saving ? <span className={settingsStyles.spinner}></span> : <CheckCircleIcon size={15} />}
          <span>Save Showcase</span>
        </button>
      </div>

      {/* Restore Defaults Confirmation Modal */}
      {resetModalOpen && (
        <div className={settingsStyles.modalBackdrop}>
          <div className={settingsStyles.modalContent}>
            <div className={settingsStyles.modalHeader}>
              <h4>Restore Default Cemetery Showcase?</h4>
              <button
                type="button"
                className={settingsStyles.modalCloseBtn}
                onClick={() => setResetModalOpen(false)}
              >
                ✕
              </button>
            </div>
            <div className={settingsStyles.modalBody}>
              <p>
                This resets the Cemetery Showcase heading, playback settings, and slide list back to the 3 official default cemetery slides.
              </p>
            </div>
            <div className={settingsStyles.modalFooter}>
              <button
                type="button"
                className={settingsStyles.btnOutline}
                onClick={() => setResetModalOpen(false)}
                disabled={saving}
              >
                Cancel
              </button>
              <button
                type="button"
                className={settingsStyles.btnGold}
                onClick={handleConfirmReset}
                disabled={saving}
              >
                {saving && <span className={settingsStyles.spinner}></span>}
                Restore Defaults
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
