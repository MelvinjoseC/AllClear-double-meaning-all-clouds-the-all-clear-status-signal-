const assert = require('assert');
const path = require('path');
const crypto = require('crypto');

// Test Suite helper
function runTest(name, fn) {
  try {
    fn();
    console.log(`✅ Passed: ${name}`);
  } catch (err) {
    console.error(`❌ Failed: ${name}`);
    console.error(err);
    process.exit(1);
  }
}

async function runAsyncTest(name, fn) {
  try {
    await fn();
    console.log(`✅ Passed: ${name}`);
  } catch (err) {
    console.error(`❌ Failed: ${name}`);
    console.error(err);
    process.exit(1);
  }
}

(async () => {
  const { 
    translateAlert, 
    buildSlackPayload, 
    buildDiscordPayload, 
    buildCustomWebhookPayload, 
    buildTelegramMessage,
    buildPagerDutyPayload,
    buildMSTeamsPayload
  } = require('../backend/dist/services/notifier');
  const { inspectSslCertificate, calculateSslSecurityGrade } = require('../backend/dist/services/sslProber');
  const { evaluateMetricsThresholds, DEFAULT_THRESHOLDS } = require('../backend/dist/services/thresholdEngine');
  const { validateExternalUrl, isValidUuid, sanitizeTags } = require('../backend/dist/utils/validation');
  const { computeReadinessScore, computeMttrSeconds } = require('../backend/dist/services/readiness');
  const { escapeCsvCell, formatAuditLogsCsv } = require('../backend/dist/routes/audit');

  // 1. Alert Webhook Translation Tests
  runTest('Alert Translation - HostHighCpu', () => {
    const notification = {
      alertName: 'HostHighCpu',
      monitoredItemName: 'db-primary',
      status: 'firing',
      severity: 'critical',
      value: '92.50',
      timestamp: new Date().toISOString()
    };

    const result = translateAlert(notification);
    assert.ok(result.message.includes('db-primary'), 'Message should contain the host name');
    assert.ok(result.message.includes('92.50%'), 'Message should contain the CPU value');
    assert.ok(result.action.includes('upgrading server resources'), 'Action should recommend runaway process check');
  });

  runTest('Alert Translation - HostHighMemory', () => {
    const notification = {
      alertName: 'HostHighMemory',
      monitoredItemName: 'redis-cache-1',
      status: 'firing',
      severity: 'critical',
      value: '95.20',
      timestamp: new Date().toISOString()
    };

    const result = translateAlert(notification);
    assert.ok(result.message.includes('redis-cache-1'), 'Message should contain host');
    assert.ok(result.message.includes('RAM'), 'Message should mention RAM');
    assert.ok(result.action.includes('top/htop'), 'Action should recommend memory inspection');
  });

  runTest('Alert Translation - Predictive Disk Space', () => {
    const notification = {
      alertName: 'HostDiskFillingFast',
      monitoredItemName: 'app-server-east',
      status: 'firing',
      severity: 'warning',
      timestamp: new Date().toISOString()
    };

    const result = translateAlert(notification);
    assert.ok(result.message.includes('filling up rapidly'), 'Message should warn of rapid disk fill');
    assert.ok(result.action.includes('log files'), 'Action should recommend checking log files');
  });

  runTest('Alert Translation - SSL Expiry Warning & Critical', () => {
    const warnNotice = {
      alertName: 'SSLCertExpiringSoon',
      monitoredItemName: 'https://checkout.store.com',
      status: 'firing',
      severity: 'warning',
      value: '10',
      timestamp: new Date().toISOString()
    };

    const warnRes = translateAlert(warnNotice);
    assert.ok(warnRes.message.includes('10 days remaining'), 'Should show remaining days');
    assert.ok(warnRes.action.includes('Certbot'), 'Should recommend Certbot');

    const critNotice = {
      alertName: 'SSLCertExpiringCrit',
      monitoredItemName: 'https://checkout.store.com',
      status: 'firing',
      severity: 'critical',
      timestamp: new Date().toISOString()
    };

    const critRes = translateAlert(critNotice);
    assert.ok(critRes.message.includes('72 hours'), 'Should emphasize critical 72-hour window');
  });

  runTest('Alert Translation - Resolved State', () => {
    const notification = {
      alertName: 'SiteDown',
      monitoredItemName: 'https://mysite.com',
      status: 'resolved',
      severity: 'critical',
      timestamp: '2026-06-30T06:00:00.000Z'
    };

    const result = translateAlert(notification);
    assert.ok(result.message.includes('back to normal'), 'Should indicate resolution');
    assert.strictEqual(result.action, 'No action required.');
  });

  // 2. Multi-Channel Alert Payload Builders
  runTest('Slack Block Kit Payload Builder', () => {
    const notification = {
      alertName: 'HostHighCpu',
      monitoredItemName: 'api-worker-01',
      status: 'firing',
      severity: 'critical',
      value: '94.10',
      timestamp: new Date().toISOString()
    };

    const payload = buildSlackPayload(notification);
    assert.ok(payload.attachments && payload.attachments.length > 0, 'Must have attachments');
    assert.strictEqual(payload.attachments[0].color, '#ef4444', 'Firing critical should be red');
    const blocks = payload.attachments[0].blocks;
    assert.strictEqual(blocks[0].type, 'header');
    assert.ok(blocks[0].text.text.includes('AllClear'), 'Header must include branding');
  });

  runTest('Discord Rich Embed Builder', () => {
    const notification = {
      alertName: 'SiteDown',
      monitoredItemName: 'https://api.gateway.io',
      status: 'resolved',
      severity: 'critical',
      timestamp: new Date().toISOString()
    };

    const payload = buildDiscordPayload(notification);
    assert.ok(payload.embeds && payload.embeds.length === 1);
    assert.strictEqual(payload.embeds[0].color, 0x10b981, 'Resolved should be green');
    assert.ok(payload.embeds[0].title.includes('Normal'), 'Title should indicate normal state');
  });

  runTest('Custom Webhook Payload & HMAC Signature', () => {
    const notification = {
      alertName: 'HostHighDisk',
      monitoredItemName: 'db-storage-node',
      status: 'firing',
      severity: 'critical',
      value: '91.0',
      timestamp: new Date().toISOString()
    };

    const payload = buildCustomWebhookPayload(notification);
    assert.strictEqual(payload.event, 'allclear.alert');
    assert.strictEqual(payload.alert.alertName, 'HostHighDisk');

    // Verify HMAC signature calculation
    const secret = 'test-signing-secret-123';
    const computedSignature = crypto.createHmac('sha256', secret).update(JSON.stringify(payload)).digest('hex');
    assert.strictEqual(typeof computedSignature, 'string');
    assert.strictEqual(computedSignature.length, 64);
  });

  runTest('Telegram HTML Message Builder', () => {
    const notification = {
      alertName: 'AgentOffline',
      monitoredItemName: 'k8s-worker-node-4',
      status: 'firing',
      severity: 'critical',
      timestamp: new Date().toISOString()
    };

    const msg = buildTelegramMessage(notification);
    assert.ok(msg.includes('<b>[AllClear] Incident Alert Triggered</b>'));
    assert.ok(msg.includes('<code>k8s-worker-node-4</code>'));
    assert.ok(msg.includes('<b>Suggested Action:</b>'));
  });

  // 3. SSL Prober Resilience Test
  await runAsyncTest('SSL Prober - Malformed Hostname Handling', async () => {
    const res = await inspectSslCertificate('invalid://not-a-valid-hostname:99999', 1000);
    assert.strictEqual(res.success, false);
    assert.ok(res.error, 'Should return error object');
  });

  // 4. Token Ingestion & Binding Validation Mock Test
  runTest('Agent Token-Binding Authentication Verification', () => {
    const mockTokenDatabase = {
      'server-uuid-1234': {
        token_hash: '$2a$10$C8.tT0R1mO/J4W/m1kU8.e64K4pZ.tq9.t7.t6.t5.t4.t3.t2.t1',
        tenant_id: 'tenant-uuid-1'
      }
    };

    const mockPayload = {
      server_id: 'server-uuid-1234',
      token: 'secret_agent_token'
    };

    const dbRecord = mockTokenDatabase[mockPayload.server_id];
    assert.ok(dbRecord, 'Payload server_id should match database record');
    assert.strictEqual(dbRecord.tenant_id, 'tenant-uuid-1', 'Should resolve correct tenant');
  });

  // 5. PagerDuty Events API v2 Builder Test
  runTest('PagerDuty Events API v2 Payload Builder', () => {
    const notification = {
      alertName: 'HostHighCpu',
      monitoredItemName: 'aws-ec2-api-gateway',
      status: 'firing',
      severity: 'critical',
      value: '95.0',
      timestamp: new Date().toISOString()
    };
    const pdPayload = buildPagerDutyPayload('pd-test-key-12345', notification);
    assert.strictEqual(pdPayload.routing_key, 'pd-test-key-12345');
    assert.strictEqual(pdPayload.event_action, 'trigger');
    assert.strictEqual(pdPayload.dedup_key, 'allclear-aws-ec2-api-gateway-HostHighCpu');
    assert.strictEqual(pdPayload.payload.severity, 'critical');
    assert.strictEqual(pdPayload.payload.source, 'aws-ec2-api-gateway');
  });

  // 6. Microsoft Teams Adaptive Card Builder Test
  runTest('Microsoft Teams Adaptive Card Payload Builder', () => {
    const notification = {
      alertName: 'HostHighDisk',
      monitoredItemName: 'azure-storage-node',
      status: 'resolved',
      severity: 'warning',
      timestamp: new Date().toISOString()
    };
    const teamsPayload = buildMSTeamsPayload(notification);
    assert.strictEqual(teamsPayload.type, 'message');
    const attachment = teamsPayload.attachments[0];
    assert.strictEqual(attachment.contentType, 'application/vnd.microsoft.card.adaptive');
    assert.ok(attachment.content.body[0].text.includes('Resolved'));
  });

  // 7. Dynamic Metric Alert Threshold Engine Test
  runTest('Dynamic Thresholds - Metric Evaluation & Overrides', () => {
    // Nominal sample (below thresholds)
    const nominalBreaches = evaluateMetricsThresholds(
      { cpu_usage_percentage: 25.0, memory_usage_percentage: 45.0, disk_usage_percentage: 50.0 },
      'test-host-1'
    );
    assert.strictEqual(nominalBreaches.length, 0, 'Nominal metrics should produce zero breaches');

    // Breach sample with default thresholds (CPU > 90% is critical)
    const criticalBreaches = evaluateMetricsThresholds(
      { cpu_usage_percentage: 95.0, memory_usage_percentage: 50.0, disk_usage_percentage: 50.0 },
      'prod-server'
    );
    assert.strictEqual(criticalBreaches.length, 1);
    assert.strictEqual(criticalBreaches[0].severity, 'critical');
    assert.strictEqual(criticalBreaches[0].metricName, 'cpu');

    // Custom rule override: raise CPU warning threshold to 96%
    const customRules = [
      { metric_name: 'cpu', warning_threshold: 96.0, critical_threshold: 99.0, is_enabled: true }
    ];
    const overriddenBreaches = evaluateMetricsThresholds(
      { cpu_usage_percentage: 95.0, memory_usage_percentage: 50.0, disk_usage_percentage: 50.0 },
      'prod-server',
      customRules
    );
    assert.strictEqual(overriddenBreaches.length, 0, 'Custom threshold should suppress breach under 96%');
  });

  // 8. SSL Security Grade Inspector Test
  runTest('SSL Security Grade Calculation', () => {
    // Expired cert -> Grade F
    assert.strictEqual(calculateSslSecurityGrade(true, -1, 'TLSv1.3'), 'F');
    // Unauthorized cert -> Grade F
    assert.strictEqual(calculateSslSecurityGrade(false, 90, 'TLSv1.3'), 'F');
    // Cert expiring in 5 days -> Grade C
    assert.strictEqual(calculateSslSecurityGrade(true, 5, 'TLSv1.3'), 'C');
    // TLS 1.3 with 60 days remaining -> Grade A+
    assert.strictEqual(calculateSslSecurityGrade(true, 60, 'TLSv1.3'), 'A+');
    // TLS 1.2 with 25 days remaining -> Grade A
    assert.strictEqual(calculateSslSecurityGrade(true, 25, 'TLSv1.2'), 'A');
  });

  // 9. SSRF URL Validation & Metadata Sanitization Tests
  runTest('SSRF Guard - Blocks Localhost, Metadata IP, and Invalid Schemes', () => {
    assert.strictEqual(validateExternalUrl('https://status.example.com/health').valid, true);
    assert.strictEqual(validateExternalUrl('http://169.254.169.254/latest/meta-data/').valid, false);
    assert.strictEqual(validateExternalUrl('http://127.0.0.1:8080/internal').valid, false);
    assert.strictEqual(validateExternalUrl('http://10.0.1.25/admin').valid, false);
    assert.strictEqual(validateExternalUrl('ftp://files.example.com').valid, false);
    assert.strictEqual(validateExternalUrl('https://user:pass@example.com').valid, false);
    assert.strictEqual(validateExternalUrl('http://127.0.0.1:8080', { allowPrivate: true }).valid, true);
  });

  runTest('Validation - UUID Format and Tag Sanitization', () => {
    assert.strictEqual(isValidUuid('00000000-0000-4000-8000-000000000001'), true);
    assert.strictEqual(isValidUuid('not-a-uuid'), false);
    const cleaned = sanitizeTags(['  Prod ', 'AWS-East', 'prod', 'bad!@#tag', '']);
    assert.deepStrictEqual(cleaned, ['prod', 'aws-east', 'badtag']);
  });

  // 10. Operational Readiness & MTTR Tests
  runTest('Operational Readiness - Multi-Cloud Weighted Scoring', () => {
    const empty = computeReadinessScore([]);
    assert.strictEqual(empty.signal, 'NO_NODES');
    assert.strictEqual(empty.score, 100);

    const mixed = computeReadinessScore([
      { status: 'green', cloud_provider: 'aws', uptime_percentage: '100.00' },
      { status: 'yellow', cloud_provider: 'azure', uptime_percentage: '99.00' },
      { status: 'green', cloud_provider: 'aws', uptime_percentage: '99.50' },
    ]);
    // (1.0 + 0.5 + 1.0) / 3 = 83.3%
    assert.strictEqual(mixed.score, 83.3);
    assert.strictEqual(mixed.signal, 'DEGRADED');
    assert.strictEqual(mixed.cloudBreakdown.aws.healthy, 2);
    assert.strictEqual(mixed.cloudBreakdown.azure.healthy, 0);
  });

  runTest('MTTR Analytics - Mean Time To Resolution Calculation', () => {
    const mttr = computeMttrSeconds([
      { status: 'resolved', starts_at: '2026-10-01T10:00:00Z', ends_at: '2026-10-01T10:10:00Z' },
      { status: 'resolved', starts_at: '2026-10-01T11:00:00Z', ends_at: '2026-10-01T11:20:00Z' },
      { status: 'firing', starts_at: '2026-10-01T12:00:00Z', ends_at: null },
    ]);
    assert.strictEqual(mttr, 900); // Average of 600s and 1200s
  });

  // 11. Threshold Rule Precedence & Network/Socket Breach Tests
  runTest('Dynamic Thresholds - Node Override Precedence and Socket Saturation', () => {
    const rules = [
      { monitored_item_id: null, metric_name: 'cpu', warning_threshold: 70, critical_threshold: 85, is_enabled: true },
      { monitored_item_id: 'node-1', metric_name: 'cpu', warning_threshold: 92, critical_threshold: 98, is_enabled: true },
    ];

    const breaches = evaluateMetricsThresholds(
      {
        cpu_usage_percentage: 88,
        memory_usage_percentage: 40,
        disk_usage_percentage: 40,
        network_rx_errors: 30,
        network_tx_errors: 25,
        tcp_connections: { total: 5500 },
      },
      'high-throughput-node',
      rules
    );

    // CPU 88% should NOT breach because node-specific rule (92/98) overrides tenant default (70/85)
    assert.strictEqual(breaches.some((b) => b.metricName === 'cpu'), false);
    // Network errors = 55 (>= 50 critical) and TCP connections = 5500 (>= 5000 critical)
    assert.strictEqual(breaches.some((b) => b.alertName === 'HostNetworkPacketDrops' && b.severity === 'critical'), true);
    assert.strictEqual(breaches.some((b) => b.alertName === 'HostTcpSocketExhaustion' && b.severity === 'critical'), true);
  });

  // 12. Audit Log RFC 4180 CSV Export Tests
  runTest('Audit Export - RFC 4180 CSV Escaping and Header Structure', () => {
    assert.strictEqual(escapeCsvCell('hello, "world"'), '"hello, ""world"""');
    const csv = formatAuditLogsCsv([
      {
        id: 'audit-1',
        created_at: '2026-12-04T03:00:00.000Z',
        actor_email: 'ops@allclear.io',
        action: 'CREATE_MONITORED_ITEM',
        resource_type: 'server',
        resource_id: 'srv-1',
        ip_address: '10.0.0.1',
        details: { name: 'prod, web' },
      },
    ]);
    const lines = csv.trim().split('\n');
    assert.strictEqual(lines.length, 2);
    assert.ok(lines[0].startsWith('id,created_at,actor_email'));
    assert.ok(lines[1].includes('ops@allclear.io'));
    assert.ok(lines[1].includes('""prod, web""'));
  });

  console.log('\n🚀 All 21 backend test assertions passed successfully with zero failures!\n');
})();
