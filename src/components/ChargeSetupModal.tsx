import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  BatteryCharging,
  CheckCircle2,
  Plus,
  Power,
  ShieldCheck,
  Wallet,
  X,
} from 'lucide-react';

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
  const [inputMode, setInputMode] = useState<'kwh' | 'ghs'>('kwh');
  const [kwhInput, setKwhInput] = useState('5');
  const [ghsInput, setGhsInput] = useState('25');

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

  // Pick a sensible initial kWh whenever modal opens (fits wallet if balance >= GH₵ 5, otherwise 5 kWh)
  useEffect(() => {
    if (!target) return;
    setInputMode('kwh');
    const maxAffordableKwh = Math.floor((Math.max(0, walletBalance) / rate) * 10) / 10;
    const defaultKwh =
      maxAffordableKwh >= 5 ? 5 : maxAffordableKwh >= 1 ? maxAffordableKwh : 5;
    setKwhInput(String(defaultKwh));
    setGhsInput((defaultKwh * rate).toFixed(2));
  }, [target, rate]);

  if (!target || !connector) return null;

  const parsedKwh = Math.max(0, parseFloat(kwhInput) || 0);
  const parsedGhs = Math.max(0, parseFloat(ghsInput) || 0);

  const selectedKwh =
    inputMode === 'kwh'
      ? Number(parsedKwh.toFixed(2))
      : Number((parsedGhs / rate).toFixed(2));
  const estimatedCost =
    inputMode === 'kwh'
      ? Number((selectedKwh * rate).toFixed(2))
      : Number(parsedGhs.toFixed(2));

  const minKwh = 0.5;
  const maxKwh = 250;
  const isValidRange = selectedKwh >= minKwh && selectedKwh <= maxKwh && estimatedCost >= 2.5;
  const shortfall = Number(Math.max(0, estimatedCost - walletBalance).toFixed(2));
  const hasEnough = walletBalance >= estimatedCost;
  const remainingAfterHold = Number(Math.max(0, walletBalance - estimatedCost).toFixed(2));
  const maxWalletKwh = Number((Math.floor((Math.max(0, walletBalance) / rate) * 100) / 100).toFixed(2));
  const outletLabel = connector.label || `Outlet ${connector.connectorId}`;

  const handleKwhChange = (val: string) => {
    setKwhInput(val);
    const num = parseFloat(val);
    if (Number.isFinite(num) && num >= 0) {
      setGhsInput((num * rate).toFixed(2));
    } else {
      setGhsInput('0.00');
    }
  };

  const handleGhsChange = (val: string) => {
    setGhsInput(val);
    const num = parseFloat(val);
    if (Number.isFinite(num) && num >= 0) {
      setKwhInput((num / rate).toFixed(2));
    } else {
      setKwhInput('0');
    }
  };

  const pickPresetKwh = (kwh: number) => {
    setInputMode('kwh');
    setKwhInput(String(kwh));
    setGhsInput((kwh * rate).toFixed(2));
  };

  return (
    <div className="wp-modal-scrim" role="dialog" aria-modal="true" aria-label="Choose charge amount">
      <div className="wp-modal wp-charge-setup-modal">
        <div className="wp-modal-heading">
          <div>
            <span className="wp-kicker">START CHARGING</span>
            <h2>Choose Charge Amount</h2>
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

        <div className="wp-charge-setup-station">
          <div className="wp-charge-setup-station-left">
            <BatteryCharging size={18} />
            <div>
              <strong>{target.station.name}</strong>
              <span>
                {outletLabel} · GH₵ {rate.toFixed(2)} / kWh
              </span>
            </div>
          </div>
          <div className="wp-charge-setup-wallet-pill">
            <Wallet size={13} />
            <span>GH₵ {Number(walletBalance || 0).toFixed(2)}</span>
          </div>
        </div>

        <div className="wp-qr-mode-tabs" role="tablist" aria-label="Select by energy or price">
          <button
            type="button"
            role="tab"
            aria-selected={inputMode === 'kwh'}
            className={`wp-qr-mode-tab ${inputMode === 'kwh' ? 'is-active' : ''}`}
            onClick={() => setInputMode('kwh')}
          >
            <span>By Energy (kWh)</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={inputMode === 'ghs'}
            className={`wp-qr-mode-tab ${inputMode === 'ghs' ? 'is-active' : ''}`}
            onClick={() => setInputMode('ghs')}
          >
            <span>By Budget (GH₵)</span>
          </button>
        </div>

        <div className="wp-field" style={{ marginTop: 14 }}>
          <span>
            {inputMode === 'kwh'
              ? 'How many kWh do you want to charge?'
              : 'How much (GH₵) do you want to spend?'}
          </span>
          <div className="wp-input-wrap wp-charge-amount-input">
            <span className="wp-currency">{inputMode === 'kwh' ? 'kWh' : 'GH₵'}</span>
            <input
              type="number"
              inputMode="decimal"
              step={inputMode === 'kwh' ? '0.5' : '1'}
              min={inputMode === 'kwh' ? '0.5' : '2.5'}
              max={inputMode === 'kwh' ? '250' : String(250 * rate)}
              value={inputMode === 'kwh' ? kwhInput : ghsInput}
              onChange={(e) =>
                inputMode === 'kwh' ? handleKwhChange(e.target.value) : handleGhsChange(e.target.value)
              }
              placeholder={inputMode === 'kwh' ? 'e.g. 10' : 'e.g. 50'}
              autoFocus
            />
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
                onClick={() => pickPresetKwh(kwh)}
              >
                <strong>{kwh} kWh</strong>
                <small>GH₵ {(kwh * rate).toFixed(0)}</small>
              </button>
            );
          })}
          {maxWalletKwh >= minKwh && (
            <button
              type="button"
              className={Math.abs(selectedKwh - maxWalletKwh) < 0.02 ? 'is-selected' : ''}
              onClick={() => pickPresetKwh(maxWalletKwh)}
            >
              <strong>Max</strong>
              <small>{maxWalletKwh.toFixed(1)} kWh</small>
            </button>
          )}
        </div>

        <div className="wp-charge-price-summary">
          <div className="wp-charge-price-row">
            <span>Selected Energy</span>
            <strong>{selectedKwh.toFixed(2)} kWh</strong>
          </div>
          <div className="wp-charge-price-row is-total">
            <span>Total Price</span>
            <strong className="is-lime">GH₵ {estimatedCost.toFixed(2)}</strong>
          </div>
          <div className="wp-charge-price-row">
            <span>Wallet Remaining After Hold</span>
            <strong>
              {hasEnough ? `GH₵ ${remainingAfterHold.toFixed(2)}` : `Short by GH₵ ${shortfall.toFixed(2)}`}
            </strong>
          </div>
        </div>

        {!isValidRange && (
          <div className="wp-support-alert is-error" style={{ marginBottom: 12 }}>
            <AlertTriangle size={15} />
            <span>Enter at least 0.5 kWh (GH₵ {(0.5 * rate).toFixed(2)}) and at most 250 kWh.</span>
          </div>
        )}

        {isValidRange && !hasEnough && (
          <div className="wp-support-alert is-error" style={{ marginBottom: 12 }}>
            <AlertTriangle size={15} />
            <span>
              Your wallet has <strong>GH₵ {walletBalance.toFixed(2)}</strong>. Top up{' '}
              <strong>GH₵ {shortfall.toFixed(2)}</strong> more to charge {selectedKwh.toFixed(2)} kWh,
              or choose a smaller kWh amount.
            </span>
          </div>
        )}

        <div className="wp-charge-guarantee">
          <ShieldCheck size={16} />
          <span>
            Only <strong>GH₵ {estimatedCost.toFixed(2)}</strong> is reserved — never your whole wallet.
            Charging stops automatically at <strong>{selectedKwh.toFixed(2)} kWh</strong>, or tap{' '}
            <strong>Stop Charging</strong> anytime and any unused balance returns immediately.
          </span>
        </div>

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
                  onClick={() => pickPresetKwh(maxWalletKwh)}
                >
                  <CheckCircle2 size={15} />
                  <span>
                    Use Available Balance ({maxWalletKwh.toFixed(2)} kWh · GH₵{' '}
                    {(maxWalletKwh * rate).toFixed(2)})
                  </span>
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
                  ? 'Connecting to Charger...'
                  : `Start Charging · ${selectedKwh.toFixed(2)} kWh (GH₵ ${estimatedCost.toFixed(2)})`}
              </span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
};

export default ChargeSetupModal;
