import React, { useEffect, useRef, useState } from 'react';
import jsQR from 'jsqr';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  Image as ImageIcon,
  Keyboard,
  Plus,
  Power,
  QrCode,
  RefreshCw,
  Wallet,
  X,
} from 'lucide-react';
import { buildChargerShortCode, parseChargerQrPayload, type ParsedChargerQr } from '../utils/qrCharger';

export interface QrStation {
  id: string;
  stationId: string;
  pileNumber?: string;
  name: string;
  address: string;
  isOnline: boolean;
  connectors: Array<{
    connectorId: number;
    label?: string;
    type: string;
    maxPowerKw: number;
    status: string;
    tariffPerKwh: number;
  }>;
}

interface QrScannerModalProps {
  open: boolean;
  initialScan?: ParsedChargerQr | null;
  stations: QrStation[];
  walletBalance: number;
  onClose: () => void;
  onStartCharging: (station: QrStation, connectorId: number) => void;
  onOpenTopup: () => void;
}

export const QrScannerModal: React.FC<QrScannerModalProps> = ({
  open,
  initialScan,
  stations,
  walletBalance,
  onClose,
  onStartCharging,
  onOpenTopup,
}) => {
  const [mode, setMode] = useState<'camera' | 'manual'>('camera');
  const [scanned, setScanned] = useState<ParsedChargerQr | null>(initialScan || null);
  const [manualInput, setManualInput] = useState('');
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [scanError, setScanError] = useState<string | null>(null);
  const [cameraReady, setCameraReady] = useState(false);
  const [cameraBusy, setCameraBusy] = useState(false);
  const [permanentlyDenied, setPermanentlyDenied] = useState(false);
  const nativeBridgeRespondedRef = useRef(false);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const activeRef = useRef(false);

  useEffect(() => {
    if (open) {
      setScanned(initialScan || null);
      setScanError(null);
      setCameraError(null);
      setPermanentlyDenied(false);
      if (initialScan) {
        setMode('camera');
      }
    }
  }, [open, initialScan]);

  const stopCamera = () => {
    activeRef.current = false;
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    setCameraReady(false);
    setCameraBusy(false);
  };

  const scanFrameLoop = () => {
    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (!video || !canvas || !activeRef.current) return;

    if (video.readyState === video.HAVE_ENOUGH_DATA && video.videoWidth > 0) {
      const w = Math.min(video.videoWidth, 640);
      const h = Math.round((video.videoHeight / video.videoWidth) * w);
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (ctx) {
        ctx.drawImage(video, 0, 0, w, h);
        const imageData = ctx.getImageData(0, 0, w, h);
        const decoded = jsQR(imageData.data, w, h, { inversionAttempts: 'dontInvert' });
        if (decoded && decoded.data) {
          const parsed = parseChargerQrPayload(decoded.data);
          if (parsed) {
            stopCamera();
            setScanned(parsed);
            setScanError(null);
            return;
          } else {
            setScanError('QR detected, but it is not a recognized Wilpower charger sticker.');
          }
        }
      }
    }

    rafRef.current = window.requestAnimationFrame(scanFrameLoop);
  };

  const startCamera = async () => {
    stopCamera();
    setCameraError(null);
    setScanError(null);

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setCameraError('Live camera scanning is not available on this device. Use Upload QR Photo or Type Code below.');
      return;
    }

    setCameraBusy(true);
    activeRef.current = true;

    try {
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' } },
          audio: false,
        });
      } catch {
        // Fallback for devices/browsers that reject facingMode constraints
        stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
      }

      if (!activeRef.current) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }

      streamRef.current = stream;
      const video = videoRef.current;
      if (video) {
        video.srcObject = stream;
        video.setAttribute('playsinline', 'true');
        await video.play().catch(() => {});
        setCameraReady(true);
        setCameraBusy(false);
        setPermanentlyDenied(false);
        scanFrameLoop();
      }
    } catch (err: any) {
      if (!activeRef.current) return;
      setCameraBusy(false);
      const name = err?.name || '';
      const isNativeWebView = Boolean((window as any).ReactNativeWebView?.postMessage);
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
        setCameraError(
          isNativeWebView
            ? 'Camera permission is currently blocked for this app. Update to the latest Wilpower app build or enable Camera in your phone App Settings, or use Upload QR Photo.'
            : 'Camera permission was blocked by your browser. Tap the lock icon in your browser address bar to allow Camera, or use Upload QR Photo.'
        );
      } else {
        setCameraError('Could not open camera on this device. You can upload a QR photo or type the charger code below.');
      }
    }
  };

  const requestSystemCameraAndStart = () => {
    setCameraError(null);
    setScanError(null);
    const rnBridge = (window as any).ReactNativeWebView;
    if (rnBridge && typeof rnBridge.postMessage === 'function') {
      nativeBridgeRespondedRef.current = false;
      setCameraBusy(true);
      try {
        rnBridge.postMessage(JSON.stringify({ type: 'REQUEST_CAMERA_PERMISSION' }));
      } catch {}
      // Fallback if running on an older installed app binary that doesn't listen for REQUEST_CAMERA_PERMISSION
      window.setTimeout(() => {
        if (!nativeBridgeRespondedRef.current) {
          void startCamera();
        }
      }, 900);
      return;
    }
    void startCamera();
  };

  useEffect(() => {
    const onNativePerm = (ev: Event) => {
      const detail = (ev as CustomEvent)?.detail || {};
      nativeBridgeRespondedRef.current = true;
      if (detail.granted) {
        setPermanentlyDenied(false);
        void startCamera();
      } else {
        setCameraBusy(false);
        const neverAsk = detail.status === 'never_ask_again';
        setPermanentlyDenied(neverAsk);
        setCameraError(
          neverAsk
            ? 'Camera access was permanently disabled in Android settings. Tap "Open App Settings" below to enable Camera.'
            : 'Camera access was denied. Tap "Request System Permission" below to allow Wilpower to scan QR codes.'
        );
      }
    };
    window.addEventListener('wilpower-camera-permission', onNativePerm);
    return () => window.removeEventListener('wilpower-camera-permission', onNativePerm);
  }, []);

  useEffect(() => {
    if (!open || scanned || mode !== 'camera') {
      stopCamera();
      return;
    }

    // Trigger real OS / browser camera permission immediately when Scan QR opens
    requestSystemCameraAndStart();

    return () => {
      stopCamera();
    };
  }, [open, scanned, mode]);

  if (!open) return null;

  const handlePhotoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setScanError(null);

    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement('canvas');
        const maxDim = 960;
        const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
        canvas.width = Math.max(1, Math.round(img.width * scale));
        canvas.height = Math.max(1, Math.round(img.height * scale));
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
        const decoded = jsQR(imageData.data, canvas.width, canvas.height);
        if (!decoded?.data) {
          setScanError('Could not read a QR code from that photo. Make sure the QR sticker is clear and centered.');
          return;
        }
        const parsed = parseChargerQrPayload(decoded.data);
        if (!parsed) {
          setScanError('That QR code is not a valid Wilpower charger code.');
          return;
        }
        stopCamera();
        setScanned(parsed);
      };
      img.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
  };

  const handleManualSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setScanError(null);
    const parsed = parseChargerQrPayload(manualInput);
    if (!parsed) {
      setScanError('Invalid code. Try a charger code printed below the QR sticker (e.g. CL-KSI-001-A, CL-KSI-001-B, or CL-KSI-002-A).');
      return;
    }
    stopCamera();
    setScanned(parsed);
  };

  // Resolve scanned station & connector against live stations list
  const matchedStation = scanned
    ? stations.find(
        (s) =>
          s.stationId.toUpperCase() === scanned.stationId.toUpperCase() ||
          s.id.toUpperCase() === scanned.stationId.toUpperCase() ||
          s.pileNumber === scanned.stationId
      ) || null
    : null;

  const matchedConnector = matchedStation
    ? matchedStation.connectors.find((c) => c.connectorId === scanned?.connectorId) ||
      matchedStation.connectors[0] ||
      null
    : null;

  const stationPhoto =
    matchedStation?.stationId === 'CL-KSI-002'
      ? '/stations/station2-40kw.jpg?v=3'
      : '/stations/station-a.jpg?v=3';

  const connectorInUse = Boolean(
    matchedStation?.isOnline &&
      matchedConnector &&
      (matchedConnector.status === 'Charging' ||
        matchedConnector.status === 'SuspendedEV' ||
        matchedConnector.status === 'SuspendedEVSE' ||
        matchedConnector.status === 'Finishing')
  );
  const connectorAvailable = Boolean(
    matchedStation?.isOnline &&
      matchedConnector &&
      (matchedConnector.status === 'Available' ||
        matchedConnector.status === 'Preparing' ||
        matchedConnector.status === 'Reserved')
  );
  const hasEnoughBalance = walletBalance >= 5;

  return (
    <div className="wp-modal-scrim" role="dialog" aria-modal="true" aria-label="Scan Charger QR Code">
      <div className="wp-modal wp-qr-modal">
        <div className="wp-modal-heading">
          <div>
            <span className="wp-kicker">WILPOWER SCAN-TO-CHARGE</span>
            <h2>{scanned ? 'Charger Ready' : 'Scan Charger QR'}</h2>
          </div>
          <button
            type="button"
            className="wp-icon-button"
            onClick={() => {
              stopCamera();
              onClose();
            }}
            aria-label="Close scanner"
          >
            <X size={16} />
          </button>
        </div>

        {!scanned ? (
          <>
            <div className="wp-qr-mode-tabs">
              <button
                type="button"
                className={`wp-qr-mode-tab ${mode === 'camera' ? 'is-active' : ''}`}
                onClick={() => {
                  setScanError(null);
                  setMode('camera');
                }}
              >
                <Camera size={15} />
                <span>Camera Scan</span>
              </button>
              <button
                type="button"
                className={`wp-qr-mode-tab ${mode === 'manual' ? 'is-active' : ''}`}
                onClick={() => {
                  setScanError(null);
                  setMode('manual');
                }}
              >
                <Keyboard size={15} />
                <span>Enter Code</span>
              </button>
            </div>

            {mode === 'camera' ? (
              <div className="wp-qr-camera-wrap">
                <div className="wp-qr-viewport">
                  <video ref={videoRef} playsInline muted autoPlay className="wp-qr-video" />
                  <canvas ref={canvasRef} style={{ display: 'none' }} />
                  <div className="wp-qr-reticle" aria-hidden="true">
                    <span className="c-tl" />
                    <span className="c-tr" />
                    <span className="c-bl" />
                    <span className="c-br" />
                  </div>
                  {!cameraReady && !cameraError && cameraBusy && (
                    <div className="wp-qr-overlay-msg">
                      <QrCode size={22} />
                      <span>Opening camera...</span>
                    </div>
                  )}
                  {cameraError && (
                    <div className="wp-qr-overlay-msg is-error">
                      <AlertTriangle size={22} />
                      <span>{cameraError}</span>
                      {permanentlyDenied ? (
                        <button
                          type="button"
                          className="wp-primary-button"
                          style={{ marginTop: 8 }}
                          onClick={() => {
                            try {
                              (window as any).ReactNativeWebView?.postMessage(
                                JSON.stringify({ type: 'OPEN_APP_SETTINGS' })
                              );
                            } catch {}
                          }}
                        >
                          <Camera size={15} />
                          <span>Open App Settings</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="wp-primary-button"
                          style={{ marginTop: 8 }}
                          onClick={() => requestSystemCameraAndStart()}
                        >
                          <Camera size={15} />
                          <span>Try Again</span>
                        </button>
                      )}
                    </div>
                  )}
                </div>

                <p className="wp-qr-hint">
                  Point your camera at the QR sticker on Station 1 (Outlet A/B) or Station 2 at Greenwood Event Center.
                </p>

                <div className="wp-qr-fallback-row">
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/*"
                    onChange={handlePhotoUpload}
                    style={{ display: 'none' }}
                  />
                  <button
                    type="button"
                    className="wp-outline-button"
                    onClick={() => fileInputRef.current?.click()}
                  >
                    <ImageIcon size={15} />
                    <span>Upload QR Photo</span>
                  </button>
                  <button
                    type="button"
                    className="wp-outline-button"
                    onClick={() => setMode('manual')}
                  >
                    <Keyboard size={15} />
                    <span>Type Code</span>
                  </button>
                </div>
              </div>
            ) : (
              <form className="wp-qr-manual-form" onSubmit={handleManualSubmit}>
                <label className="wp-field">
                  <span>Station Sticker Code</span>
                  <input
                    type="text"
                    value={manualInput}
                    onChange={(e) => setManualInput(e.target.value.toUpperCase())}
                    placeholder="Enter code printed below QR sticker"
                    autoFocus
                  />
                </label>

                <div className="wp-qr-quick-codes">
                  <span>Quick select Greenwood Hub:</span>
                  <div>
                    <button type="button" onClick={() => setManualInput('CL-KSI-001-A')}>
                      Station 1 · Outlet A
                    </button>
                    <button type="button" onClick={() => setManualInput('CL-KSI-001-B')}>
                      Station 1 · Outlet B
                    </button>
                    <button type="button" onClick={() => setManualInput('CL-KSI-002-A')}>
                      Station 2 · Outlet A
                    </button>
                  </div>
                </div>

                <button type="submit" className="wp-primary-button" style={{ width: '100%', justifyContent: 'center' }}>
                  <QrCode size={16} />
                  <span>Locate Charger</span>
                </button>
              </form>
            )}

            {scanError && (
              <div className="wp-support-alert is-error" style={{ marginTop: 12 }}>
                <AlertTriangle size={15} />
                <span>{scanError}</span>
              </div>
            )}
          </>
        ) : !matchedStation || !matchedConnector ? (
          <div className="wp-qr-result">
            <div className="wp-support-alert is-error">
              <AlertTriangle size={16} />
              <span>Charger code <strong>{scanned.stationId}</strong> was not found on the Wilpower network.</span>
            </div>
            <button
              type="button"
              className="wp-outline-button"
              style={{ width: '100%', justifyContent: 'center', marginTop: 12 }}
              onClick={() => {
                setScanned(null);
                setManualInput('');
              }}
            >
              <RefreshCw size={15} />
              <span>Scan Again</span>
            </button>
          </div>
        ) : (
          <div className="wp-qr-result">
            <div className="wp-qr-result-badge">
              <CheckCircle2 size={15} />
              <span>Verified Charger</span>
              <span
                className={`wp-maphome-status ${
                  !matchedStation.isOnline ? 'is-offline' : connectorInUse ? 'is-in-use' : 'is-online'
                }`}
              >
                <i />
                {!matchedStation.isOnline ? 'Offline' : connectorInUse ? 'In Use' : 'Online'}
              </span>
            </div>

            <div className="wp-qr-result-photo">
              <img src={stationPhoto} alt={matchedStation.name} />
            </div>

            <div className="wp-qr-result-info">
              <h3>{matchedStation.name}</h3>
              <p>{matchedStation.address}</p>
              <div className="wp-qr-result-specs">
                <div>
                  <strong>{matchedConnector.label || `Outlet ${matchedConnector.connectorId}`}</strong>
                  <span>Selected Outlet</span>
                </div>
                <div>
                  <strong className="is-lime">GH₵ {(matchedConnector.tariffPerKwh ?? 5).toFixed(2)}</strong>
                  <span>per kWh</span>
                </div>
                <div>
                  <strong>
                    {!matchedStation.isOnline
                      ? 'Offline'
                      : connectorInUse
                        ? 'In Use'
                        : matchedConnector.status === 'Preparing'
                          ? 'Plugged In'
                          : matchedConnector.status}
                  </strong>
                  <span>Live Status</span>
                </div>
              </div>
            </div>

            <div className="wp-maphome-wallet-bar" style={{ marginTop: 0 }}>
              <div className="wp-maphome-wallet-info">
                <Wallet size={15} />
                <span>Wallet:</span>
                <strong>GH₵ {Number(walletBalance || 0).toFixed(2)}</strong>
              </div>
              <button
                type="button"
                className="wp-maphome-topup-btn"
                onClick={() => {
                  onClose();
                  onOpenTopup();
                }}
              >
                <Plus size={14} /> Top up
              </button>
            </div>

            {!matchedStation.isOnline && (
              <div className="wp-support-alert is-error">
                <AlertTriangle size={15} />
                <span>This charger is currently offline and unavailable for charging.</span>
              </div>
            )}

            {connectorInUse && (
              <div className="wp-support-alert is-error">
                <AlertTriangle size={15} />
                <span>This outlet is currently in use by another vehicle. Please pick another available outlet.</span>
              </div>
            )}

            {matchedStation.isOnline && !connectorInUse && !hasEnoughBalance && (
              <div className="wp-support-alert is-error">
                <AlertTriangle size={15} />
                <span>Minimum GH₵ 5.00 prepaid balance required to start charging. Top up your wallet first.</span>
              </div>
            )}

            <div className="wp-qr-result-actions">
              {matchedStation.isOnline && !connectorInUse && !hasEnoughBalance ? (
                <button
                  type="button"
                  className="wp-primary-button"
                  style={{ width: '100%', justifyContent: 'center' }}
                  onClick={() => {
                    onClose();
                    onOpenTopup();
                  }}
                >
                  <Plus size={16} />
                  <span>Top Up Wallet to Start</span>
                </button>
              ) : (
                <button
                  type="button"
                  className="wp-primary-button"
                  style={{ width: '100%', justifyContent: 'center' }}
                  disabled={!connectorAvailable}
                  onClick={() => {
                    onClose();
                    onStartCharging(matchedStation, matchedConnector.connectorId);
                  }}
                >
                  <Power size={16} />
                  <span>
                    {!matchedStation.isOnline
                      ? 'Station Offline · Unavailable'
                      : connectorInUse
                        ? `${matchedConnector.label || 'Outlet'} · Currently In Use`
                        : !connectorAvailable
                          ? `${matchedConnector.label || 'Outlet'} is ${matchedConnector.status}`
                          : `Start Charging · ${matchedConnector.label || `Outlet ${matchedConnector.connectorId}`}`}
                  </span>
                </button>
              )}

              <button
                type="button"
                className="wp-outline-button"
                style={{ width: '100%', justifyContent: 'center' }}
                onClick={() => {
                  setScanned(null);
                  setManualInput('');
                }}
              >
                <RefreshCw size={15} />
                <span>Scan Different Charger</span>
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export default QrScannerModal;
