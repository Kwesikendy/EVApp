import fs from 'fs';
import path from 'path';
import type { ChargingStation } from '../src/types';
import { getLedgerSqlPools } from './chargingLedger';

export interface PersistedStationTariffEntry {
  stationId: string;
  tariffPerKwh: number;
  connectors?: Record<string, number>;
  updatedAt: string;
  updatedBy?: string;
}

export interface PersistedTariffState {
  stations: Record<string, PersistedStationTariffEntry>;
  defaultTariffPerKwh?: number;
  updatedAt: string;
  updatedBy?: string;
}

const DATA_DIR = path.join(process.cwd(), 'data');
const TARIFFS_FILE = path.join(DATA_DIR, 'station-tariffs.json');

let TARIFF_STATE: PersistedTariffState = {
  stations: {},
  updatedAt: new Date().toISOString(),
};

function saveToDisk(): void {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    const tmp = `${TARIFFS_FILE}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(TARIFF_STATE, null, 2), 'utf8');
    fs.renameSync(tmp, TARIFFS_FILE);
  } catch (err: any) {
    console.warn('[Station Tariffs] Disk save warning:', err?.message || err);
  }
}

function loadFromDisk(): void {
  try {
    if (!fs.existsSync(TARIFFS_FILE)) return;
    const raw = fs.readFileSync(TARIFFS_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && parsed.stations) {
      TARIFF_STATE = parsed;
    }
  } catch (err: any) {
    console.warn('[Station Tariffs] Disk load warning:', err?.message || err);
  }
}

function persistToCloud(): void {
  const { mysql, pg } = getLedgerSqlPools();
  const payload = JSON.stringify(TARIFF_STATE);
  if (mysql) {
    void mysql
      .query(
        "INSERT INTO wilpower_station_tariffs (id, data, updated_at) VALUES ('current', ?, NOW()) ON DUPLICATE KEY UPDATE data = VALUES(data), updated_at = NOW()",
        [payload]
      )
      .catch((err: any) => console.warn('[Station Tariffs] MySQL upsert warning:', err?.message || err));
  } else if (pg) {
    void pg
      .query(
        "INSERT INTO wilpower_station_tariffs (id, data, updated_at) VALUES ('current', $1::jsonb, NOW()) ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data, updated_at = NOW()",
        [payload]
      )
      .catch((err: any) => console.warn('[Station Tariffs] Postgres upsert warning:', err?.message || err));
  }
}

export function applyPersistedTariffsToStations(stations: ChargingStation[]): void {
  for (const st of stations) {
    const entry = TARIFF_STATE.stations[st.stationId];
    const fallbackRate = TARIFF_STATE.defaultTariffPerKwh;
    st.connectors = st.connectors.map((c) => {
      const connOverride = entry?.connectors?.[String(c.connectorId)];
      const resolved =
        typeof connOverride === 'number' && Number.isFinite(connOverride) && connOverride > 0
          ? connOverride
          : typeof entry?.tariffPerKwh === 'number' && Number.isFinite(entry.tariffPerKwh) && entry.tariffPerKwh > 0
          ? entry.tariffPerKwh
          : typeof fallbackRate === 'number' && Number.isFinite(fallbackRate) && fallbackRate > 0
          ? fallbackRate
          : c.tariffPerKwh;
      const rounded = Number(resolved.toFixed(2));
      return {
        ...c,
        tariffPerKwh: rounded,
        tariffGhsPerKwh: rounded,
      };
    });
  }
}

export async function initStationTariffsStore(stations: ChargingStation[]): Promise<void> {
  loadFromDisk();
  const { mysql, pg } = getLedgerSqlPools();
  try {
    if (mysql) {
      await mysql.query(`
        CREATE TABLE IF NOT EXISTS wilpower_station_tariffs (
          id VARCHAR(64) PRIMARY KEY,
          data LONGTEXT NOT NULL,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
      `);
      const [rows] = (await mysql.query(
        "SELECT data FROM wilpower_station_tariffs WHERE id = 'current'"
      )) as any;
      if (rows && rows.length > 0) {
        const parsed = typeof rows[0].data === 'string' ? JSON.parse(rows[0].data) : rows[0].data;
        if (parsed && typeof parsed === 'object' && parsed.stations) {
          TARIFF_STATE = parsed;
          saveToDisk();
          console.log(
            `[Station Tariffs] Restored persisted tariffs from Hostinger MySQL (${Object.keys(TARIFF_STATE.stations).length} station(s)).`
          );
        }
      }
    } else if (pg) {
      await pg.query(`
        CREATE TABLE IF NOT EXISTS wilpower_station_tariffs (
          id TEXT PRIMARY KEY,
          data JSONB NOT NULL,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `);
      const res = await pg.query("SELECT data FROM wilpower_station_tariffs WHERE id = 'current'");
      if (res.rows.length > 0) {
        const parsed = typeof res.rows[0].data === 'string' ? JSON.parse(res.rows[0].data) : res.rows[0].data;
        if (parsed && typeof parsed === 'object' && parsed.stations) {
          TARIFF_STATE = parsed;
          saveToDisk();
        }
      }
    }
  } catch (err: any) {
    console.warn('[Station Tariffs] Cloud DB init warning (using disk fallback):', err?.message || err);
  }
  applyPersistedTariffsToStations(stations);
}

export function saveStationTariff(
  station: ChargingStation,
  tariffPerKwh: number,
  connectorId?: number,
  updatedBy = 'Admin'
): PersistedStationTariffEntry {
  const rounded = Number(tariffPerKwh.toFixed(2));
  const nowIso = new Date().toISOString();
  const prev = TARIFF_STATE.stations[station.stationId];
  const nextConnectors: Record<string, number> = { ...(prev?.connectors || {}) };

  if (connectorId !== undefined) {
    nextConnectors[String(connectorId)] = rounded;
  } else {
    for (const c of station.connectors) {
      nextConnectors[String(c.connectorId)] = rounded;
    }
  }

  const entry: PersistedStationTariffEntry = {
    stationId: station.stationId,
    tariffPerKwh: connectorId === undefined ? rounded : prev?.tariffPerKwh ?? rounded,
    connectors: nextConnectors,
    updatedAt: nowIso,
    updatedBy,
  };
  TARIFF_STATE.stations[station.stationId] = entry;
  TARIFF_STATE.updatedAt = nowIso;
  TARIFF_STATE.updatedBy = updatedBy;

  applyPersistedTariffsToStations([station]);
  saveToDisk();
  persistToCloud();
  return entry;
}

export function saveAllStationsTariff(
  stations: ChargingStation[],
  tariffPerKwh: number,
  updatedBy = 'Admin'
): PersistedTariffState {
  const rounded = Number(tariffPerKwh.toFixed(2));
  const nowIso = new Date().toISOString();
  TARIFF_STATE.defaultTariffPerKwh = rounded;
  TARIFF_STATE.updatedAt = nowIso;
  TARIFF_STATE.updatedBy = updatedBy;
  for (const st of stations) {
    const connMap: Record<string, number> = {};
    for (const c of st.connectors) {
      connMap[String(c.connectorId)] = rounded;
    }
    TARIFF_STATE.stations[st.stationId] = {
      stationId: st.stationId,
      tariffPerKwh: rounded,
      connectors: connMap,
      updatedAt: nowIso,
      updatedBy,
    };
  }
  applyPersistedTariffsToStations(stations);
  saveToDisk();
  persistToCloud();
  return TARIFF_STATE;
}

export function getStationTariffsSnapshot(): PersistedTariffState {
  return TARIFF_STATE;
}
