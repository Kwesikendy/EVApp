import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { Check, Copy, Download, Printer, QrCode } from 'lucide-react';
import { buildChargerQrUrl, buildChargerShortCode } from '../utils/qrCharger';

interface StickerConnector {
  connectorId: number;
  label?: string;
  type: string;
  maxPowerKw: number;
  tariffPerKwh: number;
}

interface StickerStation {
  id: string;
  stationId: string;
  name: string;
  address: string;
  connectors: StickerConnector[];
}

interface StickerEntry {
  key: string;
  stationId: string;
  stationName: string;
  connectorId: number;
  outletLabel: string;
  powerLabel: string;
  rateLabel: string;
  shortCode: string;
  url: string;
  qrDataUrl: string;
}

interface StationQrStickersProps {
  stations: StickerStation[];
}

export const StationQrStickers: React.FC<StationQrStickersProps> = ({ stations }) => {
  const [entries, setEntries] = useState<StickerEntry[]>([]);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const publicOrigin =
      typeof window !== 'undefined' &&
      !window.location.hostname.includes('localhost') &&
      !window.location.hostname.includes('127.0.0.1')
        ? window.location.origin
        : 'https://wilpowerevhub.com';

    async function generateAll() {
      const items: StickerEntry[] = [];
      for (const st of stations) {
        const connectors = st.connectors || [];
        for (const c of connectors) {
          const outletLabel =
            connectors.length > 1
              ? c.label || (c.connectorId === 2 ? 'Outlet B' : 'Outlet A')
              : 'Single Gun';
          const shortCode = buildChargerShortCode(st.stationId, c.connectorId);
          const url = buildChargerQrUrl(st.stationId, c.connectorId, publicOrigin);
          try {
            const qrDataUrl = await QRCode.toDataURL(url, {
              width: 560,
              margin: 2,
              errorCorrectionLevel: 'H',
              color: {
                dark: '#07110b',
                light: '#ffffff',
              },
            });
            items.push({
              key: `${st.stationId}-${c.connectorId}`,
              stationId: st.stationId,
              stationName: st.name,
              connectorId: c.connectorId,
              outletLabel,
              powerLabel: `${c.maxPowerKw} kW ${c.type}`,
              rateLabel: `GH₵ ${(c.tariffPerKwh ?? 5).toFixed(2)} / kWh`,
              shortCode,
              url,
              qrDataUrl,
            });
          } catch {
            // skip
          }
        }
      }
      if (active) setEntries(items);
    }

    void generateAll();
    return () => {
      active = false;
    };
  }, [stations]);

  async function copyUrl(key: string, url: string) {
    try {
      await navigator.clipboard.writeText(url);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 2000);
    } catch {
      // ignore
    }
  }

  async function downloadBrandedStickerPng(entry: StickerEntry) {
    const canvas = document.createElement('canvas');
    canvas.width = 900;
    canvas.height = 1220;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    // Deep Wilpower forest background
    ctx.fillStyle = '#07110b';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    // Outer lime border
    ctx.strokeStyle = '#bdf22e';
    ctx.lineWidth = 10;
    ctx.strokeRect(24, 24, canvas.width - 48, canvas.height - 48);

    // Header text
    ctx.fillStyle = '#bdf22e';
    ctx.font = '800 54px Inter, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('WILPOWER', canvas.width / 2, 118);

    ctx.fillStyle = '#a8bba9';
    ctx.font = '700 22px Inter, system-ui, sans-serif';
    ctx.fillText('SCAN TO CHARGE · FAST DC EV HUB', canvas.width / 2, 160);

    // Outlet badge pill
    ctx.fillStyle = '#bdf22e';
    ctx.fillRect(150, 192, 600, 68);
    ctx.fillStyle = '#07110b';
    ctx.font = '800 32px Inter, system-ui, sans-serif';
    ctx.fillText(`${entry.outletLabel.toUpperCase()}  ·  ${entry.powerLabel}`, canvas.width / 2, 237);

    // White QR frame
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(160, 294, 580, 580);

    const qrImg = await new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = reject;
      img.src = entry.qrDataUrl;
    });
    ctx.drawImage(qrImg, 180, 314, 540, 540);

    // Station & Code details
    ctx.fillStyle = '#f4f8f2';
    ctx.font = '800 34px Inter, system-ui, sans-serif';
    ctx.fillText(entry.stationName, canvas.width / 2, 945);

    ctx.fillStyle = '#bdf22e';
    ctx.font = '800 40px monospace';
    ctx.fillText(entry.shortCode, canvas.width / 2, 1008);

    ctx.fillStyle = '#cbd5e1';
    ctx.font = '700 26px Inter, system-ui, sans-serif';
    ctx.fillText(`${entry.rateLabel}  ·  MTN MoMo · Telecel · Card`, canvas.width / 2, 1068);

    ctx.fillStyle = '#93a796';
    ctx.font = '600 22px Inter, system-ui, sans-serif';
    ctx.fillText('Support / WhatsApp: 054 644 6521  ·  wilpowerevhub.com', canvas.width / 2, 1138);

    const link = document.createElement('a');
    link.download = `Wilpower-QR-${entry.shortCode}.png`;
    link.href = canvas.toDataURL('image/png');
    link.click();
  }

  function printAllStickers() {
    const win = window.open('', '_blank', 'width=960,height=800');
    if (!win) return;
    const cardsHtml = entries
      .map(
        (e) => `
        <div class="card">
          <div class="brand">WILPOWER</div>
          <div class="sub">SCAN TO CHARGE</div>
          <div class="pill">${e.outletLabel.toUpperCase()} · ${e.powerLabel}</div>
          <div class="qr"><img src="${e.qrDataUrl}" alt="${e.shortCode}" /></div>
          <div class="name">${e.stationName}</div>
          <div class="code">${e.shortCode}</div>
          <div class="meta">${e.rateLabel} · Support: 054 644 6521</div>
        </div>
      `
      )
      .join('');
    win.document.write(`
      <!doctype html>
      <html>
        <head>
          <title>Wilpower Printable Station QR Stickers</title>
          <style>
            body { font-family: Inter, system-ui, sans-serif; background: #fff; margin: 24px; }
            .grid { display: grid; grid-template-columns: repeat(2, 1fr); gap: 22px; }
            .card { background: #07110b; color: #f4f8f2; border: 4px solid #bdf22e; border-radius: 18px; padding: 22px; text-align: center; break-inside: avoid; }
            .brand { color: #bdf22e; font-size: 26px; font-weight: 900; letter-spacing: 2px; }
            .sub { color: #a8bba9; font-size: 11px; font-weight: 700; letter-spacing: 1.5px; margin-bottom: 12px; }
            .pill { background: #bdf22e; color: #07110b; font-weight: 800; font-size: 13px; padding: 6px 12px; border-radius: 8px; display: inline-block; margin-bottom: 14px; }
            .qr { background: #fff; padding: 10px; border-radius: 12px; display: inline-block; }
            .qr img { width: 200px; height: 200px; display: block; }
            .name { font-size: 15px; font-weight: 800; margin-top: 12px; }
            .code { color: #bdf22e; font-family: monospace; font-size: 20px; font-weight: 800; margin: 4px 0; }
            .meta { font-size: 11px; color: #cbd5e1; }
            @media print { body { margin: 8mm; } }
          </style>
        </head>
        <body>
          <div class="grid">${cardsHtml}</div>
          <script>window.onload = () => { window.print(); };</script>
        </body>
      </html>
    `);
    win.document.close();
  }

  return (
    <div className="wa-panel" style={{ marginTop: 18 }}>
      <div className="wa-panel-heading">
        <div>
          <span className="wa-eyebrow">SCAN-TO-CHARGE DEPLOYMENT</span>
          <h3>Printable Station QR Stickers</h3>
        </div>
        <button type="button" className="wa-primary-small" onClick={printAllStickers} disabled={entries.length === 0}>
          <Printer size={15} />
          <span>Print All Stickers</span>
        </button>
      </div>

      <p style={{ margin: '0 0 16px', fontSize: 13, color: '#93a796' }}>
        Print and attach each weatherproof sticker beside its outlet. Drivers can scan with their normal phone camera or the in-app Wilpower QR scanner to jump straight to that gun.
      </p>

      <div className="wa-qr-grid">
        {entries.map((entry) => (
          <div key={entry.key} className="wa-qr-card">
            <div className="wa-qr-card-top">
              <strong>{entry.stationName}</strong>
              <span className="wa-qr-outlet-pill">
                {entry.outletLabel} · {entry.powerLabel}
              </span>
            </div>

            <div className="wa-qr-img-box">
              <img src={entry.qrDataUrl} alt={`QR code for ${entry.shortCode}`} />
            </div>

            <div className="wa-qr-code-meta">
              <code>{entry.shortCode}</code>
              <span>{entry.rateLabel}</span>
            </div>

            <div className="wa-qr-card-actions">
              <button
                type="button"
                className="wa-primary-button"
                style={{ flex: 1, justifyContent: 'center', minHeight: 38, fontSize: 12.5 }}
                onClick={() => downloadBrandedStickerPng(entry)}
              >
                <Download size={14} />
                <span>Download PNG</span>
              </button>
              <button
                type="button"
                className="wa-inline-button"
                onClick={() => copyUrl(entry.key, entry.url)}
                title="Copy scan link"
              >
                {copiedKey === entry.key ? <Check size={14} /> : <Copy size={14} />}
                <span>{copiedKey === entry.key ? 'Copied' : 'Link'}</span>
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};

export default StationQrStickers;
