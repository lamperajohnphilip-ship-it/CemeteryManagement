'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import Image from 'next/image';
import Map2DView from './Map2DView';
import { isPublicCemeteryMaps, type PublicCemeteryMap, type PublicGravePlot } from '../../../lib/cemetery-map';
import mapStyles from '../../(admin)/admin/grave-mapping/page.module.css';
import styles from './page.module.css';

const MIN_ZOOM = 1;
const MAX_ZOOM = 5;

interface PublicMapResponse {
  success?: boolean;
  maps?: unknown;
  updatedAt?: string | null;
  error?: string;
}

async function loadPublicMaps(): Promise<{ maps: PublicCemeteryMap[]; updatedAt: string | null }> {
  const response = await fetch('/api/cemetery-layout', { cache: 'no-store' });
  let result: PublicMapResponse;
  try {
    result = await response.json() as PublicMapResponse;
  } catch {
    throw new Error('The map service returned an invalid response.');
  }
  if (!response.ok || !result.success) {
    throw new Error(result.error || 'Could not load the cemetery map.');
  }
  if (!isPublicCemeteryMaps(result.maps)) {
    throw new Error('The cemetery map data has an unexpected format.');
  }
  return {
    maps: result.maps,
    updatedAt: typeof result.updatedAt === 'string' ? result.updatedAt : null,
  };
}

function getDefaultPlotId(map: PublicCemeteryMap | undefined): string {
  return map?.plots.find(plot => plot.people.length > 0)?.id ?? map?.plots[0]?.id ?? '';
}

