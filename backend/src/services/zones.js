import mongoose from 'mongoose';
import Site, { DEFAULT_ZONE } from '../models/Site.js';
import Hazard from '../models/Hazard.js';
import SafetyAssessment from '../models/SafetyAssessment.js';
import SafetyAlert from '../models/SafetyAlert.js';
import Incident from '../models/Incident.js';
import ApiError from '../utils/ApiError.js';

export const ZONE_RULES_VERSION = 'm8-zones-v1';

const OPEN_HAZARD_STATUSES = ['Open', 'Acknowledged', 'In Progress'];
const RISK_WEIGHT = { Low: 1, Medium: 2, High: 4, Critical: 8 };

/** Band for a 0–100 zone risk index. Higher is worse. */
export function zoneRiskBand(score) {
  if (score >= 70) return 'Critical';
  if (score >= 45) return 'High';
  if (score >= 20) return 'Medium';
  return 'Low';
}

function zoneCap(value) {
  return String(value || DEFAULT_ZONE).trim().slice(0, 120) || DEFAULT_ZONE;
}

/**
 * Zone risk map.
 *
 * A zone's index is a weighted count of open hazards (Critical 8, High 4,
 * Medium 2, Low 1) normalised against the busiest zone on the same site, so it
 * ranks areas relative to each other. It is a prioritisation indicator, not a
 * probability.
 */
export async function zoneRiskMap(siteId, options = {}) {
  if (!mongoose.isValidObjectId(siteId)) throw ApiError.badRequest('Invalid siteId');
  const site = await Site.findById(siteId).lean();
  if (!site) throw ApiError.notFound('Site not found');

  const days = Math.min(365, Math.max(1, Number(options.days) || 90));
  const since = new Date(Date.now() - days * 86_400_000);
  const objectId = new mongoose.Types.ObjectId(String(siteId));

  const [hazardRows, ppeRows, alertRows, incidentRows] = await Promise.all([
    Hazard.aggregate([
      { $match: { siteId: objectId, detectedAt: { $gte: since } } },
      {
        $group: {
          _id: { zone: { $ifNull: ['$zone', DEFAULT_ZONE] }, status: '$status', level: '$riskLevel' },
          count: { $sum: 1 },
          lastSeenAt: { $max: '$detectedAt' },
        },
      },
    ]),
    SafetyAssessment.aggregate([
      { $match: { siteId: objectId, createdAt: { $gte: since } } },
      { $unwind: { path: '$violations', preserveNullAndEmptyArrays: true } },
      {
        $group: {
          _id: { zone: { $ifNull: ['$zone', DEFAULT_ZONE] } },
          observations: { $sum: 1 },
          violations: {
            $sum: { $cond: [{ $ifNull: ['$violations.type', false] }, 1, 0] },
          },
          lastSeenAt: { $max: '$createdAt' },
        },
      },
    ]),
    SafetyAlert.aggregate([
      { $match: { siteId: objectId, status: 'Open', createdAt: { $gte: since } } },
      {
        $group: {
          _id: { zone: { $ifNull: ['$zone', DEFAULT_ZONE] } },
          openAlerts: { $sum: 1 },
          criticalAlerts: {
            $sum: { $cond: [{ $eq: ['$severity', 'Critical'] }, 1, 0] },
          },
        },
      },
    ]),
    Incident.aggregate([
      { $match: { siteId: objectId, occurredAt: { $gte: since } } },
      {
        $group: {
          _id: { zone: { $ifNull: ['$zone', DEFAULT_ZONE] } },
          incidents: { $sum: 1 },
          lastIncidentAt: { $max: '$occurredAt' },
        },
      },
    ]),
  ]);

  const configured = (site.zones || []).map((zone) => zone.name).filter(Boolean);
  const zones = new Map();
  const ensure = (name) => {
    const key = zoneCap(name);
    if (!zones.has(key)) {
      zones.set(key, {
        name: key,
        kind: (site.zones || []).find((zone) => zone.name === key)?.kind || 'General',
        hazards: 0,
        openHazards: 0,
        criticalHigh: 0,
        observations: 0,
        violations: 0,
        openAlerts: 0,
        criticalAlerts: 0,
        incidents: 0,
        riskIndex: 0,
        riskLevel: 'Low',
        lastActivityAt: null,
      });
    }
    return zones.get(key);
  };

  configured.forEach((name) => ensure(name));
  ensure(DEFAULT_ZONE);

  hazardRows.forEach((row) => {
    const zone = ensure(row._id.zone);
    zone.hazards += row.count;
    if (OPEN_HAZARD_STATUSES.includes(row._id.status)) {
      zone.openHazards += row.count;
      zone.riskIndex += row.count * (RISK_WEIGHT[row._id.level] || 1);
      if (row._id.level === 'Critical' || row._id.level === 'High') zone.criticalHigh += row.count;
    }
    if (row.lastSeenAt && (!zone.lastActivityAt || row.lastSeenAt > zone.lastActivityAt)) {
      zone.lastActivityAt = row.lastSeenAt;
    }
  });
  ppeRows.forEach((row) => {
    const zone = ensure(row._id.zone);
    zone.observations += row.observations;
    zone.violations += row.violations;
    if (row.lastSeenAt && (!zone.lastActivityAt || row.lastSeenAt > zone.lastActivityAt)) {
      zone.lastActivityAt = row.lastSeenAt;
    }
  });
  alertRows.forEach((row) => {
    const zone = ensure(row._id.zone);
    zone.openAlerts += row.openAlerts;
    zone.criticalAlerts += row.criticalAlerts;
  });
  incidentRows.forEach((row) => {
    const zone = ensure(row._id.zone);
    zone.incidents += row.incidents;
    if (row.lastIncidentAt && (!zone.lastActivityAt || row.lastIncidentAt > zone.lastActivityAt)) {
      zone.lastActivityAt = row.lastIncidentAt;
    }
  });

  const maxIndex = Math.max(1, ...[...zones.values()].map((zone) => zone.riskIndex));
  const list = [...zones.values()].map((zone) => {
    const normalized = Math.round((zone.riskIndex / maxIndex) * 100);
    return {
      ...zone,
      riskIndex: normalized,
      rawRiskIndex: zone.riskIndex,
      riskLevel: zoneRiskBand(normalized),
      highRisk: zone.criticalHigh > 0 || normalized >= 45,
    };
  });

  list.sort(
    (a, b) =>
      b.riskIndex - a.riskIndex ||
      b.openHazards - a.openHazards ||
      a.name.localeCompare(b.name),
  );

  return {
    rulesVersion: ZONE_RULES_VERSION,
    siteId: String(siteId),
    windowDays: days,
    zones: list,
    highRiskZones: list.filter((zone) => zone.highRisk),
    unassignedZone: DEFAULT_ZONE,
  };
}

