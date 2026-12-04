// ==============================================================================
// ALLCLEAR OPERATIONAL READINESS & SLO SCORER
// ==============================================================================

export interface MonitoredNodeSnapshot {
  status: 'green' | 'yellow' | 'red';
  cloud_provider?: string;
  environment?: string;
  uptime_percentage?: number | string;
}

export interface IncidentTimestampSnapshot {
  status: string;
  starts_at: string | Date;
  ends_at?: string | Date | null;
}

export interface ReadinessSummary {
  score: number;
  signal: 'ALL_CLEAR' | 'DEGRADED' | 'CRITICAL_OUTAGE' | 'NO_NODES';
  totalNodes: number;
  healthyNodes: number;
  degradedNodes: number;
  criticalNodes: number;
  averageUptimePct: number;
  cloudBreakdown: Record<string, { total: number; healthy: number }>;
}

/**
 * Computes a weighted operational readiness score (0..100) across all monitored nodes.
 * Green = 1.0 weight, Yellow = 0.5 weight, Red = 0.0 weight.
 */
export function computeReadinessScore(nodes: MonitoredNodeSnapshot[]): ReadinessSummary {
  const totalNodes = nodes.length;
  if (totalNodes === 0) {
    return {
      score: 100,
      signal: 'NO_NODES',
      totalNodes: 0,
      healthyNodes: 0,
      degradedNodes: 0,
      criticalNodes: 0,
      averageUptimePct: 100,
      cloudBreakdown: {},
    };
  }

  let healthyNodes = 0;
  let degradedNodes = 0;
  let criticalNodes = 0;
  let weightedSum = 0;
  let uptimeSum = 0;
  const cloudBreakdown: Record<string, { total: number; healthy: number }> = {};

  for (const node of nodes) {
    const provider = node.cloud_provider || 'other';
    if (!cloudBreakdown[provider]) {
      cloudBreakdown[provider] = { total: 0, healthy: 0 };
    }
    cloudBreakdown[provider].total += 1;

    if (node.status === 'green') {
      healthyNodes += 1;
      weightedSum += 1.0;
      cloudBreakdown[provider].healthy += 1;
    } else if (node.status === 'yellow') {
      degradedNodes += 1;
      weightedSum += 0.5;
    } else {
      criticalNodes += 1;
    }

    const parsedUptime = Number(node.uptime_percentage ?? 100);
    uptimeSum += Number.isFinite(parsedUptime) ? parsedUptime : 100;
  }

  const score = Math.round((weightedSum / totalNodes) * 1000) / 10;
  const averageUptimePct = Math.round((uptimeSum / totalNodes) * 100) / 100;

  let signal: ReadinessSummary['signal'] = 'ALL_CLEAR';
  if (criticalNodes > 0) {
    signal = 'CRITICAL_OUTAGE';
  } else if (degradedNodes > 0) {
    signal = 'DEGRADED';
  }

  return {
    score,
    signal,
    totalNodes,
    healthyNodes,
    degradedNodes,
    criticalNodes,
    averageUptimePct,
    cloudBreakdown,
  };
}

/**
 * Computes Mean Time To Resolution (MTTR) in seconds from resolved alert records.
 */
export function computeMttrSeconds(incidents: IncidentTimestampSnapshot[]): number {
  let totalSeconds = 0;
  let resolvedCount = 0;

  for (const inc of incidents) {
    if (inc.status !== 'resolved' || !inc.ends_at) continue;
    const startMs = new Date(inc.starts_at).getTime();
    const endMs = new Date(inc.ends_at).getTime();
    if (!Number.isNaN(startMs) && !Number.isNaN(endMs) && endMs >= startMs) {
      totalSeconds += (endMs - startMs) / 1000;
      resolvedCount += 1;
    }
  }

  if (resolvedCount === 0) return 0;
  return Math.round(totalSeconds / resolvedCount);
}
