import express from 'express';
import cors from 'cors';
import rateLimit from 'express-rate-limit';
import * as bcrypt from 'bcryptjs';
import * as path from 'path';
import * as fs from 'fs';
import pool, { initDb, adminQuery } from './db';
import authRoutes from './routes/auth';
import monitoredRoutes, { syncBlackboxTargets } from './routes/monitored';
import agentRoutes, { metricsCache } from './routes/agent';
import alertRoutes from './routes/alerts';
import maintenanceRoutes from './routes/maintenance';
import statusPageRoutes from './routes/statusPage';
import auditRoutes from './routes/audit';
import channelRoutes from './routes/channels';
import sloRoutes from './routes/slo';
import config from './config';
import { CustomRequest } from './middleware/auth';

const app = express();
const PORT = config.port;

// Enable trusting proxy headers for rate limiting behind Nginx
app.set('trust proxy', 1);

// Middleware
app.use(cors());
app.use(express.json());

// ==============================================================================
// RATE LIMITERS
// ==============================================================================

// 1. Auth Endpoint Rate Limiting (5 requests per minute per IP)
const authLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 5,
  message: { error: 'Too many authentication attempts. Please try again in a minute.' },
  standardHeaders: true,
  legacyHeaders: false,
});

// 2. Global Public API Limiter (60 requests per minute per IP/Session)
const globalLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 60,
  message: { error: 'Too many requests. Please slow down.' },
  standardHeaders: true,
  legacyHeaders: false,
});

// Apply Limiters
app.use('/api/auth/login', authLimiter);
app.use('/api/auth/register', authLimiter);
app.use('/api/', globalLimiter); // Applies to /api/monitored-items, /api/alerts/history etc.

// ==============================================================================
// PUBLIC & INTERNAL ENDPOINTS
// ==============================================================================

// OpenAPI Specification & Interactive Documentation Viewer
app.get('/api/docs/openapi.json', (req, res) => {
  const specPath = path.join(__dirname, 'docs', 'openapi.json');
  if (fs.existsSync(specPath)) {
    return res.sendFile(specPath);
  }
  // Fallback for compiled dist structure where docs may reside in src
  const srcSpecPath = path.join(__dirname, '..', 'src', 'docs', 'openapi.json');
  if (fs.existsSync(srcSpecPath)) {
    return res.sendFile(srcSpecPath);
  }
  return res.status(404).json({ error: 'OpenAPI specification not found' });
});

app.get('/api/docs', (req, res) => {
  const html = `<!DOCTYPE html>
<html>
<head>
  <title>AllClear API Documentation</title>
  <meta charset="utf-8"/>
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <link rel="stylesheet" href="https://unpkg.com/swagger-ui-dist@5.11.0/swagger-ui.css" />
</head>
<body style="margin: 0; background: #0f172a;">
  <div id="swagger-ui"></div>
  <script src="https://unpkg.com/swagger-ui-dist@5.11.0/swagger-ui-bundle.js"></script>
  <script>
    window.onload = () => {
      window.ui = SwaggerUIBundle({
        url: '/api/docs/openapi.json',
        dom_id: '#swagger-ui',
        deepLinking: true,
        presets: [SwaggerUIBundle.presets.apis],
      });
    };
  </script>
</body>
</html>`;
  res.set('Content-Type', 'text/html');
  res.send(html);
});

// 1. Dead-man's switch / Platform health checker (DB connection cache mitigation)
let lastHealthCheck = 0;
let cachedHealthResult = true;

app.get('/health', async (req, res) => {
  const now = Date.now();
  if (now - lastHealthCheck < 2000) {
    // 2-second caching window: return cache instantly without hitting database
    if (cachedHealthResult) {
      return res.status(200).json({ status: 'ok', cached: true });
    } else {
      return res.status(500).json({ status: 'error', cached: true });
    }
  }

  try {
    // Probe database connection
    await adminQuery('SELECT 1');
    cachedHealthResult = true;
    lastHealthCheck = now;
    return res.status(200).json({
      status: 'ok',
      cached: false,
      pool: {
        total: pool.totalCount,
        idle: pool.idleCount,
        waiting: pool.waitingCount,
      },
      uptime: Math.floor(process.uptime()),
    });
  } catch (err) {
    console.error('[Health Check Error] Database query failed:', err);
    cachedHealthResult = false;
    lastHealthCheck = now;
    return res.status(500).json({ status: 'error', cached: false });
  }
});