/**
 * Inherent vs residual risk matrix (probability × impact).
 *
 * Inherent = every hazard recorded in the window, at the severity and
 * likelihood the rule engine assigned. Residual = hazards that are still open,
 * i.e. controls have not yet been recorded as applied. This is a transparent
 * definition, not a statistical re-estimate.
 */
export async function riskHeatmap(siteId, options = {}) {
  const match = {};
  if (siteId) {
    if (!mongoose.isValidObjectId(siteId)) throw ApiError.badRequest('Invalid siteId');
    match.siteId = new mongoose.Types.ObjectId(String(siteId));
  }
  const days = Math.min(365, Math.max(1, Number(options.days) || 90));
  match.detectedAt = { $gte: new Date(Date.now() - days * 86_400_000) };

  const rows = await Hazard.aggregate([
    { $match: match },
    {
      $group: {
        _id: { likelihood: '$likelihood', severity: '$severity', status: '$status' },
        count: { $sum: 1 },
      },
    },
  ]);

  const empty = () => {
    const cells = [];
    for (let likelihood = 1; likelihood <= 5; likelihood += 1) {
      for (let severity = 1; severity <= 5; severity += 1) {
        cells.push({ likelihood, severity, score: likelihood * severity, count: 0 });
      }
    }
    return cells;
  };

  const inherent = empty();
  const residual = empty();
  const findCell = (cells, likelihood, severity) =>
    cells.find((cell) => cell.likelihood === likelihood && cell.severity === severity);

  rows.forEach((row) => {
    const inherentCell = findCell(inherent, row._id.likelihood, row._id.severity);
    if (inherentCell) inherentCell.count += row.count;
    if (OPEN_HAZARD_STATUSES.includes(row._id.status)) {
      const residualCell = findCell(residual, row._id.likelihood, row._id.severity);
      if (residualCell) residualCell.count += row.count;
    }
  });

  const totals = (cells) => {
    const byBand = { Low: 0, Medium: 0, High: 0, Critical: 0 };
    let total = 0;
    cells.forEach((cell) => {
      total += cell.count;
      const band =
        cell.score <= 4 ? 'Low' : cell.score <= 9 ? 'Medium' : cell.score <= 16 ? 'High' : 'Critical';
      byBand[band] += cell.count;
    });
    return { total, byBand };
  };

  return {
    windowDays: days,
    axes: {
      x: { key: 'impact', label: 'Impact (severity 1–5)' },
      y: { key: 'probability', label: 'Probability (likelihood 1–5)' },
    },
    definitions: {
      inherent: 'Every hazard recorded in the window at the severity and likelihood the rule engine assigned.',
      residual: 'Hazards that are still open, i.e. no closure has been recorded.',
    },
    inherent: { cells: inherent, ...totals(inherent) },
    residual: { cells: residual, ...totals(residual) },
  };
}

/** Zone names for a site, including zones that only exist in records. */
export async function listZoneNames(siteId) {
  if (!mongoose.isValidObjectId(siteId)) throw ApiError.badRequest('Invalid siteId');
  const [site, hazardZones] = await Promise.all([
    Site.findById(siteId).lean(),
    Hazard.distinct('zone', { siteId }),
  ]);
  if (!site) throw ApiError.notFound('Site not found');
  const names = new Set([DEFAULT_ZONE, ...(site.zones || []).map((zone) => zone.name), ...hazardZones]);
  return [...names].filter(Boolean).sort();
}

/** Delete zone-scoped records when a site is removed. */
export async function deleteZoneDataForSite(siteId) {
  await Promise.all([
    Hazard.updateMany({ siteId }, { $unset: { zone: '' } }),
    SafetyAssessment.updateMany({ siteId }, { $unset: { zone: '' } }),
    SafetyAlert.updateMany({ siteId }, { $unset: { zone: '' } }),
    Incident.updateMany({ siteId }, { $unset: { zone: '' } }),
  ]);
}

export default {
  ZONE_RULES_VERSION,
  zoneRiskBand,
  zoneRiskMap,
  riskHeatmap,
  listZoneNames,
  deleteZoneDataForSite,
};
