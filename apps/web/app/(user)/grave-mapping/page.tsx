'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import Image from 'next/image';
import Map2DView from './Map2DView';
import { getDefaultPlotPosition, MAP_HEIGHT, MAP_WIDTH } from '../../(admin)/admin/grave-mapping/mapGeometry';
import { isPublicCemeteryMaps, type PublicCemeteryMap, type PublicGravePlot } from '../../../lib/cemetery-map';
import mapStyles from '../../(admin)/admin/grave-mapping/page.module.css';
import styles from './page.module.css';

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

function isMapPublished(map: PublicCemeteryMap | undefined): map is PublicCemeteryMap {
  return Boolean(map && map.publicationStatus !== 'creating');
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
  const [searchText, setSearchText] = useState('');
  const [searchError, setSearchError] = useState('');
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [isRouteGuideVisible, setIsRouteGuideVisible] = useState(true);
  const [isDetailsOpen, setIsDetailsOpen] = useState(false);
  const [isMapPickerOpen, setIsMapPickerOpen] = useState(false);
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);
  const loadedVersionRef = useRef<{ loaded: boolean; updatedAt: string | null }>({
    loaded: false,
    updatedAt: null,
  });
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState('');
  const [zoom, setZoom] = useState(1);
  const [photoPreview, setPhotoPreview] = useState<{ src: string; alt: string } | null>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const searchFormRef = useRef<HTMLFormElement>(null);
  const mapPickerTriggerRef = useRef<HTMLButtonElement>(null);
  const mapPickerCloseRef = useRef<HTMLButtonElement>(null);
  const mapPickerCurrentRef = useRef<HTMLButtonElement>(null);
  const mapPickerDialogRef = useRef<HTMLElement>(null);

  const refreshMaps = useCallback(async () => {
    try {
      const result = await loadPublicMaps();
      if (
        loadedVersionRef.current.loaded &&
        loadedVersionRef.current.updatedAt === result.updatedAt
      ) {
        setError('');
        setIsLoading(false);
        return;
      }
      const currentMap = result.maps.find(map => map.id === selectedMapId);
      const nextMap = isMapPublished(currentMap)
        ? currentMap
        : result.maps.find(isMapPublished);
      setMaps(result.maps);
      setSelectedMapId(nextMap?.id ?? '');
      setSelectedPlotId(current =>
        nextMap?.plots.some(plot => plot.id === current) ? current : getDefaultPlotId(nextMap) || null,
      );
      loadedVersionRef.current = { loaded: true, updatedAt: result.updatedAt };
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
    if (!isMapPickerOpen) return;
    if (mapPickerCurrentRef.current) mapPickerCurrentRef.current.focus();
    else mapPickerCloseRef.current?.focus();
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setIsMapPickerOpen(false);
        mapPickerTriggerRef.current?.focus();
        return;
      }
      if (event.key === 'Tab') {
        const focusableElements = mapPickerDialogRef.current?.querySelectorAll<HTMLElement>(
          'button:not([disabled])',
        );
        if (!focusableElements?.length) return;
        const firstElement = focusableElements[0];
        const lastElement = focusableElements[focusableElements.length - 1];
        if (!firstElement || !lastElement) return;
        if (event.shiftKey && document.activeElement === firstElement) {
          event.preventDefault();
          lastElement.focus();
        } else if (!event.shiftKey && document.activeElement === lastElement) {
          event.preventDefault();
          firstElement.focus();
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isMapPickerOpen]);

  const selectedMap = maps.find(map => map.id === selectedMapId) ?? null;
  const selectedPlot = selectedMap?.plots.find(plot => plot.id === selectedPlotId) ?? null;
  const activePersonIndex = Math.min(
    selectedPersonIndex,
    Math.max(0, (selectedPlot?.people.length ?? 1) - 1),
  );
  const visiblePlotIds = useMemo(
    () => new Set(selectedMap?.plots.map(plot => plot.id) ?? []),
    [selectedMap],
  );
  const selectMap = (map: PublicCemeteryMap) => {
    if (!isMapPublished(map)) return;
    setSelectedMapId(map.id);
    setSelectedPlotId(getDefaultPlotId(map) || null);
    setSelectedPersonIndex(0);
    setSearchError('');
    setZoom(1);
    setIsDetailsOpen(false);
    setIsMapPickerOpen(false);
    mapPickerTriggerRef.current?.focus();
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
    setIsDetailsOpen(true);
    setSearchError('');
    setIsSearchOpen(false);
  };

  const selectPlot = useCallback((plot: PublicGravePlot) => {
    setSelectedPlotId(plot.id);
    setSelectedPersonIndex(0);
  }, []);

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
        <div className={`${styles.workspace} ${!isDetailsOpen ? styles.detailsClosedWorkspace : ''}`}>
          <section className={styles.mapPanel} aria-label={`${selectedMap.name} map`}>
            <header className={styles.panelHeader}>
              <div className={styles.panelHeading}>
                <span className={styles.panelEyebrow}>MAP VIEW</span>
                <h1>{selectedMap.name}</h1>
                <p>Search a grave, then explore the floorplan.</p>
              </div>
              <div className={styles.mapHeaderActions}>
                <button
                  ref={mapPickerTriggerRef}
                  type="button"
                  className={styles.selectMapButton}
                  onClick={() => setIsMapPickerOpen(true)}
                  aria-haspopup="dialog"
                >
                  <svg aria-hidden="true" viewBox="0 0 20 20" fill="none">
                    <path d="m2.5 5 5-2 5 2 5-2v12l-5 2-5-2-5 2V5Z" />
                    <path d="M7.5 3v12m5-10v12" />
                  </svg>
                  SELECT MAP
                </button>
              </div>
            </header>

            <div className={styles.mapBody}>
              <Map2DView
                map={selectedMap}
                selectedPlotId={selectedPlotId}
                visiblePlotIds={visiblePlotIds}
                isRouteGuideVisible={isRouteGuideVisible}
                zoom={zoom}
                onZoomChange={setZoom}
                onSelectPlot={selectPlot}
                onCloseRouteGuide={() => setIsRouteGuideVisible(false)}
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
                <button
                  type="button"
                  className={styles.routeToggleButton}
                  aria-label={isRouteGuideVisible ? 'Hide walking guide' : 'Show walking guide'}
                  aria-pressed={isRouteGuideVisible}
                  title={isRouteGuideVisible ? 'Hide walking guide' : 'Show walking guide'}
                  onClick={() => setIsRouteGuideVisible(visible => !visible)}
                >
                  <svg aria-hidden="true" viewBox="0 0 24 24" fill="none">
                    <path d="m1.5 22.5 4.2-13h8.1l4.2 13h-16.5Z" fill="currentColor" stroke="none" />
                    <path d="m8.1 11.2-.5 1.6m-.7 2.1-.5 1.6m-.7 2.1-.4 1.2m5.9-8.6.1 1.7m.1 2.1.1 1.7m.1 2.1.1 1.2" stroke="#17130a" strokeLinecap="round" strokeWidth="1.2" />
                    <path d="M16 1.2a5.2 5.2 0 0 0-5.2 5.2c0 3.8 5.2 9.2 5.2 9.2s5.2-5.4 5.2-9.2A5.2 5.2 0 0 0 16 1.2Z" fill="currentColor" stroke="#17130a" strokeWidth="1.2" />
                    <circle cx="16" cy="6.4" r="2.4" fill="#17130a" stroke="none" />
                    <circle cx="16" cy="6.4" r="1.2" fill="currentColor" stroke="none" />
                  </svg>
                </button>
                {searchError && <p className={styles.mapSearchError} role="status">{searchError}</p>}
              </div>

              {selectedPlot && !isDetailsOpen && (
                <button
                  type="button"
                  className={styles.openDetailsButton}
                  onClick={() => setIsDetailsOpen(true)}
                  aria-label={`View details for ${
                    /^\d+$/.test(selectedPlot.label.trim())
                      ? `Grave ${selectedPlot.label.trim()}`
                      : selectedPlot.label
                  }`}
                >
                  <span className={styles.detailsButtonCopy}>
                    <span className={styles.detailsButtonLabel}>
                      {/^\d+$/.test(selectedPlot.label.trim())
                        ? `GRAVE ${selectedPlot.label.trim()}`
                        : selectedPlot.label.toLocaleUpperCase()}
                    </span>
                    <span className={styles.detailsButtonAction}>View grave details</span>
                  </span>
                  <svg className={styles.detailsButtonArrow} aria-hidden="true" viewBox="0 0 20 20" fill="none">
                    <path d="M4 10h11M10 5l5 5-5 5" />
                  </svg>
                </button>
              )}
            </div>

            <footer className={styles.mapFooter}>
              <span><i className={styles.selectedLegendDot} /> Selected location</span>
            </footer>
          </section>

          <aside
            className={`${styles.plotPanel} ${!isDetailsOpen ? styles.detailsClosed : ''} ${
              isDetailsOpen ? styles.mobileDetailsOpen : styles.mobileDetailsClosed
            }`}
            aria-label="Grave details"
          >
            <button
              type="button"
              className={styles.closeDetailsButton}
              onClick={() => setIsDetailsOpen(false)}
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
                  {(selectedPlot.people.length > 1 || isDetailsOpen) && (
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
          <span>
            {maps.length
              ? 'Cemetery maps are being prepared. Please check back soon.'
              : 'No cemetery map has been saved by an administrator yet.'}
          </span>
          {maps.length > 0 && (
            <button
              ref={mapPickerTriggerRef}
              type="button"
              onClick={() => setIsMapPickerOpen(true)}
              aria-haspopup="dialog"
            >
              Select a map
            </button>
          )}
        </div>
      )}
      {isMapPickerOpen && (
        <div
          className={styles.mapPickerBackdrop}
          role="presentation"
          onMouseDown={event => {
            if (event.target === event.currentTarget) {
              setIsMapPickerOpen(false);
              mapPickerTriggerRef.current?.focus();
            }
          }}
        >
          <section
            ref={mapPickerDialogRef}
            className={styles.mapPickerDialog}
            role="dialog"
            aria-modal="true"
            aria-labelledby="map-picker-title"
          >
            <header className={styles.mapPickerDialogHeader}>
              <div>
                <span className={styles.panelEyebrow}>CEMETERY MAPS</span>
                <h2 id="map-picker-title">Select a map</h2>
              </div>
              <button
                ref={mapPickerCloseRef}
                type="button"
                className={styles.mapPickerClose}
                onClick={() => {
                  setIsMapPickerOpen(false);
                  mapPickerTriggerRef.current?.focus();
                }}
                aria-label="Close map selection"
              >
                ×
              </button>
            </header>
            <div className={styles.mapPickerList}>
              {maps.map(map => {
                const mapWidth = Math.max(MAP_WIDTH, map.ground?.width ?? MAP_WIDTH);
                const mapHeight = Math.max(MAP_HEIGHT, map.ground?.height ?? MAP_HEIGHT);
                const occupiedPlotCount = map.occupiedPlotCount ??
                  map.plots.filter(plot => plot.status === 'occupied').length;
                const isCurrentMap = map.id === selectedMapId;
                const isPublished = isMapPublished(map);

                return (
                  <button
                    key={map.id}
                    ref={isCurrentMap && isPublished ? mapPickerCurrentRef : null}
                    type="button"
                    className={`${styles.mapPickerOption} ${isCurrentMap ? styles.mapPickerOptionSelected : ''} ${!isPublished ? styles.mapPickerOptionUnavailable : ''}`}
                    aria-pressed={isCurrentMap}
                    aria-disabled={!isPublished}
                    disabled={!isPublished}
                    onClick={() => selectMap(map)}
                  >
                    <span className={styles.mapPickerPreview} aria-hidden="true">
                      <svg viewBox={`0 0 ${mapWidth} ${mapHeight}`} preserveAspectRatio="xMidYMid meet">
                        {map.roads.map(road => (
                          <polyline
                            key={road.id}
                            points={road.points.map(point => `${point.x},${point.y}`).join(' ')}
                            fill="none"
                            stroke="#d8d1b3"
                            strokeWidth={Math.max(road.width, 5)}
                            strokeLinecap="round"
                            strokeLinejoin="round"
                          />
                        ))}
                        {map.plots.map((plot, index) => {
                          const position = plot.position ?? getDefaultPlotPosition(
                            index,
                            map.id === 'lower-cemetery',
                          );

                          return (
                            <rect
                              key={plot.id}
                              x={position.x}
                              y={position.y}
                              width={position.width}
                              height={position.height}
                              rx="2"
                              fill={plot.people.length
                                ? '#b9c9a7'
                                : plot.status === 'reserved'
                                  ? '#b9d1d2'
                                  : plot.status === 'maintenance'
                                    ? '#d9c58f'
                                    : '#d6d6cb'}
                              transform={position.rotation
                                ? `rotate(${position.rotation} ${position.x + position.width / 2} ${position.y + position.height / 2})`
                                : undefined}
                            />
                          );
                        })}
                      </svg>
                    </span>
                    <span className={styles.mapPickerDetails}>
                      <span className={styles.mapPickerName}>{map.name}</span>
                      <small>
                        {map.plots.length} {map.plots.length === 1 ? 'plot' : 'plots'}
                        <span aria-hidden="true"> · </span>
                        {occupiedPlotCount} occupied
                      </small>
                    </span>
                    <span className={styles.mapPickerState}>
                      {isCurrentMap ? (
                        <span>CURRENT MAP</span>
                      ) : !isPublished ? (
                        <span className={styles.mapPickerUnavailableLabel}>AVAILABLE SOON</span>
                      ) : null}
                    </span>
                  </button>
                );
              })}
            </div>
          </section>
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
