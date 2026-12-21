'use client';

import Image from 'next/image';
import Link from 'next/link';
import { useCallback, useEffect, useMemo, useState } from 'react';
import styles from './VideoSlideshow.module.css';
import {
  DEFAULT_CEMETERY_SHOWCASE_CONFIG,
  normalizeShowcaseConfig,
  type CemeteryShowcaseConfig,
} from '../lib/cemetery-showcase';

export default function VideoSlideshow({ embedded = false }: { embedded?: boolean }) {
  const [config, setConfig] = useState<CemeteryShowcaseConfig>(DEFAULT_CEMETERY_SHOWCASE_CONFIG);
  const [activeIndex, setActiveIndex] = useState(0);
  const [autoPlay, setAutoPlay] = useState(DEFAULT_CEMETERY_SHOWCASE_CONFIG.autoPlay);
  const [lightboxOpen, setLightboxOpen] = useState(false);

  // Hydrate live admin-managed Cemetery Showcase settings from /api/settings/public
  useEffect(() => {
    let active = true;
    fetch('/api/settings/public', { cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!active || !data?.showcaseConfig) return;
        const normalized = normalizeShowcaseConfig(data.showcaseConfig);
        setConfig(normalized);
        setAutoPlay(normalized.autoPlay);
        setActiveIndex(0);
      })
      .catch(() => {
        // Keep defaults gracefully if network fetch fails
      });
    return () => {
      active = false;
    };
  }, []);

  const visibleSlides = useMemo(
    () => config.slides.filter((slide) => slide.enabled),
    [config.slides]
  );

  const safeIndex = visibleSlides.length > 0 ? activeIndex % visibleSlides.length : 0;
  const activeSlide = visibleSlides[safeIndex] ?? visibleSlides[0];
  const autoAdvanceMs = Math.max(3000, Math.round(config.autoAdvanceSeconds * 1000));

  const goPrev = useCallback(() => {
    if (visibleSlides.length <= 1) return;
    setActiveIndex((prev) => (prev - 1 + visibleSlides.length) % visibleSlides.length);
  }, [visibleSlides.length]);

  const goNext = useCallback(() => {
    if (visibleSlides.length <= 1) return;
    setActiveIndex((prev) => (prev + 1) % visibleSlides.length);
  }, [visibleSlides.length]);

  // Gentle auto-tour cycling (pauses while fullscreen lightbox is open or paused by user)
  useEffect(() => {
    if (!config.enabled || !autoPlay || lightboxOpen || visibleSlides.length <= 1) return;
    const timer = setInterval(() => {
      setActiveIndex((prev) => (prev + 1) % visibleSlides.length);
    }, autoAdvanceMs);
    return () => clearInterval(timer);
  }, [config.enabled, autoPlay, lightboxOpen, safeIndex, visibleSlides.length, autoAdvanceMs]);

  // Keyboard shortcuts when lightbox is open
  useEffect(() => {
    if (!lightboxOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setLightboxOpen(false);
      else if (e.key === 'ArrowLeft') goPrev();
      else if (e.key === 'ArrowRight') goNext();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKey);
    };
  }, [lightboxOpen, goPrev, goNext]);

  if (!config.enabled || !activeSlide) {
    return null;
  }

  const isGifOrExternal =
    activeSlide.mediaType === 'gif' || activeSlide.src.startsWith('https://');

  return (
    <section
      id="video-tour"
      className={`${styles.section} ${embedded ? styles.sectionEmbedded : ''}`}
      aria-label={config.sectionTitle || 'Cemetery showcase'}
    >
      <div className={styles.container}>
        {/* Cinema Showcase Frame */}
        <div className={styles.cinemaCard}>
          <div className={styles.viewer}>
            {/* Top-left live aerial pill */}
            <div className={styles.topOverlay}>
              <span className={styles.badge}>
                <span className={styles.badgeDot} aria-hidden="true" />
                {activeSlide.tag}
              </span>

              <div className={styles.topTools}>
                {visibleSlides.length > 1 && (
                  <button
                    type="button"
                    className={styles.toolBtn}
                    onClick={() => setAutoPlay((v) => !v)}
                    aria-label={autoPlay ? 'Pause auto tour' : 'Play auto tour'}
                    title={autoPlay ? 'Pause tour' : 'Play tour'}
                  >
                    {autoPlay ? (
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                        <rect x="6" y="4" width="4" height="16" rx="1" />
                        <rect x="14" y="4" width="4" height="16" rx="1" />
                      </svg>
                    ) : (
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                        <polygon points="6 4 20 12 6 20 6 4" />
                      </svg>
                    )}
                    <span>{autoPlay ? 'Auto Tour' : 'Paused'}</span>
                  </button>
                )}

                <button
                  type="button"
                  className={styles.toolBtn}
                  onClick={() => setLightboxOpen(true)}
                  aria-label="Expand showcase fullscreen"
                  title="Theater view"
                >
                  <svg
                    width="14"
                    height="14"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <polyline points="15 3 21 3 21 9" />
                    <polyline points="9 21 3 21 3 15" />
                    <line x1="21" y1="3" x2="14" y2="10" />
                    <line x1="3" y1="21" x2="10" y2="14" />
                  </svg>
                  <span>Expand</span>
                </button>
              </div>
            </div>

            {/* Active Visual (GIF/Video plays smoothly; static views get gentle aerial drift) */}
            <div key={activeSlide.id} className={styles.mediaStage}>
              {activeSlide.mediaType === 'video' ? (
                <video
                  src={activeSlide.src}
                  className={`${styles.image} ${activeSlide.fit === 'cover' ? styles.imageCover : styles.imageContain
                    }`}
                  style={{ width: '100%', height: '100%' }}
                  autoPlay
                  loop
                  muted
                  playsInline
                />
              ) : (
                <Image
                  className={`${styles.image} ${activeSlide.fit === 'cover' ? styles.imageCover : styles.imageContain
                    } ${activeSlide.mediaType === 'image' ? styles.kenBurns : ''}`}
                  src={activeSlide.src}
                  alt={activeSlide.alt || activeSlide.title}
                  fill
                  unoptimized={isGifOrExternal}
                  priority={safeIndex === 0}
                  sizes="(max-width: 1020px) 100vw, 1020px"
                />
              )}
            </div>

            {/* Prev / Next Floating Controls */}
            {visibleSlides.length > 1 && (
              <>
                <button
                  type="button"
                  className={`${styles.navArrow} ${styles.navPrev}`}
                  onClick={goPrev}
                  aria-label="Previous showcase view"
                >
                  ‹
                </button>
                <button
                  type="button"
                  className={`${styles.navArrow} ${styles.navNext}`}
                  onClick={goNext}
                  aria-label="Next showcase view"
                >
                  ›
                </button>
              </>
            )}

            {/* Bottom Glass Caption & Map CTA */}
            <div className={styles.captionBar}>
              <div className={styles.captionCopy}>
                <span className={styles.captionIndex}>
                  {String(safeIndex + 1).padStart(2, '0')} / {String(visibleSlides.length).padStart(2, '0')}
                </span>
                <h3 className={styles.captionTitle}>{activeSlide.title}</h3>
                {activeSlide.subtitle && <p className={styles.captionSub}>{activeSlide.subtitle}</p>}
              </div>

              {config.showExploreMapCta && (
                <Link href="/grave-mapping" className={styles.mapCtaBtn}>
                  Explore Interactive Map →
                </Link>
              )}
            </div>

            {/* Animated Tour Progress Bar */}
            {visibleSlides.length > 1 && (
              <div className={styles.progressTrack} aria-hidden="true">
                <div
                  key={`${activeSlide.id}-${autoPlay ? 'play' : 'pause'}-${autoAdvanceMs}`}
                  className={`${styles.progressFill} ${autoPlay && !lightboxOpen ? styles.progressRunning : ''}`}
                  style={{ animationDuration: `${autoAdvanceMs}ms` }}
                />
              </div>
            )}
          </div>

          {/* Interactive Filmstrip Selector Cards */}
          {visibleSlides.length > 1 && (
            <div className={styles.filmstrip} role="tablist" aria-label="Choose cemetery showcase view">
              {visibleSlides.map((slide, index) => {
                const isActive = index === safeIndex;
                const thumbUnoptimized =
                  slide.mediaType === 'gif' || slide.src.startsWith('https://');
                return (
                  <button
                    key={slide.id}
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    className={`${styles.thumbCard} ${isActive ? styles.thumbCardActive : ''}`}
                    onClick={() => setActiveIndex(index)}
                  >
                    <div className={styles.thumbPreview}>
                      {slide.mediaType === 'video' ? (
                        <video
                          src={slide.src}
                          muted
                          playsInline
                          className={styles.thumbImg}
                          style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                        />
                      ) : (
                        <Image
                          src={slide.src}
                          alt={slide.alt || slide.title}
                          fill
                          unoptimized={thumbUnoptimized}
                          sizes="140px"
                          className={styles.thumbImg}
                        />
                      )}
                      {slide.mediaType === 'gif' && <span className={styles.gifChip}>GIF</span>}
                      {slide.mediaType === 'video' && <span className={styles.gifChip}>VID</span>}
                    </div>
                    <div className={styles.thumbInfo}>
                      <span className={styles.thumbNum}>
                        {String(index + 1).padStart(2, '0')} · {slide.highlight}
                      </span>
                      <span className={styles.thumbTitle}>{slide.title}</span>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Fullscreen Theater Lightbox */}
      {lightboxOpen && (
        <div
          className={styles.lightboxBackdrop}
          role="dialog"
          aria-modal="true"
          aria-label={activeSlide.title}
          onClick={() => setLightboxOpen(false)}
        >
          <div className={styles.lightboxInner} onClick={(e) => e.stopPropagation()}>
            <div className={styles.lightboxHeader}>
              <div>
                <span className={styles.lightboxTag}>{activeSlide.tag}</span>
                <h3 className={styles.lightboxTitle}>{activeSlide.title}</h3>
              </div>
              <button
                type="button"
                className={styles.lightboxClose}
                onClick={() => setLightboxOpen(false)}
                aria-label="Close fullscreen showcase"
              >
                ×
              </button>
            </div>

            <div className={styles.lightboxStage}>
              {activeSlide.mediaType === 'video' ? (
                <video
                  src={activeSlide.src}
                  className={styles.lightboxImg}
                  style={{ width: '100%', height: '100%', objectFit: 'contain' }}
                  autoPlay
                  loop
                  muted
                  controls
                  playsInline
                />
              ) : (
                <Image
                  src={activeSlide.src}
                  alt={activeSlide.alt || activeSlide.title}
                  fill
                  unoptimized={isGifOrExternal}
                  sizes="95vw"
                  className={styles.lightboxImg}
                />
              )}
              {visibleSlides.length > 1 && (
                <>
                  <button
                    type="button"
                    className={`${styles.navArrow} ${styles.navPrev}`}
                    onClick={goPrev}
                    aria-label="Previous view"
                  >
                    ‹
                  </button>
                  <button
                    type="button"
                    className={`${styles.navArrow} ${styles.navNext}`}
                    onClick={goNext}
                    aria-label="Next view"
                  >
                    ›
                  </button>
                </>
              )}
            </div>

            <div className={styles.lightboxFooter}>
              <span>{activeSlide.subtitle}</span>
              <span>
                {String(safeIndex + 1).padStart(2, '0')} / {String(visibleSlides.length).padStart(2, '0')}
              </span>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
