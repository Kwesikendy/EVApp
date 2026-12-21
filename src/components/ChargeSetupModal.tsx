import React, { useEffect, useState } from 'react';
import { Plus, Power, Wallet, X } from 'lucide-react';

export interface ChargeSetupTarget {
  station: {
    id: string;
    stationId: string;
    name: string;
    address?: string;
    isOnline: boolean;
    connectors: Array<{
      connectorId: number;
      label?: string;
      status: string;
      tariffPerKwh: number;
      maxPowerKw: number;
    }>;
  };
  connectorId: number;
}

interface ChargeSetupModalProps {
  target: ChargeSetupTarget | null;
  walletBalance: number;
  customTariffPerKwh?: number;
  busy?: boolean;
  onClose: () => void;
  onConfirmStart: (station: any, connectorId: number, targetKwh: number, targetCostGhs: number) => void;
  onTopUpShortfall: (shortfallGhs: number, stationId: string, connectorId: number, targetKwh: number) => void;
}

const PRESET_KWH = [2, 5, 10, 20];

export const ChargeSetupModal: React.FC<ChargeSetupModalProps> = ({
  target,
  walletBalance,
  customTariffPerKwh,
  busy = false,
  onClose,
  onConfirmStart,
  onTopUpShortfall,
}) => {
  const [kwhInput, setKwhInput] = useState('5');

  const connector = target
    ? target.station.connectors.find((c) => c.connectorId === target.connectorId) ||
      target.station.connectors[0]
    : null;

  const rate = Number(
    (customTariffPerKwh && customTariffPerKwh > 0
      ? customTariffPerKwh
      : connector?.tariffPerKwh || 5.0
    ).toFixed(2)
  );

  useEffect(() => {
    if (!target) return;
    const maxAffordableKwh = Math.floor((Math.max(0, walletBalance) / rate) * 10) / 10;
    const defaultKwh =
      maxAffordableKwh >= 5 ? 5 : maxAffordableKwh >= 1 ? maxAffordableKwh : 5;
    setKwhInput(String(defaultKwh));
  }, [target, rate]);

  if (!target || !connector) return null;

  const selectedKwh = Number(Math.max(0, parseFloat(kwhInput) || 0).toFixed(2));
  const estimatedCost = Number((selectedKwh * rate).toFixed(2));
  const minKwh = 0.5;
  const maxKwh = 250;
  const isValidRange = selectedKwh >= minKwh && selectedKwh <= maxKwh && estimatedCost >= 2.5;
  const shortfall = Number(Math.max(0, estimatedCost - walletBalance).toFixed(2));
  const hasEnough = walletBalance >= estimatedCost;
  const maxWalletKwh = Number((Math.floor((Math.max(0, walletBalance) / rate) * 100) / 100).toFixed(2));
  const outletLabel = connector.label || `Outlet ${connector.connectorId}`;

  return (
    <div className="wp-modal-scrim" role="dialog" aria-modal="true" aria-label="Start Charging">
      <div className="wp-modal wp-charge-setup-modal">
        <div className="wp-modal-heading" style={{ marginBottom: 14 }}>
          <div>
            <span className="wp-kicker">{target.station.name} · {outletLabel}</span>
            <h2>Start Charging</h2>
          </div>
          <button
            type="button"
            className="wp-icon-button"
            onClick={onClose}
            disabled={busy}
            aria-label="Close"
          >
            <X size={16} />
          </button>
        </div>

        <div className="wp-field" style={{ marginTop: 0, marginBottom: 12 }}>
          <div className="wp-charge-field-head">
            <span>Energy (kWh)</span>
            <span className="wp-charge-wallet-inline">
              <Wallet size={12} /> GH₵ {Number(walletBalance || 0).toFixed(2)}
            </span>
          </div>
          <div className="wp-input-wrap wp-charge-amount-input">
            <input
              type="number"
              inputMode="decimal"
              step="0.5"
              min="0.5"
              max="250"
              value={kwhInput}
              onChange={(e) => setKwhInput(e.target.value)}
              placeholder="e.g. 5"
              autoFocus
            />
            <span className="wp-currency">kWh</span>
          </div>
        </div>

        <div className="wp-charge-presets">
          {PRESET_KWH.map((kwh) => {
            const active = Math.abs(selectedKwh - kwh) < 0.01;
            return (
              <button
                key={kwh}
                type="button"
                className={active ? 'is-selected' : ''}
                onClick={() => setKwhInput(String(kwh))}
              >
                <strong>{kwh} kWh</strong>
                <small>GH₵ {(kwh * rate).toFixed(0)}</small>
              </button>
            );
          })}
        </div>

        <div className="wp-charge-price-bar">
          <div>
            <span>Total Price</span>
            <small>GH₵ {rate.toFixed(2)} / kWh</small>
          </div>
          <strong>GH₵ {estimatedCost.toFixed(2)}</strong>
        </div>

        {!isValidRange && (
          <p className="wp-charge-inline-warn">Minimum charge is 0.5 kWh (GH₵ {(0.5 * rate).toFixed(2)}).</p>
        )}

        {isValidRange && !hasEnough && (
          <p className="wp-charge-inline-warn">
            Balance is GH₵ {walletBalance.toFixed(2)} — need GH₵ {shortfall.toFixed(2)} more.
          </p>
        )}

        <div className="wp-charge-setup-actions">
          {isValidRange && !hasEnough ? (
            <>
              <button
                type="button"
                className="wp-primary-button wp-primary-wide"
                disabled={busy}
                onClick={() =>
                  onTopUpShortfall(
                    Math.max(5, Math.ceil(shortfall)),
                    target.station.stationId,
                    connector.connectorId,
                    selectedKwh
                  )
                }
              >
                <Plus size={16} />
                <span>Top Up GH₵ {Math.max(5, Math.ceil(shortfall)).toFixed(2)} &amp; Start</span>
              </button>
              {maxWalletKwh >= minKwh && (
                <button
                  type="button"
                  className="wp-outline-button wp-primary-wide"
                  disabled={busy}
                  onClick={() => setKwhInput(String(maxWalletKwh))}
                >
                  <span>Use Available Balance ({maxWalletKwh.toFixed(2)} kWh)</span>
                </button>
              )}
            </>
          ) : (
            <button
              type="button"
              className="wp-primary-button wp-primary-wide"
              disabled={!isValidRange || busy}
              onClick={() =>
                onConfirmStart(target.station, connector.connectorId, selectedKwh, estimatedCost)
              }
            >
              <Power size={17} />
              <span>
                {busy
                  ? 'Starting Charger...'
                  : `Start Charging · GH₵ ${estimatedCost.toFixed(2)}`}
              </span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
};

export default ChargeSetupModal;