function formatPersonDate(value: string): string {
  if (!value) return 'Not recorded';
  const [year, month, day] = value.split('-').map(Number);
  if (!year || !month || !day) return value;
  return new Date(year, month - 1, day).toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

export default function MappingPage() {
  const [maps, setMaps] = useState<PublicCemeteryMap[]>([]);
  const [selectedMapId, setSelectedMapId] = useState('');
  const [selectedPlotId, setSelectedPlotId] = useState<string | null>(null);
  const [selectedPersonIndex, setSelectedPersonIndex] = useState(0);
  const [focusPlotId, setFocusPlotId] = useState<string | null>(null);
  const [focusRevision, setFocusRevision] = useState(0);
  const [searchText, setSearchText] = useState('');
  const [searchError, setSearchError] = useState('');
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [isMobileDetailsOpen, setIsMobileDetailsOpen] = useState(false);
  const [statusFilter, setStatusFilter] = useState('all');
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState('');
  const [zoom, setZoom] = useState(1);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [fullscreenError, setFullscreenError] = useState('');
  const [photoPreview, setPhotoPreview] = useState<{ src: string; alt: string } | null>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const mapBodyRef = useRef<HTMLDivElement>(null);
  const searchFormRef = useRef<HTMLFormElement>(null);

  const refreshMaps = useCallback(async () => {
    try {
      const result = await loadPublicMaps();
      const nextMap = result.maps.find(map => map.id === selectedMapId) ?? result.maps[0];
      setMaps(result.maps);
      setSelectedMapId(nextMap?.id ?? '');
      setSelectedPlotId(current =>
        nextMap?.plots.some(plot => plot.id === current) ? current : getDefaultPlotId(nextMap) || null,
      );
      setUpdatedAt(result.updatedAt);
      setError('');
      setIsLoading(false);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : 'Could not load the cemetery map.');
      setIsLoading(false);
    }
  }, [selectedMapId]);

  useEffect(() => {
    void refreshMaps();
    const timer = window.setInterval(() => void refreshMaps(), 15000);
    window.addEventListener('focus', refreshMaps);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', refreshMaps);
    };
  }, [refreshMaps]);

  useEffect(() => {
    if (isSearchOpen) searchInputRef.current?.focus();
  }, [isSearchOpen]);

  useEffect(() => {
    const updateFullscreen = () => {
      setIsFullscreen(document.fullscreenElement === mapBodyRef.current);
    };
    document.addEventListener('fullscreenchange', updateFullscreen);
    return () => document.removeEventListener('fullscreenchange', updateFullscreen);
  }, []);

  const selectedMap = maps.find(map => map.id === selectedMapId) ?? null;
  const selectedPlot = selectedMap?.plots.find(plot => plot.id === selectedPlotId) ?? null;
  const activePersonIndex = Math.min(
    selectedPersonIndex,
    Math.max(0, (selectedPlot?.people.length ?? 1) - 1),
  );
  const visiblePlotIds = useMemo(
    () => new Set(
      selectedMap?.plots
        .filter(plot => statusFilter === 'all' || plot.status === statusFilter)
        .map(plot => plot.id) ?? [],
    ),
    [selectedMap, statusFilter],
  );
  const selectMap = (map: PublicCemeteryMap) => {
    setSelectedMapId(map.id);
    setSelectedPlotId(getDefaultPlotId(map) || null);
    setSelectedPersonIndex(0);
    setFocusPlotId(null);
    setFocusRevision(revision => revision + 1);
    setSearchError('');
    setZoom(1);
    setIsMobileDetailsOpen(false);
  };

  const searchGraves = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const query = searchText.trim().toLocaleLowerCase().replace(/^grave\s*/i, '');
    if (!query) {
      setSearchError('Enter a grave number or resident name to search.');
      return;
    }

    const match = selectedMap?.plots.find(plot =>
        plot.label.toLocaleLowerCase().includes(query) ||
        plot.id.toLocaleLowerCase().includes(query) ||
        plot.people.some(person => person.name.toLocaleLowerCase().includes(query)),
      );

    if (!match) {
      setSearchError('No graves match your search.');
      return;
    }
    const matchedPersonIndex = match.people.findIndex(person =>
      person.name.toLocaleLowerCase().includes(query),
    );
    setSelectedPlotId(match.id);
    setSelectedPersonIndex(Math.max(0, matchedPersonIndex));
    setFocusPlotId(match.id);
    setFocusRevision(revision => revision + 1);
    setStatusFilter('all');
    setSearchError('');
    setZoom(1.35);
    setIsSearchOpen(false);
    setIsMobileDetailsOpen(true);
  };

  const selectPlot = (plot: PublicGravePlot) => {
    setSelectedPlotId(plot.id);
    setSelectedPersonIndex(0);
    setIsMobileDetailsOpen(true);
  };

  const toggleFullscreen = async () => {
    setFullscreenError('');
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else {
        await mapBodyRef.current?.requestFullscreen();
      }
    } catch (fullscreenFailure) {
      setFullscreenError(
        fullscreenFailure instanceof Error
          ? fullscreenFailure.message
          : 'Could not change fullscreen mode.',
      );
    }
  };

  return (
    <main className={styles.page}>
      {isLoading ? (
        <div className={styles.statusMessage} role="status">Loading cemetery map…</div>
      ) : error ? (
        <div className={styles.statusMessage} role="alert">
          <span>{error}</span>
          <button type="button" onClick={() => void refreshMaps()}>Retry</button>
        </div>
      ) : selectedMap ? (
        <div className={styles.workspace}>
          <section className={styles.mapPanel} aria-label="Cemetery layout">
            <header className={styles.panelHeader}>
              <div className={styles.panelHeading}>
                <span className={styles.panelEyebrow}>MAP VIEW</span>
                <h1>Cemetery layout</h1>
                <p>{selectedMap.name} · Search a grave, then explore the floorplan.</p>
              </div>
              <div className={styles.mapHeaderActions}>
                {maps.length > 1 && (
                  <label className={styles.mapPicker}>
                    <span className={styles.srOnly}>Cemetery map</span>
                    <select
                      value={selectedMapId}
                      onChange={event => {
                        const map = maps.find(item => item.id === event.target.value);
                        if (map) selectMap(map);
                      }}
                    >
                      {maps.map(map => <option key={map.id} value={map.id}>{map.name}</option>)}
                    </select>
                  </label>
                )}
                <label className={styles.statusFilter}>
                  <span>Show</span>
                  <select
                    value={statusFilter}
                    onChange={event => setStatusFilter(event.target.value)}
                    aria-label="Filter map by grave status"
                  >
                    <option value="all">All statuses</option>
                    <option value="available">Available</option>
                    <option value="occupied">Occupied</option>
                    <option value="reserved">Reserved</option>
                    <option value="maintenance">Maintenance</option>
                  </select>
                </label>
                <span className={styles.readOnlyBadge}>VIEW ONLY</span>
              </div>
            </header>

            <div className={styles.mapBody} ref={mapBodyRef}>
              <Map2DView
                map={selectedMap}
                selectedPlotId={selectedPlotId}
                focusPlotId={focusPlotId}
                focusRevision={focusRevision}
                visiblePlotIds={visiblePlotIds}
                zoom={zoom}
                onZoomChange={setZoom}
                onSelectPlot={selectPlot}
              />
              <div
                className={styles.mapSearchOverlay}
                data-map-control="true"
                onPointerDown={event => event.stopPropagation()}
              >
                <form
                  ref={searchFormRef}
                  className={`${styles.mapSearch} ${isSearchOpen ? styles.mapSearchOpen : ''}`}
                  onSubmit={searchGraves}
                  onKeyDown={event => {
                    if (event.key === 'Escape') {
                      setIsSearchOpen(false);
                      setSearchError('');
                    }
                  }}
                  role="search"
                >
                  {isSearchOpen && (
                    <input
                      ref={searchInputRef}
                      type="search"
                      value={searchText}
                      onChange={event => {
                        setSearchText(event.target.value);
                        setSearchError('');
                      }}
                      placeholder="Search grave number or name"
                      aria-label="Search grave number or name"
                    />
                  )}
                  {isSearchOpen && searchText && (
                    <button
                      type="button"
                      className={styles.clearSearch}
                      onClick={() => {
                        setSearchText('');
                        setSearchError('');
                        searchInputRef.current?.focus();
                      }}
                      aria-label="Clear search"
                    >
                      ×
                    </button>
                  )}
                  <button
                    type="button"
                    className={styles.findButton}
                    onClick={() => {
                      if (isSearchOpen && searchText.trim()) {
                        searchFormRef.current?.requestSubmit();
                        return;
                      }
                      setIsSearchOpen(open => !open);
                      setSearchError('');
                    }}
                    aria-label={
                      isSearchOpen
                        ? searchText.trim() ? 'Search graves' : 'Close grave search'
                        : 'Open grave search'
                    }
                    aria-expanded={isSearchOpen}
                    title={
                      isSearchOpen
                        ? searchText.trim() ? 'Search graves' : 'Close grave search'
                        : 'Search graves'
                    }
                  >
                    <svg className={styles.searchIcon} aria-hidden="true" viewBox="0 0 20 20" fill="none">
                      <circle cx="8.75" cy="8.75" r="5.75" />
                      <path d="m13 13 4 4" />
                    </svg>
                  </button>
                </form>
                {searchError && <p className={styles.mapSearchError} role="status">{searchError}</p>}
              </div>

              <div className={styles.mapControls} aria-label="Map zoom controls">
                <button type="button" onClick={() => setZoom(value => Math.min(MAX_ZOOM, value * 1.25))} aria-label="Zoom in" title="Zoom in">+</button>
                <span aria-live="polite">{Math.round(zoom * 100)}%</span>
                <button type="button" onClick={() => setZoom(value => Math.max(MIN_ZOOM, value * 0.8))} aria-label="Zoom out" title="Zoom out">−</button>
                <i aria-hidden="true" />
                <button type="button" onClick={() => { setZoom(1); setFocusPlotId(null); setFocusRevision(revision => revision + 1); }} aria-label="Show entire map" title="Show entire map">
                  <svg aria-hidden="true" viewBox="0 0 20 20"><path d="M3 8V3h5M12 3h5v5M17 12v5h-5M8 17H3v-5" /></svg>
                </button>
                <button type="button" onClick={() => void toggleFullscreen()} aria-label={isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'} title={isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}>
                  {isFullscreen ? '⤢' : '⛶'}
                </button>
              </div>
              {selectedPlot && !isMobileDetailsOpen && (
                <button
                  type="button"
                  className={styles.openDetailsButton}
                  onClick={() => setIsMobileDetailsOpen(true)}
                >
                  View grave details
                </button>
              )}
              {fullscreenError && <p className={styles.fullscreenError} role="alert">{fullscreenError}</p>}
            </div>

            <footer className={styles.mapFooter}>
              <span><i className={`${styles.legendDot} ${styles.available}`} /> Available</span>
              <span><i className={`${styles.legendDot} ${styles.occupied}`} /> Occupied</span>
              <span><i className={`${styles.legendDot} ${styles.reserved}`} /> Reserved</span>
              <span><i className={`${styles.legendDot} ${styles.maintenance}`} /> Maintenance</span>
              <span><i className={styles.selectedLegendDot} /> Selected location</span>
            </footer>
          </section>

          <aside
            className={`${styles.plotPanel} ${isMobileDetailsOpen ? styles.mobileDetailsOpen : styles.mobileDetailsClosed}`}
            aria-label="Grave details"
          >
            <button
              type="button"
              className={styles.closeDetailsButton}
              onClick={() => setIsMobileDetailsOpen(false)}
              aria-label="Hide grave details"
              title="Hide grave details"
            >
              ×
            </button>
            {selectedPlot ? (
              <>
                <div className={styles.peopleList}>
                  {selectedPlot.people.length ? selectedPlot.people.map((person, index) => (
                    index === activePersonIndex ? (
                    <article className={mapStyles.personCard} key={person.id}>
                      <button
                        type="button"
                        className={mapStyles.personPhotoButton}
                        onClick={() => setPhotoPreview({
                          src: person.photoDataUrl || '/grave-default.jpg',
                          alt: person.name ? `Memorial image for ${person.name}` : 'Memorial image',
                        })}
                        aria-label={`View memorial image for ${person.name || 'resident'}`}
                      >
                        <Image
                          className={`${mapStyles.personPhoto} ${person.photoDataUrl ? '' : mapStyles.defaultPersonPhoto}`}
                          src={person.photoDataUrl || '/grave-default.jpg'}
                          alt={person.name ? `Memorial image for ${person.name}` : 'Memorial image'}
                          fill
                          sizes="(max-width: 800px) 90vw, 28vw"
                          unoptimized
                          loading={index === 0 ? 'eager' : 'lazy'}
                        />
                        <span className={mapStyles.personPhotoLabel}>
                          {person.photoDataUrl ? 'Resident photo' : 'Memorial image'}
                        </span>
                        <span className={mapStyles.photoViewHint}>View photo</span>
                      </button>
                      <div className={mapStyles.personInfo}>
                        <div className={mapStyles.personDataHeading}>
                          <span className={mapStyles.personGraveLabel}>
                            {selectedPlot.label}{index ? `.${index}` : ''}
                          </span>
                          <span className={mapStyles.memorialFixedText}>IN LOVING MEMORY OF</span>
                          <strong className={mapStyles.memorialPersonName}>{person.name || 'Name not entered'}</strong>
                        </div>
                        <div className={mapStyles.personData}>
                          <span><small>Born</small><strong>{formatPersonDate(person.birthDate)}</strong></span>
                          <span><small>Died</small><strong>{formatPersonDate(person.deathDate)}</strong></span>
                        </div>
                        {person.memorialText?.trim() && (
                          <div className={mapStyles.memorialHeading}>
                            <p className={mapStyles.memorialText}>{person.memorialText.trim()}</p>
                          </div>
                        )}
                      </div>
                    </article>
                    ) : null
                  )) : (
                    <p className={styles.emptyPeople}>
                      No resident details are recorded for this grave.
                    </p>
                  )}
                  {(selectedPlot.people.length > 1 || isMobileDetailsOpen) && (
                    <nav className={styles.personPagination} aria-label="Grave resident details">
                    {selectedPlot.people.length > 1 && (
                      <>
                      <button
                        type="button"
                        onClick={() => setSelectedPersonIndex(Math.max(0, activePersonIndex - 1))}
                        disabled={activePersonIndex === 0}
                        aria-label="Previous resident"
                      >
                        ‹
                      </button>
                      <span aria-live="polite">
                        {activePersonIndex + 1} of {selectedPlot.people.length}
                      </span>
                      <button
                        type="button"
                        onClick={() => setSelectedPersonIndex(Math.min(selectedPlot.people.length - 1, activePersonIndex + 1))}
                        disabled={activePersonIndex >= selectedPlot.people.length - 1}
                        aria-label="Next resident"
                      >
                        ›
                      </button>
                      </>
                    )}
                    </nav>
                  )}
                </div>
              </>
            ) : (
              <p className={styles.emptyPeople}>Select a grave on the map or search by grave number or resident name.</p>
            )}
            <div className={styles.panelConnection}>
              <i />
              {updatedAt
                ? `Connected · updated ${new Date(updatedAt).toLocaleString()}`
                : 'Connected to admin map'}
            </div>
          </aside>
        </div>
      ) : (
        <div className={styles.statusMessage}>
          No cemetery map has been saved by an administrator yet.
        </div>
      )}
      {photoPreview && (
        <div className={styles.photoPreviewBackdrop} role="presentation" onClick={() => setPhotoPreview(null)}>
          <button
            type="button"
            className={styles.photoPreviewClose}
            aria-label="Close image preview"
            onClick={() => setPhotoPreview(null)}
          >
            ×
          </button>
          <div className={styles.photoPreviewImage} onClick={event => event.stopPropagation()}>
            <Image
              src={photoPreview.src}
              alt={photoPreview.alt}
              fill
              sizes="92vw"
              unoptimized
              style={{ objectFit: 'contain' }}
            />
          </div>
        </div>
      )}
    </main>
  );
}