// 2. Internal Metrics Exporter for Prometheus (Scraped only container-to-container)
app.get('/internal/metrics', (req, res) => {
  const lines: string[] = [];
  const now = Math.floor(Date.now() / 1000);

  // CPU
  lines.push('# HELP cloudmon_cpu_usage_percentage CPU usage percentage');
  lines.push('# TYPE cloudmon_cpu_usage_percentage gauge');
  // Memory
  lines.push('# HELP cloudmon_memory_usage_percentage Memory usage percentage');
  lines.push('# TYPE cloudmon_memory_usage_percentage gauge');
  lines.push('# HELP cloudmon_memory_total_bytes Memory total size in bytes');
  lines.push('# TYPE cloudmon_memory_total_bytes gauge');
  // Disk
  lines.push('# HELP cloudmon_disk_usage_percentage Disk usage percentage');
  lines.push('# TYPE cloudmon_disk_usage_percentage gauge');
  lines.push('# HELP cloudmon_disk_total_bytes Disk total size in bytes');
  lines.push('# TYPE cloudmon_disk_total_bytes gauge');
  // System Uptime
  lines.push('# HELP cloudmon_system_uptime_seconds System uptime in seconds');
  lines.push('# TYPE cloudmon_system_uptime_seconds gauge');
  // Last Seen
  lines.push('# HELP cloudmon_agent_last_seen_timestamp_seconds Agent last seen epoch timestamp');
  lines.push('# TYPE cloudmon_agent_last_seen_timestamp_seconds gauge');
  // Process Uptime
  lines.push('# HELP cloudmon_process_uptime_seconds Uptime of configured service processes in seconds');
  lines.push('# TYPE cloudmon_process_uptime_seconds gauge');
  // AllClear v2.1 extended metrics
  lines.push('# HELP allclear_cpu_usage_percentage CPU usage percentage');
  lines.push('# TYPE allclear_cpu_usage_percentage gauge');
  lines.push('# HELP allclear_memory_usage_percentage Memory usage percentage');
  lines.push('# TYPE allclear_memory_usage_percentage gauge');
  lines.push('# HELP allclear_disk_usage_percentage Disk usage percentage');
  lines.push('# TYPE allclear_disk_usage_percentage gauge');
  lines.push('# HELP allclear_swap_usage_percentage Swap memory usage percentage');
  lines.push('# TYPE allclear_swap_usage_percentage gauge');
  lines.push('# HELP allclear_load_average_1m System 1-minute load average');
  lines.push('# TYPE allclear_load_average_1m gauge');
  lines.push('# HELP allclear_network_rx_kbps Network receive throughput in KB/s');
  lines.push('# TYPE allclear_network_rx_kbps gauge');
  lines.push('# HELP allclear_network_tx_kbps Network transmit throughput in KB/s');
  lines.push('# TYPE allclear_network_tx_kbps gauge');

  for (const [serverId, entry] of Object.entries(metricsCache)) {
    // If agent has been silent beyond configured timeout, filter it out from active scrapes
    if (now - entry.metrics.last_seen > config.monitoring.agentHeartbeatTimeoutSec) {
      continue;
    }

    const labels = `tenant_id="${entry.tenantId}",monitored_item_id="${serverId}",hostname="${entry.name}"`;

    lines.push(`cloudmon_cpu_usage_percentage{${labels}} ${entry.metrics.cpu_usage_percentage}`);
    lines.push(`cloudmon_memory_usage_percentage{${labels}} ${entry.metrics.memory_usage_percentage}`);
    lines.push(`cloudmon_memory_total_bytes{${labels}} ${entry.metrics.memory_total_bytes}`);
    lines.push(`cloudmon_disk_usage_percentage{${labels}} ${entry.metrics.disk_usage_percentage}`);
    lines.push(`cloudmon_disk_total_bytes{${labels}} ${entry.metrics.disk_total_bytes}`);
    lines.push(`cloudmon_system_uptime_seconds{${labels}} ${entry.metrics.system_uptime_seconds}`);
    lines.push(`cloudmon_agent_last_seen_timestamp_seconds{${labels}} ${entry.metrics.last_seen}`);

    lines.push(`allclear_cpu_usage_percentage{${labels}} ${entry.metrics.cpu_usage_percentage}`);
    lines.push(`allclear_memory_usage_percentage{${labels}} ${entry.metrics.memory_usage_percentage}`);
    lines.push(`allclear_disk_usage_percentage{${labels}} ${entry.metrics.disk_usage_percentage}`);

    if (entry.metrics.swap_usage_percentage !== undefined) {
      lines.push(`allclear_swap_usage_percentage{${labels}} ${entry.metrics.swap_usage_percentage}`);
    }
    if (entry.metrics.load_average?.load_1m !== undefined) {
      lines.push(`allclear_load_average_1m{${labels}} ${entry.metrics.load_average.load_1m}`);
    }
    if (entry.metrics.network_rx_rate_kbps !== undefined) {
      lines.push(`allclear_network_rx_kbps{${labels}} ${entry.metrics.network_rx_rate_kbps}`);
    }
    if (entry.metrics.network_tx_rate_kbps !== undefined) {
      lines.push(`allclear_network_tx_kbps{${labels}} ${entry.metrics.network_tx_rate_kbps}`);
    }

    for (const [procName, uptime] of Object.entries(entry.metrics.processes)) {
      lines.push(`cloudmon_process_uptime_seconds{${labels},process_name="${procName}"} ${uptime}`);
    }

    if (entry.metrics.tcp_connections) {
      const conns = entry.metrics.tcp_connections;
      lines.push(`cloudmon_tcp_connections_total{${labels}} ${conns.total || 0}`);
      lines.push(`cloudmon_tcp_connections{${labels},state="established"} ${conns.established || 0}`);
      lines.push(`cloudmon_tcp_connections{${labels},state="time_wait"} ${conns.time_wait || 0}`);
      lines.push(`cloudmon_tcp_connections{${labels},state="close_wait"} ${conns.close_wait || 0}`);
      lines.push(`cloudmon_tcp_connections{${labels},state="listen"} ${conns.listen || 0}`);
    }

    if (entry.metrics.network_rx_errors !== undefined) {
      lines.push(`cloudmon_network_rx_errors{${labels}} ${entry.metrics.network_rx_errors}`);
    }
  }

  res.set('Content-Type', 'text/plain; version=0.0.4');
  res.status(200).send(lines.join('\n') + '\n');
});

