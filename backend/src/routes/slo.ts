import { Router, Response } from 'express';
import { withTenantClient } from '../db';
import { CustomRequest, authenticateToken } from '../middleware/auth';
import { computeMttrSeconds, computeReadinessScore } from '../services/readiness';

const router = Router();

// GET /api/slo/summary (Operational Readiness, SLO availability, and MTTR summary)
router.get('/summary', authenticateToken, async (req: CustomRequest, res: Response) => {
  const user = req.user!;

  try {
    const summary = await withTenantClient(user.tenantId, async (client) => {
      const itemsRes = await client.query(
        'SELECT status, cloud_provider, environment, uptime_percentage FROM monitored_items'
      );
      const alertsRes = await client.query(
        `SELECT status, severity, starts_at, ends_at
         FROM alert_history
         WHERE created_at >= NOW() - INTERVAL '30 days'`
      );

      const readiness = computeReadinessScore(itemsRes.rows);
      const mttrSeconds = computeMttrSeconds(alertsRes.rows);
      const firingCount = alertsRes.rows.filter((a: any) => a.status === 'firing').length;
      const resolvedCount = alertsRes.rows.filter((a: any) => a.status === 'resolved').length;
      const suppressedCount = alertsRes.rows.filter(
        (a: any) => a.status === 'suppressed_maintenance'
      ).length;

      return {
        readiness,
        incidents_30d: {
          firing: firingCount,
          resolved: resolvedCount,
          suppressed_maintenance: suppressedCount,
          mttr_seconds: mttrSeconds,
        },
        generated_at: new Date().toISOString(),
      };
    });

    return res.status(200).json(summary);
  } catch (err) {
    console.error('[SLO Summary Error]:', err);
    return res.status(500).json({ error: 'Internal server error.' });
  }
});

export default router;
