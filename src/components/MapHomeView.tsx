import React, { useCallback, useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import {
  ArrowLeft,
  ArrowRight,
  Clock,
  LocateFixed,
  MapPin,
  Navigation,
  Plug,
  Plus,
  Power,
  QrCode,
  Wallet,
} from 'lucide-react';

interface Connector {
  id?: number;
  connectorId: number;
  label?: string;
  imageUrl?: string;
  type: 'CCS2' | 'GB/T' | 'Type2' | 'CHAdeMO';
  maxPowerKw: number;
  currentPowerKw?: number;
  status: string;
  tariffPerKwh: number;
  activeInfo?: {
    isOwner: boolean;
    estimatedMinutesRemaining: number | null;
    currentSocPercent: number;
  };
}

interface Station {
  id: string;
  stationId: string;
  pileNumber?: string;
  imageUrl?: string;
  name: string;
  address: string;
  latitude: number;
  longitude: number;
  distanceKm?: number;
  isOnline: boolean;
  connectors: Connector[];
}

export interface MapHomeViewProps {
  stations: Station[];
  selectedStation: Station;
  selectedConnectorId: number;
  walletBalance: number;
  onSelectStation: (stationId: string, firstConnectorId: number) => void;
  onSelectConnector: (connectorId: number) => void;
  onStartCharging: (station: any, connectorId: number) => void;
  onOpenNavigation: (station: any) => void;
  onOpenTopup: () => void;
  onOpenQrScanner?: () => void;
}

function formatDistance(meters: number) {
  if (!Number.isFinite(meters) || meters <= 0) return '1.4 km';
  if (meters < 1000) return `${Math.max(50, Math.round(meters / 10) * 10)} m`;
  return `${(meters / 1000).toFixed(1)} km`;
}

function formatDuration(seconds: number) {
  if (!Number.isFinite(seconds) || seconds <= 0) return '4 min';
  const mins = Math.max(1, Math.round(seconds / 60));
  if (mins < 60) return `${mins} min`;
  const hrs = Math.floor(mins / 60);
  const rem = mins % 60;
  return rem > 0 ? `${hrs} hr ${rem} min` : `${hrs} hr`;
}

export const MapHomeView: React.FC<MapHomeViewProps> = ({
  stations,
  selectedStation,
  selectedConnectorId,
  walletBalance,
  onSelectStation,
  onSelectConnector,
  onStartCharging,
  onOpenNavigation,
  onOpenTopup,
  onOpenQrScanner,
}) => {
  const mapElRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const tileLayerRef = useRef<L.TileLayer | null>(null);
  const originMarkerRef = useRef<L.Marker | null>(null);
  const stationMarkersRef = useRef<L.Marker[]>([]);
  const routeCasingRef = useRef<L.Polyline | null>(null);
  const routeLineRef = useRef<L.Polyline | null>(null);

  const [origin, setOrigin] = useState<{ lat: number; lng: number } | null>(null);
  const [gpsState, setGpsState] = useState<'locating' | 'ready' | 'denied'>('locating');
  const [routeSummary, setRouteSummary] = useState<{
    distanceMeters: number;
    durationSeconds: number;
    geometry: [number, number][];
  } | null>(null);
  const [routeLoading, setRouteLoading] = useState(false);
  const [showStations, setShowStations] = useState(false);
  const [hasPickedStation, setHasPickedStation] = useState(false);
  const [pickedConnectorId, setPickedConnectorId] = useState<number | null>(null);

  const requestGps = useCallback(() => {
    if (!navigator.geolocation) {
      setGpsState('denied');
      return;
    }
    setGpsState('locating');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setOrigin({ lat: pos.coords.latitude, lng: pos.coords.longitude });
        setGpsState('ready');
      },
      () => setGpsState('denied'),
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 15000 }
    );
  }, []);

  useEffect(() => {
    requestGps();
  }, [requestGps]);

  // Initialize Leaflet map centered on Greenwood Event Center with Bolt-style Wilpower branded tiles
  useEffect(() => {
    if (!mapElRef.current || mapRef.current) return;
    const map = L.map(mapElRef.current, {
      center: [selectedStation.latitude, selectedStation.longitude],
      zoom: 15,
      zoomControl: false,
      attributionControl: false,
    });

    tileLayerRef.current = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
    }).addTo(map);
    L.control.zoom({ position: 'bottomright' }).addTo(map);

    mapRef.current = map;
    const t1 = window.setTimeout(() => map.invalidateSize(), 100);
    const t2 = window.setTimeout(() => map.invalidateSize(), 350);
    const observer =
      typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => map.invalidateSize()) : null;
    if (observer && mapElRef.current) observer.observe(mapElRef.current);

    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
      observer?.disconnect();
      map.remove();
      mapRef.current = null;
      tileLayerRef.current = null;
      originMarkerRef.current = null;
      stationMarkersRef.current = [];
      routeCasingRef.current = null;
      routeLineRef.current = null;
    };
  }, []);

  // Render station pins on map
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    stationMarkersRef.current.forEach((m) => m.remove());
    stationMarkersRef.current = [];

    stations.forEach((st, idx) => {
      const isSelected = st.id === selectedStation.id;
      // Slight visual offset if two stations share exact coordinates so both pins are clickable
      const latOffset = idx === 1 ? 0.00018 : 0;
      const lngOffset = idx === 1 ? 0.00018 : 0;
      const icon = L.divIcon({
        className: 'wp-home-pin-wrap',
        html: `<div class="wp-home-pin wp-studio-map-pin ${isSelected ? 'is-selected' : ''}"><svg width="36" height="36" viewBox="0 0 36 36" fill="none" xmlns="http://www.w3.org/2000/svg"><rect x="2" y="2" width="32" height="32" rx="10" fill="${isSelected ? '#A8F614' : '#16191D'}" stroke="${isSelected ? '#16191D' : '#FFFFFF'}" stroke-width="2"/><path d="M15 11.5V15.5M21 11.5V15.5M13 15.5H23V18C23 20.761 20.761 23 18 23C15.239 23 13 20.761 13 18V15.5ZM18 23V26" stroke="${isSelected ? '#111317' : '#A8F614'}" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"/></svg></div>`,
        iconSize: [36, 36],
        iconAnchor: [18, 18],
      });
      const marker = L.marker([st.latitude + latOffset, st.longitude + lngOffset], {
        icon,
        zIndexOffset: isSelected ? 400 : 200,
      })
        .addTo(map)
        .bindTooltip(st.name, { direction: 'top', offset: [0, -44] });
      marker.on('click', () => {
        onSelectStation(st.id, st.connectors[0]?.connectorId || 1);
      });
      stationMarkersRef.current.push(marker);
    });
  }, [stations, selectedStation.id, onSelectStation]);

  // Render user GPS puck
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !origin) return;
    const icon = L.divIcon({
      className: 'wp-route-origin',
      html: '<div class="wp-gps-puck"><span></span></div>',
      iconSize: [30, 30],
      iconAnchor: [15, 15],
    });
    if (!originMarkerRef.current) {
      originMarkerRef.current = L.marker([origin.lat, origin.lng], { icon, zIndexOffset: 500 })
        .addTo(map)
        .bindTooltip('You are here', { direction: 'top', offset: [0, -12] });
    } else {
      originMarkerRef.current.setLatLng([origin.lat, origin.lng]);
    }
  }, [origin]);

  // Automatically fetch & draw real road-snapped OSRM route from user GPS to Greenwood Event Center
  useEffect(() => {
    if (!origin) return;
    const controller = new AbortController();
    setRouteLoading(true);
    const url =
      `https://router.project-osrm.org/route/v1/driving/${origin.lng},${origin.lat};` +
      `${selectedStation.longitude},${selectedStation.latitude}?overview=full&geometries=geojson`;

    fetch(url, { signal: controller.signal })
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error('OSRM failed'))))
      .then((data) => {
        const first = data?.routes?.[0];
        if (!first?.geometry?.coordinates?.length) return;
        setRouteSummary({
          distanceMeters: first.distance,
          durationSeconds: first.duration,
          geometry: first.geometry.coordinates,
        });
      })
      .catch(() => {
        // Keep map usable even if offline
      })
      .finally(() => setRouteLoading(false));

    return () => controller.abort();
  }, [origin, selectedStation.latitude, selectedStation.longitude]);

  // Draw the road-snapped route line & fit bounds
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !routeSummary?.geometry?.length) return;
    routeCasingRef.current?.remove();
    routeLineRef.current?.remove();

    const pts = routeSummary.geometry.map(([lng, lat]) => [lat, lng] as [number, number]);
    const isLight = typeof document !== 'undefined' && document.documentElement.getAttribute('data-wp-theme') !== 'night';
    routeCasingRef.current = L.polyline(pts, {
      color: isLight ? 'rgba(255,255,255,0.85)' : '#07110b',
      weight: 8,
      opacity: 0.85,
      lineCap: 'round',
      lineJoin: 'round',
    }).addTo(map);
    routeLineRef.current = L.polyline(pts, {
      color: isLight ? '#181C20' : '#bdf22e',
      weight: 4,
      opacity: 0.96,
      lineCap: 'round',
      lineJoin: 'round',
    }).addTo(map);

    map.fitBounds(routeLineRef.current.getBounds(), { padding: [44, 44] });
  }, [routeSummary]);

  const activeConnector =
    selectedStation.connectors.find((c) => c.connectorId === selectedConnectorId) ||
    selectedStation.connectors[0];

  const isConnectorReady = (status?: string) =>
    status === 'Available' || status === 'Preparing' || status === 'Reserved';
  const isConnectorBusy = (status?: string) =>
    status === 'Charging' || status === 'SuspendedEV' || status === 'SuspendedEVSE' || status === 'Finishing';
  const availableCount = selectedStation.isOnline
    ? selectedStation.connectors.filter((c) => isConnectorReady(c.status)).length
    : 0;
  const busyCount = selectedStation.isOnline
    ? selectedStation.connectors.filter((c) => isConnectorBusy(c.status)).length
    : 0;
  const selectedAllInUse = selectedStation.isOnline && availableCount === 0 && busyCount > 0;
  const onlineStationCount = stations.filter((s) => s.isOnline).length;
  const tariff = activeConnector?.tariffPerKwh ?? 5.0;
  const stationPhoto =
    selectedStation.stationId === 'CL-KSI-002'
      ? '/stations/station2-40kw.jpg?v=3'
      : '/stations/station-a.jpg?v=3';

  const handleRecenter = () => {
    const map = mapRef.current;
    if (!map) return;
    if (routeLineRef.current) {
      map.fitBounds(routeLineRef.current.getBounds(), { padding: [44, 44] });
    } else {
      map.flyTo([selectedStation.latitude, selectedStation.longitude], 15, { duration: 0.6 });
    }
  };

  // Re-invalidate map dimensions when returning from station list to full map
  useEffect(() => {
    if (!showStations && mapRef.current) {
      const t = window.setTimeout(() => {
        mapRef.current?.invalidateSize();
        if (routeLineRef.current && mapRef.current) {
          mapRef.current.fitBounds(routeLineRef.current.getBounds(), { padding: [44, 44] });
        }
      }, 100);
      return () => window.clearTimeout(t);
    }
  }, [showStations]);

  return (
    <section className={`wp-maphome ${showStations ? 'is-stations-open' : 'is-map-only'}`} aria-label="Wilpower Station Map">
      {/* Live Interactive Map with Greenwood Event Center & Auto-Drawn Route */}
      <div className="wp-maphome-canvas-wrap" style={showStations ? { display: 'none' } : undefined}>
        <div className="wp-maphome-canvas" ref={mapElRef} />

        <div className="wp-maphome-top-pill">
          <span className="wp-status-dot wp-status-dot-green" />
          {routeSummary ? (
            <span>
              <strong>{formatDuration(routeSummary.durationSeconds)}</strong> ·{' '}
              {formatDistance(routeSummary.distanceMeters)} to Wilpower Hub
            </span>
          ) : routeLoading ? (
            <span>Mapping route to Wilpower Hub...</span>
          ) : gpsState === 'denied' ? (
            <button type="button" className="wp-maphome-gps-btn" onClick={requestGps}>
              Tap to enable GPS route
            </button>
          ) : (
            <span>Wilpower Charging Hub · Kumasi</span>
          )}
        </div>

        <button
          type="button"
          className="wp-maphome-recenter"
          onClick={handleRecenter}
          aria-label="Recenter map"
          title="Recenter route"
        >
          <LocateFixed size={17} />
        </button>

        {/* Clean Studio Floating Bottom Sheet on Map (Screen 1) */}
        <div className="wp-maphome-dock wp-studio-map-dock">
          <div className="wp-studio-dock-title-row">
            <strong>Start Your EV Charging</strong>
          </div>
          <div className="wp-studio-dock-loc-row">
            <span className="wp-studio-dock-loc">
              <MapPin size={15} />
              <span>Opoku Bandoh Plaza, Kumasi</span>
            </span>
            <span className="wp-studio-dock-tag">
              {onlineStationCount > 0 ? 'Pay-as-you-go' : 'Offline'}
            </span>
          </div>
          <div className="wp-studio-dock-price">
            <strong>GH₵ {tariff.toFixed(2)}</strong>
            <span>/ kWh</span>
          </div>
          <div className="wp-studio-dock-stats">
            <span>{routeSummary ? formatDuration(routeSummary.durationSeconds) : 'Kumasi Hub'}</span>
            <i />
            <span>{routeSummary ? formatDistance(routeSummary.distanceMeters) : 'Opoku Bandoh'}</span>
            <i />
            <span>
              {stations.reduce(
                (acc, st) => acc + (st.isOnline ? st.connectors.filter((c) => isConnectorReady(c.status)).length : 0),
                0
              )}{' '}
              Available
            </span>
          </div>
          <div className="wp-studio-dock-photo">
            <img src="/stations/station-a.jpg?v=3" alt="Wilpower Charging Station" />
          </div>
          <div className="wp-maphome-dock-actions">
            <button
              type="button"
              className="wp-studio-cta wp-maphome-cta"
              onClick={() => {
                setHasPickedStation(false);
                setPickedConnectorId(null);
                setShowStations(true);
              }}
            >
              <span>Go to Charging Stations</span>
            </button>
            {onOpenQrScanner && (
              <button
                type="button"
                className="wp-outline-button wp-maphome-qrbtn"
                onClick={onOpenQrScanner}
                title="Scan charger QR sticker"
              >
                <QrCode size={16} />
                <span>QR</span>
              </button>
            )}
            <button
              type="button"
              className="wp-outline-button wp-maphome-navbtn"
              onClick={() => onOpenNavigation(selectedStation)}
            >
              <Navigation size={16} />
              <span>Route</span>
            </button>
          </div>
        </div>
      </div>

      {/* Station Picker View (revealed when user clicks "Go to Charging Stations") */}
      {showStations && (
        <div className="wp-maphome-sheet">
          <div className="wp-maphome-sheet-top">
            <button
              type="button"
              className="wp-maphome-back-btn"
              onClick={() => setShowStations(false)}
            >
              <ArrowLeft size={16} />
              <span>Back to Map</span>
            </button>
            <span className="wp-maphome-sheet-badge">
              {routeSummary ? `${formatDuration(routeSummary.durationSeconds)} · ${formatDistance(routeSummary.distanceMeters)}` : 'Wilpower Hub'}
            </span>
          </div>

          {/* Station Switcher Pills */}
          {stations.length > 1 && (
            <div className="wp-maphome-switcher" role="tablist" aria-label="Select charging station">
              {stations.map((st, idx) => {
                const isSelected = hasPickedStation && st.id === selectedStation.id;
                return (
                  <button
                    key={st.id}
                    type="button"
                    role="tab"
                    aria-selected={isSelected}
                    className={`wp-maphome-tab ${isSelected ? 'is-active' : ''}`}
                    onClick={() => {
                      setHasPickedStation(true);
                      setPickedConnectorId(st.connectors.length === 1 ? st.connectors[0].connectorId : null);
                      onSelectStation(st.id, st.connectors[0]?.connectorId || 1);
                    }}
                  >
                    <span>Wilpower Station {idx + 1}</span>
                    <small>{st.connectors.length > 1 ? `${st.connectors.length} Outlets` : '1 Outlet'}</small>
                  </button>
                );
              })}
            </div>
          )}

          {!hasPickedStation ? (
            <div className="wp-maphome-picker">
              <div className="wp-maphome-picker-head">
                <h2>Choose a Charging Station</h2>
                <p>Select Wilpower Station 1 or Wilpower Station 2 to continue.</p>
              </div>
              <div className="wp-maphome-picker-grid">
                {stations.map((st, idx) => {
                  const avail = st.isOnline ? st.connectors.filter((c) => isConnectorReady(c.status)).length : 0;
                  const busy = st.isOnline ? st.connectors.filter((c) => isConnectorBusy(c.status)).length : 0;
                  const allBusy = st.isOnline && avail === 0 && busy > 0;
                  const img =
                    st.stationId === 'CL-KSI-002'
                      ? '/stations/station2-40kw.jpg?v=3'
                      : '/stations/station-a.jpg?v=3';
                  return (
                    <button
                      key={st.id}
                      type="button"
                      className="wp-maphome-pick-card"
                      onClick={() => {
                        setHasPickedStation(true);
                        setPickedConnectorId(st.connectors.length === 1 ? st.connectors[0].connectorId : null);
                        onSelectStation(st.id, st.connectors[0]?.connectorId || 1);
                      }}
                    >
                      <div className="wp-maphome-pick-photo">
                        <img src={img} alt={st.name} loading="eager" />
                      </div>
                      <div className="wp-maphome-pick-body">
                        <div className="wp-maphome-pick-top">
                          <strong>Wilpower Station {idx + 1}</strong>
                          <span
                            className={`wp-maphome-status ${
                              !st.isOnline ? 'is-offline' : allBusy ? 'is-in-use' : 'is-online'
                            }`}
                          >
                            <i />
                            {!st.isOnline ? 'Offline' : allBusy ? 'In Use' : busy > 0 ? '1 In Use' : 'Online'}
                          </span>
                        </div>
                        <small>
                          {!st.isOnline
                            ? `${st.connectors.length > 1 ? `${st.connectors.length} Outlets` : '1 Outlet'} · Unavailable`
                            : allBusy
                              ? `${st.connectors.length > 1 ? `${st.connectors.length} Outlets` : '1 Outlet'} · Currently In Use`
                              : st.connectors.length > 1
                                ? `${avail} Ready${busy > 0 ? ` · ${busy} In Use` : ''}`
                                : 'Available'}
                        </small>
                        <span className="wp-maphome-pick-rate">GH₵ {(st.connectors[0]?.tariffPerKwh ?? 5).toFixed(2)}/kWh</span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          ) : (
            <>
              {/* Header Row */}
              <div className="wp-maphome-head">
                <div>
                  <h2>{selectedStation.name}</h2>
                  <p>
                    <MapPin size={13} />
                    <span>{selectedStation.address}</span>
                  </p>
                </div>
                <span
                  className={`wp-maphome-status ${
                    !selectedStation.isOnline ? 'is-offline' : selectedAllInUse ? 'is-in-use' : 'is-online'
                  }`}
                >
                  <i />
                  {!selectedStation.isOnline ? 'Offline' : selectedAllInUse ? 'In Use' : busyCount > 0 ? `${busyCount} In Use` : 'Online'}
                </span>
              </div>

              {/* Clean 3-Metric Strip */}
              <div className="wp-maphome-metrics">
                <div className="wp-maphome-metric">
                  <strong className="is-lime">GH₵ {tariff.toFixed(2)}</strong>
                  <span>per kWh</span>
                </div>
                <div className="wp-maphome-metric">
                  <strong>
                    <Clock size={13} />{' '}
                    {routeSummary ? formatDuration(routeSummary.durationSeconds) : '4 min'}
                  </strong>
                  <span>{routeSummary ? formatDistance(routeSummary.distanceMeters) : `${selectedStation.distanceKm ?? 1.4} km`}</span>
                </div>
                <div className="wp-maphome-metric">
                  <strong>
                    {!selectedStation.isOnline
                      ? 'Offline'
                      : selectedAllInUse
                        ? 'In Use'
                        : `${availableCount} Ready`}
                  </strong>
                  <span>
                    {busyCount > 0 && availableCount > 0
                      ? `${busyCount} In Use`
                      : selectedStation.connectors.length > 1
                        ? `${selectedStation.connectors.length} Outlets`
                        : '1 Outlet'}
                  </span>
                </div>
              </div>

              {/* Branded Real Station Photo (full charger visible without cropping logo) */}
              <div className="wp-maphome-photo">
                <img src={stationPhoto} alt={selectedStation.name} loading="eager" />
              </div>

              {/* Outlet Selector (Dual-gun: user picks A or B explicitly; Single-gun: ready) */}
              {selectedStation.connectors.length > 1 ? (
                <div className="wp-maphome-outlets">
                  {selectedStation.connectors.map((c) => {
                    const isBusy = selectedStation.isOnline && isConnectorBusy(c.status);
                    const etaMin = c.activeInfo?.estimatedMinutesRemaining;
                    const etaLabel = etaMin && etaMin > 0
                      ? etaMin < 60
                        ? `In Use · ~${etaMin} min left`
                        : `In Use · ~${Math.floor(etaMin / 60)}h ${etaMin % 60}m left`
                      : 'In Use';
                    const effectiveStatus = !selectedStation.isOnline
                      ? 'Offline'
                      : isBusy
                        ? etaLabel
                        : c.status === 'Preparing'
                          ? 'Cable Connected · Ready'
                          : c.status;
                    const isAvailable = selectedStation.isOnline && isConnectorReady(c.status);
                    const isPicked = isAvailable && pickedConnectorId === c.connectorId;
                    return (
                      <button
                        key={c.connectorId}
                        type="button"
                        disabled={!isAvailable}
                        className={`wp-maphome-outlet ${isPicked ? 'is-active' : ''} ${isBusy ? 'is-busy' : ''}`}
                        onClick={() => {
                          setPickedConnectorId(c.connectorId);
                          onSelectConnector(c.connectorId);
                        }}
                      >
                        <strong>{c.label || `Outlet ${c.connectorId}`}</strong>
                        <span>{effectiveStatus}</span>
                      </button>
                    );
                  })}
                </div>
              ) : (
                <div className="wp-maphome-single-gun">
                  <Plug size={15} />
                  <span>
                    <strong>{activeConnector?.label || 'Outlet A'}</strong> ·{' '}
                    {!selectedStation.isOnline
                      ? 'Offline · Unavailable'
                      : isConnectorBusy(activeConnector?.status)
                        ? activeConnector?.activeInfo?.estimatedMinutesRemaining
                          ? `In Use · ~${activeConnector.activeInfo.estimatedMinutesRemaining} min left`
                          : 'Currently In Use'
                        : activeConnector?.status === 'Preparing'
                          ? 'Cable Connected · Ready'
                          : activeConnector?.status ?? 'Available'}
                  </span>
                </div>
              )}

              {/* Primary CTA Buttons */}
              <div className="wp-maphome-actions">
                <button
                  type="button"
                  className="wp-primary-button wp-maphome-cta"
                  disabled={
                    !selectedStation.isOnline ||
                    availableCount === 0 ||
                    (selectedStation.connectors.length > 1 && pickedConnectorId === null)
                  }
                  onClick={() => {
                    const targetCid =
                      selectedStation.connectors.length > 1
                        ? pickedConnectorId
                        : (activeConnector?.connectorId ?? 1);
                    if (targetCid !== null && selectedStation.isOnline) {
                      onStartCharging(selectedStation, targetCid);
                    }
                  }}
                >
                  <Power size={17} />
                  <span>
                    {!selectedStation.isOnline
                      ? 'Station Offline · Unavailable'
                      : availableCount === 0
                        ? 'Charger Currently In Use'
                        : selectedStation.connectors.length > 1 && pickedConnectorId === null
                          ? 'Select Outlet A or B'
                          : `Start Charging${selectedStation.connectors.length > 1 && activeConnector?.label ? ` · ${activeConnector.label}` : ''}`}
                  </span>
                </button>
                <button
                  type="button"
                  className="wp-outline-button wp-maphome-navbtn"
                  onClick={() => onOpenNavigation(selectedStation)}
                >
                  <Navigation size={16} />
                  <span>Navigate</span>
                </button>
              </div>
            </>
          )}

          {/* Quick Wallet Bar */}
          <div className="wp-maphome-wallet-bar">
            <div className="wp-maphome-wallet-info">
              <Wallet size={15} />
              <span>Wallet balance:</span>
              <strong>GH₵ {Number(walletBalance || 0).toFixed(2)}</strong>
            </div>
            <button type="button" className="wp-maphome-topup-btn" onClick={onOpenTopup}>
              <Plus size={14} /> Top up
            </button>
          </div>
        </div>
      )}
    </section>
  );
};

export default MapHomeView;