// Bind routers
app.use('/api/auth', authRoutes);
app.use('/api/monitored-items', monitoredRoutes);
app.use('/api/agent', agentRoutes);
app.use('/api/maintenance-windows', maintenanceRoutes);
app.use('/api/audit-logs', auditRoutes);
app.use('/api/channels', channelRoutes);
app.use('/api/slo', sloRoutes);
app.use('/api/alerts', alertRoutes);
app.use('/api/public', statusPageRoutes);
app.use('/internal/alerts', alertRoutes); // Mounted as internal-only

// ==============================================================================
// DEMO SEEDING & IN-MEMORY METRICS REPLICATOR
// ==============================================================================

async function seedDemoData() {
  try {
    // Check if demo data is already present
    const check = await adminQuery(
      "SELECT 1 FROM tenants WHERE id = '00000000-0000-0000-0000-000000000001'"
    );
    if (check.rows.length > 0) {
      console.log('[Demo Seed] Demo database records already exist.');
      initDemoCache();
      return;
    }

    console.log('[Demo Seed] Seeding high-fidelity multi-cloud demo assets...');

    // 1. Tenant Creation (Acme Retail Corp)
    await adminQuery(
      "INSERT INTO tenants (id, name, whatsapp_number) VALUES ('00000000-0000-0000-0000-000000000001', 'Acme Retail Corp', '+14155238886')"
    );

    // 2. Demo User Creation (supports demo@allclear.io and admin@techcorp.com quick demo)
    const passHash = await bcrypt.hash('password123', 10);
    await adminQuery(
      `INSERT INTO users (id, tenant_id, email, password_hash)
       VALUES
       ('00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000001', 'demo@allclear.io', $1),
       ('00000000-0000-0000-0000-000000000011', '00000000-0000-0000-0000-000000000001', 'admin@techcorp.com', $1)`,
      [passHash]
    );

    // 3. Monitored Nodes (AWS Instance + Azure VM + 2 Web URLs)
    await adminQuery(
      `INSERT INTO monitored_items (id, tenant_id, type, name, url, cloud_provider, environment, tags, status, last_checked_at, uptime_percentage)
       VALUES 
       ('00000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000001', 'server', 'aws-ec2-prod-web', NULL, 'aws', 'production', ARRAY['edge','nginx','primary'], 'green', NOW(), 99.98),
       ('00000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-000000000001', 'server', 'azure-vm-db-replica', NULL, 'azure', 'production', ARRAY['database','mysql'], 'yellow', NOW(), 99.23),
       ('00000000-0000-0000-0000-000000000004', '00000000-0000-0000-0000-000000000001', 'url', 'shared-hosting-website', 'http://httpbin.org/status/200', 'gcp', 'production', ARRAY['public','web'], 'green', NOW(), 100.00),
       ('00000000-0000-0000-0000-000000000005', '00000000-0000-0000-0000-000000000001', 'url', 'marketing-blog', 'http://httpbin.org/status/500', 'digitalocean', 'staging', ARRAY['marketing','cms'], 'red', NOW(), 98.45)`
    );

    // 4. Secure Hashed Tokens for agent authentication simulation
    const tokenHash = await bcrypt.hash('agent_demotoken_change_me', 10);
    await adminQuery(
      `INSERT INTO agent_tokens (tenant_id, monitored_item_id, token_hash)
       VALUES 
       ('00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000002', $1),
       ('00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000003', $1)`,
      [tokenHash]
    );

    // 5. Historical alert logs
    await adminQuery(
      `INSERT INTO alert_history (tenant_id, monitored_item_id, alert_name, severity, status, message, suggested_action, starts_at, ends_at)
       VALUES
       ('00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000003', 'HostHighCpu', 'critical', 'firing', 
        '🚨 Your server [azure-vm-db-replica] is working very hard right now (CPU at 94.20%) and may slow down for visitors.', 
        'Consider upgrading server resources or checking for runaway processes using top/htop.', NOW() - INTERVAL '10 minutes', NULL),
       
       ('00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000005', 'SiteDown', 'critical', 'firing', 
        '🚨 Your website [marketing-blog] is currently OFFLINE.', 
        'Check your hosting provider''s status page, verify DNS settings, or restart your web server.', NOW() - INTERVAL '5 minutes', NULL),
       
       ('00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000004', 'SiteDown', 'critical', 'resolved', 
        '✅ [shared-hosting-website] is back to normal as of ' || (NOW() - INTERVAL '1 hour'), 
        'No action required.', NOW() - INTERVAL '2 hours', NOW() - INTERVAL '1 hour')`
    );

    console.log('[Demo Seed] Database tables successfully populated.');
    initDemoCache();
  } catch (err) {
    console.error('[Demo Seed Error] Failed to write demo mock data:', err);
  }
}

