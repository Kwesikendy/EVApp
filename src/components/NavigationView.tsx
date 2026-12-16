import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import {
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  CheckCircle2,
  CornerUpLeft,
  CornerUpRight,
  ExternalLink,
  Flag,
  LocateFixed,
  Navigation,
  RefreshCw,
  RotateCcw,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';

interface NavigationStation {
  id: string;
  stationId: string;
  name: string;
  address: string;
  latitude: number;
  longitude: number;
}

interface RouteStep {
  distance: number;
  duration: number;
  name?: string;
  geometry?: {
    coordinates?: [number, number][];
  };
  maneuver?: {
    type?: string;
    modifier?: string;
    exit?: number;
    location?: [number, number]; // [lng, lat]
  };
}

interface RouteState {
  distance: number;
  duration: number;
  geometry: [number, number][]; // [lng, lat][]
  steps: RouteStep[];
}

interface GpsFix {
  lat: number;
  lng: number;
  heading: number | null;
  speed: number | null;
}

export interface NavigationViewProps {
  station: NavigationStation;
  onClose: () => void;
  onNotify?: (message: string) => void;
}

function toRad(deg: number) {
  return (deg * Math.PI) / 180;
}

function haversineMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371000;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function minDistanceToPolylineMeters(lat: number, lng: number, coords: [number, number][]): number {
  if (!coords.length) return Infinity;
  let min = Infinity;
  // Sample stride for very long routes to keep frame updates instant
  const stride = coords.length > 600 ? Math.ceil(coords.length / 400) : 1;
  for (let i = 0; i < coords.length; i += stride) {
    const [pLng, pLat] = coords[i];
    const d = haversineMeters(lat, lng, pLat, pLng);
    if (d < min) min = d;
  }
  const [lastLng, lastLat] = coords[coords.length - 1];
  const dLast = haversineMeters(lat, lng, lastLat, lastLng);
  return Math.min(min, dLast);
}

function routeDistance(meters: number) {
  if (!Number.isFinite(meters) || meters < 0) return '0 m';
  if (meters < 1000) return `${Math.max(10, Math.round(meters / 10) * 10)} m`;
  return `${(meters / 1000).toFixed(1)} km`;
}

function routeDuration(seconds: number) {
  if (!Number.isFinite(seconds) || seconds <= 0) return '1 min';
  const mins = Math.max(1, Math.round(seconds / 60));
  if (mins < 60) return `${mins} min`;
  const hrs = Math.floor(mins / 60);
  const rem = mins % 60;
  return rem > 0 ? `${hrs} hr ${rem} min` : `${hrs} hr`;
}

function formatEta(secondsFromNow: number) {
  if (!Number.isFinite(secondsFromNow) || secondsFromNow <= 0) return 'Now';
  const eta = new Date(Date.now() + secondsFromNow * 1000);
  return eta.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

function ordinalExit(n?: number) {
  if (!n) return '';
  if (n === 1) return '1st ';
  if (n === 2) return '2nd ';
  if (n === 3) return '3rd ';
  return `${n}th `;
}

function routeInstruction(step: RouteStep, stationName?: string) {
  const road = step.name?.trim() ? ` onto ${step.name.trim()}` : '';
  const type = step.maneuver?.type || 'continue';
  const mod = step.maneuver?.modifier ? ` ${step.maneuver.modifier}` : '';
  if (type === 'depart') return `Head${mod || ' forward'}${road}`;
  if (type === 'arrive') return stationName ? `Arrive at ${stationName}` : 'Arrive at Wilpower station';
  if (type === 'turn' || type === 'end of road' || type === 'fork' || type === 'off ramp' || type === 'on ramp') {
    if (step.maneuver?.modifier === 'uturn') return `Make a U-turn${road}`;
    if (type === 'fork') return `Keep${mod}${road}`;
    if (type === 'on ramp' || type === 'off ramp') return `Take ramp${mod}${road}`;
    return `Turn${mod}${road}`;
  }
  if (type === 'roundabout' || type === 'rotary') {
    const exitText = ordinalExit(step.maneuver?.exit);
    return exitText ? `Take the ${exitText}exit at roundabout${road}` : `Enter roundabout${road}`;
  }
  if (type === 'merge') return `Merge${mod}${road}`;
  return `Continue${mod}${road}`;
}

function ManeuverIcon({ step, size = 22 }: { step?: RouteStep; size?: number }) {
  const type = step?.maneuver?.type || 'continue';
  const mod = step?.maneuver?.modifier || '';
  if (type === 'arrive') return <Flag size={size} />;
  if (mod.includes('uturn') || type === 'roundabout' || type === 'rotary') return <RotateCcw size={size} />;
  if (mod.includes('left')) return <CornerUpLeft size={size} />;
  if (mod.includes('right')) return <CornerUpRight size={size} />;
  return <ArrowUp size={size} />;
}

export function NavigationView({ station, onClose }: NavigationViewProps) {
  const mapContainerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const tileLayerRef = useRef<L.TileLayer | null>(null);
  const originMarkerRef = useRef<L.Marker | null>(null);
  const routeCasingRef = useRef<L.Polyline | null>(null);
  const routeLayerRef = useRef<L.Polyline | null>(null);
  const activeStepLayerRef = useRef<L.Polyline | null>(null);
  const lastRoutedOriginRef = useRef<{ lat: number; lng: number } | null>(null);
  const lastRerouteTimeRef = useRef<number>(0);
  const lastSpokenKeyRef = useRef<string>('');
  const watchIdRef = useRef<number | null>(null);

  const [origin, setOrigin] = useState<GpsFix | null>(null);
  const [locationStatus, setLocationStatus] = useState<'locating' | 'ready' | 'denied' | 'unsupported'>('locating');
  const [route, setRoute] = useState<RouteState | null>(null);
  const [routeLoading, setRouteLoading] = useState(false);
  const [rerouting, setRerouting] = useState(false);
  const [routeError, setRouteError] = useState('');
  const [routeNonce, setRouteNonce] = useState(0);

  const [isNavigating, setIsNavigating] = useState(false);
  const [isFollowing, setIsFollowing] = useState(true);
  const [voiceEnabled, setVoiceEnabled] = useState(true);
  const [activeStepIndex, setActiveStepIndex] = useState(0);
  const [arrived, setArrived] = useState(false);
  const [showAllSteps, setShowAllSteps] = useState(false);

  const speakInstruction = useCallback(
    (text: string, key: string) => {
      if (!voiceEnabled || !isNavigating) return;
      if (lastSpokenKeyRef.current === key) return;
      if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
      try {
        lastSpokenKeyRef.current = key;
        window.speechSynthesis.cancel();
        const utterance = new SpeechSynthesisUtterance(text);
        utterance.rate = 1.0;
        utterance.pitch = 1.0;
        utterance.lang = 'en-GB';
        window.speechSynthesis.speak(utterance);
      } catch {
        // Ignore TTS failures on unsupported webviews
      }
    },
    [voiceEnabled, isNavigating]
  );

  // Stop speech when unmounting or muting
  useEffect(() => {
    if (!voiceEnabled && typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    return () => {
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, [voiceEnabled]);

  const startLocationWatch = useCallback(() => {
    if (!navigator.geolocation) {
      setLocationStatus('unsupported');
      return;
    }
    setLocationStatus('locating');
    if (watchIdRef.current !== null) {
      navigator.geolocation.clearWatch(watchIdRef.current);
      watchIdRef.current = null;
    }

    const onFix = (position: GeolocationPosition) => {
      setOrigin({
        lat: position.coords.latitude,
        lng: position.coords.longitude,
        heading: Number.isFinite(position.coords.heading) ? position.coords.heading : null,
        speed: Number.isFinite(position.coords.speed) ? position.coords.speed : null,
      });
      setLocationStatus('ready');
    };

    navigator.geolocation.getCurrentPosition(
      onFix,
      () => setLocationStatus('denied'),
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 5000 }
    );

    watchIdRef.current = navigator.geolocation.watchPosition(
      onFix,
      () => {
        setLocationStatus((prev) => (prev === 'ready' ? 'ready' : 'denied'));
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 2000 }
    );
  }, []);

  useEffect(() => {
    startLocationWatch();
    return () => {
      if (watchIdRef.current !== null && navigator.geolocation) {
        navigator.geolocation.clearWatch(watchIdRef.current);
      }
    };
  }, [startLocationWatch]);

  // Initialize Leaflet map with Bolt-style Wilpower branded tiles
  useEffect(() => {
    if (!mapContainerRef.current || mapRef.current) return;
    const map = L.map(mapContainerRef.current, {
      center: [station.latitude, station.longitude],
      zoom: 15,
      zoomControl: false,
      attributionControl: false,
    });

    const getTileUrl = () => {
      const theme = document.documentElement.getAttribute('data-wp-theme');
      if (theme === 'mint' || theme === 'light') {
        return 'https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png';
      }
      return 'https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png';
    };

    const mountTiles = () => {
      tileLayerRef.current?.remove();
      tileLayerRef.current = L.tileLayer(getTileUrl(), {
        subdomains: 'abcd',
        maxZoom: 20,
      }).addTo(map);
    };

    mountTiles();
    L.control.zoom({ position: 'bottomright' }).addTo(map);

    const themeObserver = new MutationObserver(() => mountTiles());
    themeObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-wp-theme'],
    });

    map.on('dragstart', () => {
      setIsFollowing(false);
    });

    const destinationIcon = L.divIcon({
      className: 'wp-route-destination',
      html: '<span>W</span>',
      iconSize: [38, 38],
      iconAnchor: [19, 19],
    });
    L.marker([station.latitude, station.longitude], { icon: destinationIcon })
      .addTo(map)
      .bindTooltip(station.name, { direction: 'top', offset: [0, -16] });

    mapRef.current = map;
    const t1 = window.setTimeout(() => map.invalidateSize(), 80);
    const t2 = window.setTimeout(() => map.invalidateSize(), 350);
    const observer =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(() => map.invalidateSize())
        : null;
    if (observer && mapContainerRef.current) observer.observe(mapContainerRef.current);
    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
      observer?.disconnect();
      themeObserver.disconnect();
      map.remove();
      mapRef.current = null;
      tileLayerRef.current = null;
      originMarkerRef.current = null;
      routeCasingRef.current = null;
      routeLayerRef.current = null;
      activeStepLayerRef.current = null;
    };
  }, [station]);

  // Invalidate map size when switching between Preview and Live Driving Cockpit
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const timer = window.setTimeout(() => {
      map.invalidateSize();
      if (isNavigating && origin) {
        map.flyTo([origin.lat, origin.lng], 17, { duration: 0.65 });
      } else if (!isNavigating && routeLayerRef.current) {
        map.fitBounds(routeLayerRef.current.getBounds(), { padding: [48, 48] });
      }
    }, 120);
    return () => window.clearTimeout(timer);
  }, [isNavigating]);

  // Render & update moving directional GPS puck + follow camera
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !origin) return;
    const deg = origin.heading !== null ? Math.round(origin.heading) : 0;
    const hasHeading = origin.heading !== null && (origin.speed ?? 0) > 1;
    const originIcon = L.divIcon({
      className: 'wp-route-origin',
      html: hasHeading
        ? `<div class="wp-gps-puck is-heading" style="transform:rotate(${deg}deg)"><i></i></div>`
        : `<div class="wp-gps-puck"><span></span></div>`,
      iconSize: [30, 30],
      iconAnchor: [15, 15],
    });
    if (!originMarkerRef.current) {
      originMarkerRef.current = L.marker([origin.lat, origin.lng], { icon: originIcon, zIndexOffset: 500 })
        .addTo(map)
        .bindTooltip('Your location', { direction: 'top', offset: [0, -12] });
    } else {
      originMarkerRef.current.setLatLng([origin.lat, origin.lng]);
      originMarkerRef.current.setIcon(originIcon);
    }

    if (isNavigating && isFollowing) {
      map.panTo([origin.lat, origin.lng], { animate: true, duration: 0.5 });
    }
  }, [origin, isNavigating, isFollowing]);

  // Fetch full road-snapped route from OSRM
  useEffect(() => {
    if (!origin) return;
    const lastOrigin = lastRoutedOriginRef.current;
    if (
      lastOrigin &&
      Math.abs(lastOrigin.lat - origin.lat) < 0.0005 &&
      Math.abs(lastOrigin.lng - origin.lng) < 0.0005 &&
      routeNonce === 0
    ) {
      return;
    }

    const controller = new AbortController();
    const isInitial = !route;
    if (isInitial) setRouteLoading(true);
    else setRerouting(true);
    setRouteError('');

    const url =
      'https://router.project-osrm.org/route/v1/driving/' +
      origin.lng +
      ',' +
      origin.lat +
      ';' +
      station.longitude +
      ',' +
      station.latitude +
      '?overview=full&geometries=geojson&steps=true';

    fetch(url, { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error('Route service unavailable');
        const payload = await response.json();
        const firstRoute = payload.routes?.[0];
        if (!firstRoute || !firstRoute.geometry?.coordinates?.length) {
          throw new Error('No driving route found');
        }
        return {
          distance: firstRoute.distance,
          duration: firstRoute.duration,
          geometry: firstRoute.geometry.coordinates,
          steps: firstRoute.legs?.[0]?.steps || [],
        } as RouteState;
      })
      .then((nextRoute) => {
        lastRoutedOriginRef.current = { lat: origin.lat, lng: origin.lng };
        setRoute(nextRoute);
        setActiveStepIndex(0);
        setArrived(false);
      })
      .catch((error) => {
        if (error.name !== 'AbortError') {
          setRouteError('Could not load road directions. Check your internet connection and tap Try again.');
        }
      })
      .finally(() => {
        setRouteLoading(false);
        setRerouting(false);
      });

    return () => controller.abort();
  }, [origin, station, routeNonce]);

  // Draw multi-layer road polyline + highlight current turn segment
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !route) return;
    routeCasingRef.current?.remove();
    routeLayerRef.current?.remove();
    activeStepLayerRef.current?.remove();

    const points = route.geometry.map(([lng, lat]) => [lat, lng] as [number, number]);
    routeCasingRef.current = L.polyline(points, {
      color: '#07110b',
      weight: 10,
      opacity: 0.72,
      lineCap: 'round',
      lineJoin: 'round',
    }).addTo(map);

    routeLayerRef.current = L.polyline(points, {
      color: '#bdf22e',
      weight: 6,
      opacity: 0.96,
      lineCap: 'round',
      lineJoin: 'round',
    }).addTo(map);

    if (!isNavigating) {
      map.fitBounds(routeLayerRef.current.getBounds(), { padding: [48, 48] });
    }
  }, [route]);

  // Highlight active step geometry on the map
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !route) return;
    activeStepLayerRef.current?.remove();
    const stepCoords = route.steps[activeStepIndex]?.geometry?.coordinates;
    if (stepCoords && stepCoords.length > 1) {
      const seg = stepCoords.map(([lng, lat]) => [lat, lng] as [number, number]);
      activeStepLayerRef.current = L.polyline(seg, {
        color: '#ffffff',
        weight: 4,
        opacity: 0.85,
        dashArray: '8 8',
        lineCap: 'round',
      }).addTo(map);
    }
  }, [route, activeStepIndex]);

  // Live step progression, arrival detection, voice prompts, and automatic off-route rerouting
  useEffect(() => {
    if (!origin || !route || !route.steps.length) return;

    const distToStation = haversineMeters(origin.lat, origin.lng, station.latitude, station.longitude);
    if (distToStation <= 45) {
      setArrived(true);
      setActiveStepIndex(route.steps.length - 1);
      speakInstruction(`You have arrived at ${station.name}.`, 'arrived');
      return;
    }

    // Check off-route distance (> 65 m from polyline) while navigating
    if (isNavigating) {
      const offRouteMeters = minDistanceToPolylineMeters(origin.lat, origin.lng, route.geometry);
      const now = Date.now();
      if (offRouteMeters > 65 && now - lastRerouteTimeRef.current > 8000 && !rerouting) {
        lastRerouteTimeRef.current = now;
        setRouteNonce((n) => n + 1);
        speakInstruction('Recalculating route.', `reroute-${now}`);
        return;
      }
    }

    // Advance step when driver passes the upcoming maneuver point
    const nextIdx = Math.min(activeStepIndex + 1, route.steps.length - 1);
    const nextLoc = route.steps[nextIdx]?.maneuver?.location;
    if (nextLoc && nextIdx > activeStepIndex) {
      const distToNextTurn = haversineMeters(origin.lat, origin.lng, nextLoc[1], nextLoc[0]);
      if (distToNextTurn < 32) {
        setActiveStepIndex(nextIdx);
      } else if (isNavigating && distToNextTurn <= 160 && distToNextTurn > 45) {
        const text = `In ${routeDistance(distToNextTurn)}, ${routeInstruction(route.steps[nextIdx], station.name)}`;
        speakInstruction(text, `approach-${nextIdx}`);
      }
    }
  }, [origin, route, activeStepIndex, isNavigating, rerouting, station, speakInstruction]);

  // Compute live distance to upcoming turn, remaining total distance, and remaining ETA
  const liveMetrics = useMemo(() => {
    if (!route) return null;
    const currentStep = route.steps[activeStepIndex] || route.steps[0];
    const nextStep = route.steps[activeStepIndex + 1];
    let distToNextManeuver = currentStep?.distance ?? 0;

    if (origin && nextStep?.maneuver?.location) {
      distToNextManeuver = haversineMeters(
        origin.lat,
        origin.lng,
        nextStep.maneuver.location[1],
        nextStep.maneuver.location[0]
      );
    } else if (origin && currentStep?.maneuver?.location && activeStepIndex === route.steps.length - 1) {
      distToNextManeuver = haversineMeters(origin.lat, origin.lng, station.latitude, station.longitude);
    }

    let remainingDistance = distToNextManeuver;
    let remainingDuration = currentStep?.duration ?? 0;
    for (let i = activeStepIndex + 1; i < route.steps.length; i++) {
      remainingDistance += route.steps[i].distance || 0;
      remainingDuration += route.steps[i].duration || 0;
    }

    // If not yet moving from initial origin, show exact OSRM total distance/duration
    if (!isNavigating && activeStepIndex === 0) {
      remainingDistance = route.distance;
      remainingDuration = route.duration;
    }

    return {
      currentStep,
      nextStep,
      distToNextManeuver,
      remainingDistance,
      remainingDuration,
    };
  }, [route, activeStepIndex, origin, station, isNavigating]);

  const handleStartNavigation = () => {
    if (!route) return;
    setIsNavigating(true);
    setIsFollowing(true);
    lastSpokenKeyRef.current = '';
    const firstStep = route.steps[Math.min(1, route.steps.length - 1)] || route.steps[0];
    if (firstStep) {
      const intro = `Starting navigation to ${station.name}. ${routeInstruction(firstStep, station.name)}.`;
      if (voiceEnabled && typeof window !== 'undefined' && 'speechSynthesis' in window) {
        try {
          window.speechSynthesis.cancel();
          const u = new SpeechSynthesisUtterance(intro);
          u.lang = 'en-GB';
          window.speechSynthesis.speak(u);
        } catch {
          // ignore
        }
      }
    }
    if (origin && mapRef.current) {
      mapRef.current.flyTo([origin.lat, origin.lng], 17, { duration: 0.7 });
    }
  };

  const handleStopNavigation = () => {
    setIsNavigating(false);
    setIsFollowing(false);
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
  };

  const handleRecenter = () => {
    if (!origin || !mapRef.current) return;
    setIsFollowing(true);
    mapRef.current.flyTo([origin.lat, origin.lng], isNavigating ? 17 : 15, { duration: 0.6 });
  };

  const googleMapsUrl = `https://www.google.com/maps/dir/?api=1&destination=${station.latitude},${station.longitude}&travelmode=driving`;
  const activeBannerStep =
    liveMetrics?.nextStep && activeStepIndex === 0 && liveMetrics.currentStep?.maneuver?.type === 'depart'
      ? liveMetrics.nextStep
      : liveMetrics?.currentStep;
  const thenStep =
    activeBannerStep === liveMetrics?.nextStep
      ? route?.steps[activeStepIndex + 2]
      : liveMetrics?.nextStep;

  const visibleSteps = route ? (showAllSteps ? route.steps : route.steps.slice(0, 6)) : [];

  return (
    <div className="wp-navigation-scrim" role="dialog" aria-modal="true" aria-labelledby="wp-navigation-title">
      <section className={`wp-navigation-shell ${isNavigating ? 'is-driving' : ''}`}>
        <div className="wp-navigation-map" ref={mapContainerRef}>
          {/* Top Toolbar or Bolt/Uber Live Turn-by-Turn Banner */}
          {isNavigating && route && liveMetrics ? (
            <div className="wp-nav-turn-banner">
              {arrived ? (
                <div className="wp-nav-turn-main is-arrived">
                  <div className="wp-nav-turn-icon">
                    <CheckCircle2 size={24} />
                  </div>
                  <div className="wp-nav-turn-copy">
                    <strong>You have arrived</strong>
                    <span>{station.name} · {station.address}</span>
                  </div>
                </div>
              ) : (
                <>
                  <div className="wp-nav-turn-main">
                    <div className="wp-nav-turn-icon">
                      <ManeuverIcon step={activeBannerStep} size={24} />
                    </div>
                    <div className="wp-nav-turn-copy">
                      <small>{rerouting ? 'Recalculating route...' : `In ${routeDistance(liveMetrics.distToNextManeuver)}`}</small>
                      <strong>{activeBannerStep ? routeInstruction(activeBannerStep, station.name) : 'Follow highlighted route'}</strong>
                    </div>
                    <button
                      type="button"
                      className="wp-nav-voice-btn"
                      onClick={() => setVoiceEnabled((v) => !v)}
                      aria-label={voiceEnabled ? 'Mute voice guidance' : 'Enable voice guidance'}
                      title={voiceEnabled ? 'Mute voice' : 'Unmute voice'}
                    >
                      {voiceEnabled ? <Volume2 size={18} /> : <VolumeX size={18} />}
                    </button>
                  </div>
                  {thenStep && (
                    <div className="wp-nav-turn-then">
                      <span>Then</span>
                      <ManeuverIcon step={thenStep} size={14} />
                      <strong>{routeInstruction(thenStep, station.name)}</strong>
                    </div>
                  )}
                </>
              )}
            </div>
          ) : (
            <div className="wp-navigation-toolbar">
              <button type="button" className="wp-navigation-back" onClick={onClose}>
                <ArrowLeft size={16} /> Back to stations
              </button>
              <span className="wp-status-badge">LIVE ROAD ROUTE</span>
            </div>
          )}

          {/* Bottom Map Controls (Recenter + Driving Cockpit Bar) */}
          {isNavigating && route && liveMetrics ? (
            <div className="wp-nav-driving-bar">
              <div className="wp-nav-driving-metrics">
                <strong>{routeDuration(liveMetrics.remainingDuration)}</strong>
                <span>
                  {routeDistance(liveMetrics.remainingDistance)} · ETA {formatEta(liveMetrics.remainingDuration)}
                </span>
              </div>
              <div className="wp-nav-driving-actions">
                {!isFollowing && origin && (
                  <button type="button" className="wp-nav-recenter-pill" onClick={handleRecenter}>
                    <LocateFixed size={15} /> Recenter
                  </button>
                )}
                <button
                  type="button"
                  className="wp-nav-recenter-pill"
                  onClick={() => setRouteNonce((n) => n + 1)}
                  title="Refresh road route"
                >
                  <RefreshCw size={14} />
                </button>
                <button type="button" className="wp-nav-stop-btn" onClick={handleStopNavigation}>
                  Exit
                </button>
              </div>
            </div>
          ) : (
            <div className="wp-navigation-map-chip">
              <span className="wp-status-dot wp-status-dot-green" />
              {route ? `${route.steps.length} road turns mapped` : 'In-app turn-by-turn route'}
            </div>
          )}

          {routeLoading && <div className="wp-navigation-map-state">Building road-snapped route...</div>}
        </div>

        <aside className="wp-navigation-panel">
          <div className="wp-navigation-heading">
            <div>
              <span className="wp-kicker wp-kicker-lime">TURN-BY-TURN NAVIGATION</span>
              <h2 id="wp-navigation-title">{station.name}</h2>
              <p>{station.address}</p>
            </div>
            <button type="button" className="wp-icon-button" onClick={onClose} aria-label="Close navigation">
              <X size={18} />
            </button>
          </div>

          {route && liveMetrics && (
            <div className="wp-navigation-stats">
              <div>
                <strong>{routeDistance(liveMetrics.remainingDistance)}</strong>
                <span>remaining distance</span>
              </div>
              <div>
                <strong>{routeDuration(liveMetrics.remainingDuration)}</strong>
                <span>ETA {formatEta(liveMetrics.remainingDuration)}</span>
              </div>
            </div>
          )}

          {/* Primary Launch Live Navigation CTA + Google Maps fallback */}
          {route && (
            <div className="wp-nav-cta-row">
              {!isNavigating ? (
                <button type="button" className="wp-primary-button wp-nav-start-btn" onClick={handleStartNavigation}>
                  <Navigation size={16} />
                  <span>Start live navigation</span>
                </button>
              ) : (
                <button type="button" className="wp-outline-button wp-nav-start-btn" onClick={handleStopNavigation}>
                  <span>Overview mode</span>
                </button>
              )}
              <a
                href={googleMapsUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="wp-outline-button wp-nav-gmaps-btn"
                title="Open in Google Maps"
              >
                <ExternalLink size={15} />
                <span>Google Maps</span>
              </a>
            </div>
          )}

          {locationStatus === 'ready' && route && (
            <div className="wp-navigation-live">
              <span className="wp-status-dot wp-status-dot-green" />
              <span>{isNavigating ? 'Live GPS tracking active' : 'GPS locked to your location'}</span>
              <button type="button" onClick={handleRecenter}>
                <LocateFixed size={15} /> Recenter
              </button>
            </div>
          )}

          {(locationStatus === 'denied' || locationStatus === 'unsupported') && (
            <div className="wp-navigation-message">
              <LocateFixed size={18} />
              <div>
                <strong>Location access is needed</strong>
                <p>Allow GPS access to build live turn-by-turn road directions from your current position.</p>
                <button type="button" className="wp-text-button" onClick={startLocationWatch}>
                  Enable location <ArrowRight size={14} />
                </button>
              </div>
            </div>
          )}

          {routeError && (
            <div className="wp-alert wp-alert-error">
              {routeError}{' '}
              <button type="button" className="wp-text-button" onClick={() => setRouteNonce((value) => value + 1)}>
                Try again
              </button>
            </div>
          )}

          {route && (
            <div className="wp-navigation-steps">
              <div className="wp-card-heading">
                <h3>Road directions</h3>
                <span>{route.steps.length} turns</span>
              </div>
              {visibleSteps.map((step, index) => {
                const isCurrent = index === activeStepIndex;
                return (
                  <button
                    type="button"
                    className={`wp-navigation-step ${isCurrent ? 'is-current' : ''}`}
                    key={index}
                    onClick={() => {
                      const loc = step.maneuver?.location;
                      if (loc && mapRef.current) {
                        setIsFollowing(false);
                        mapRef.current.flyTo([loc[1], loc[0]], 16, { duration: 0.6 });
                      }
                    }}
                  >
                    <span className="wp-step-dir-badge">
                      <ManeuverIcon step={step} size={13} />
                    </span>
                    <div>
                      <strong>{routeInstruction(step, station.name)}</strong>
                      <small>{routeDistance(step.distance)}</small>
                    </div>
                  </button>
                );
              })}
              {route.steps.length > 6 && (
                <button
                  type="button"
                  className="wp-text-button wp-nav-toggle-steps"
                  onClick={() => setShowAllSteps((v) => !v)}
                >
                  {showAllSteps ? 'Show fewer steps' : `Show all ${route.steps.length} turns`}
                </button>
              )}
            </div>
          )}

          <button type="button" className="wp-outline-button wp-navigation-close" onClick={onClose}>
            Return to station list
          </button>
        </aside>
      </section>
    </div>
  );
}
