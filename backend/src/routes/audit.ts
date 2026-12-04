import { Router, Response } from 'express';
import { CustomRequest, authenticateToken } from '../middleware/auth';
import { withTenantClient } from '../db';

const router = Router();

// GET /api/audit-logs (Paginated audit logs for the authenticated tenant)
router.get('/', authenticateToken, async (req: CustomRequest, res: Response) => {
  const user = req.user!;
  const limit = Math.min(parseInt(req.query.limit as string) || 50, 100);
  const offset = parseInt(req.query.offset as string) || 0;
  const actionFilter = req.query.action as string;

  try {
    const result = await withTenantClient(user.tenantId, async (client) => {
      let query = `
        SELECT id, tenant_id, actor_email, action, resource_type, resource_id, details, ip_address, created_at
        FROM audit_logs
      `;
      const params: any[] = [];

      if (actionFilter) {
        query += ` WHERE action = $1`;
        params.push(actionFilter);
      }

      query += ` ORDER BY created_at DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`;
      params.push(limit, offset);

      const dbRes = await client.query(query, params);

      const countRes = await client.query('SELECT COUNT(*) FROM audit_logs');
      return {
        total: parseInt(countRes.rows[0].count, 10),
        items: dbRes.rows,
      };
    });

    return res.status(200).json(result);
  } catch (err) {
    console.error('Failed to query audit logs:', err);
    return res.status(500).json({ error: 'Internal server error.' });
  }
});

/**
 * Escapes a value safely for RFC 4180 CSV serialization.
 */
export function escapeCsvCell(value: unknown): string {
  const raw = value === null || value === undefined ? '' : typeof value === 'string' ? value : JSON.stringify(value);
  if (/[",\r\n]/.test(raw)) {
    return `"${raw.replace(/"/g, '""')}"`;
  }
  return raw;
}

/**
 * Formats audit log rows into an RFC 4180 CSV document.
 */
export function formatAuditLogsCsv(rows: any[]): string {
  const headers = ['id', 'created_at', 'actor_email', 'action', 'resource_type', 'resource_id', 'ip_address', 'details'];
  const lines = [headers.join(',')];
  for (const row of rows) {
    lines.push(
      [
        escapeCsvCell(row.id),
        escapeCsvCell(row.created_at instanceof Date ? row.created_at.toISOString() : row.created_at),
        escapeCsvCell(row.actor_email),
        escapeCsvCell(row.action),
        escapeCsvCell(row.resource_type),
        escapeCsvCell(row.resource_id),
        escapeCsvCell(row.ip_address),
        escapeCsvCell(row.details),
      ].join(',')
    );
  }
  return lines.join('\n') + '\n';
}

// GET /api/audit-logs/export?format=csv|json
router.get('/export', authenticateToken, async (req: CustomRequest, res: Response) => {
  const user = req.user!;
  const format = String(req.query.format || 'json').toLowerCase();

  try {
    const rows = await withTenantClient(user.tenantId, async (client) => {
      const dbRes = await client.query(
        `SELECT id, actor_email, action, resource_type, resource_id, details, ip_address, created_at
         FROM audit_logs
         ORDER BY created_at DESC
         LIMIT 1000`
      );
      return dbRes.rows;
    });

    if (format === 'csv') {
      const csv = formatAuditLogsCsv(rows);
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="allclear-audit-logs.csv"');
      return res.status(200).send(csv);
    }

    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="allclear-audit-logs.json"');
    return res.status(200).json({ exported_at: new Date().toISOString(), count: rows.length, items: rows });
  } catch (err) {
    console.error('Failed to export audit logs:', err);
    return res.status(500).json({ error: 'Internal server error.' });
  }
});

export default router;