function initDemoCache() {
  console.log('[Demo Cache] Initializing periodic demo telemetry injection...');

  const refreshCache = () => {
    const nowEpoch = Math.floor(Date.now() / 1000);

    // AWS EC2 metrics
    metricsCache['00000000-0000-0000-0000-000000000002'] = {
      tenantId: '00000000-0000-0000-0000-000000000001',
      name: 'aws-ec2-prod-web',
      metrics: {
        cpu_usage_percentage: 14.50,
        memory_total_bytes: 8589934592,
        memory_used_bytes: 3881478144,
        memory_usage_percentage: 45.19,
        disk_total_bytes: 107374182400,
        disk_used_bytes: 40909563494,
        disk_usage_percentage: 38.10,
        system_uptime_seconds: 1036800.0,
        processes: {
          nginx: 1036800.0,
          postgres: 1036800.0
        },
        last_seen: nowEpoch
      }
    };

    // Azure SQL Replica VM metrics
    metricsCache['00000000-0000-0000-0000-000000000003'] = {
      tenantId: '00000000-0000-0000-0000-000000000001',
      name: 'azure-vm-db-replica',
      metrics: {
        cpu_usage_percentage: 94.20, // Firing alert
        memory_total_bytes: 17179869184,
        memory_used_bytes: 14173167616,
        memory_usage_percentage: 82.50,
        disk_total_bytes: 214748364800,
        disk_used_bytes: 138083196928,
        disk_usage_percentage: 64.30,
        system_uptime_seconds: 259200.0,
        processes: {
          mysql: 259200.0
        },
        last_seen: nowEpoch
      }
    };
  };

  refreshCache();
  // Keep metrics fresh inside Prometheus scrapes by updating timestamp
  setInterval(refreshCache, 10000);
}

// Start Server & Init database schema
const server = app.listen(PORT, async () => {
  console.log(`[AllClear Backend] Server running on port ${PORT}`);
  await initDb();
  await syncBlackboxTargets();
  await seedDemoData(); // Auto-seed mock data on boot
});

// Graceful Shutdown Handler
function handleGracefulShutdown(signal: string) {
  console.log(`[Lifecycle] Received ${signal}. Starting graceful shutdown...`);

  // Force shutdown after timeout in case of hanging connections
  const forceTimer = setTimeout(() => {
    console.error('[Lifecycle] Graceful shutdown timeout reached. Forcing process exit.');
    process.exit(1);
  }, 10000);
  forceTimer.unref();

  server.close(async () => {
    console.log('[Lifecycle] HTTP listener closed. Draining database connection pool...');
    try {
      await pool.end();
      console.log('[Lifecycle] PostgreSQL connection pool terminated cleanly.');
      process.exit(0);
    } catch (err) {
      console.error('[Lifecycle] Error closing database pool:', err);
      process.exit(1);
    }
  });
}

process.on('SIGTERM', () => handleGracefulShutdown('SIGTERM'));
process.on('SIGINT', () => handleGracefulShutdown('SIGINT'));
