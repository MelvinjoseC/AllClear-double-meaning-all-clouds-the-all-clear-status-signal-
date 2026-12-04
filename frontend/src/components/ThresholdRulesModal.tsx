import React, { useState, useEffect } from 'react';
import { SlidersHorizontal, X, Plus, Trash2, AlertTriangle } from 'lucide-react';
import { MonitoredItem, ThresholdRule } from '../types';

interface ThresholdRulesModalProps {
  isOpen: boolean;
  onClose: () => void;
  token: string;
  items: MonitoredItem[];
}

export const ThresholdRulesModal: React.FC<ThresholdRulesModalProps> = ({
  isOpen,
  onClose,
  token,
  items,
}) => {
  const [rules, setRules] = useState<ThresholdRule[]>([]);
  const [defaults, setDefaults] = useState<Record<string, { warning: number; critical: number }>>({});
  const [metricName, setMetricName] = useState<'cpu' | 'memory' | 'disk' | 'network_errors' | 'tcp_connections'>('cpu');
  const [monitoredItemId, setMonitoredItemId] = useState('');
  const [warningThreshold, setWarningThreshold] = useState('80');
  const [criticalThreshold, setCriticalThreshold] = useState('90');
  const [error, setError] = useState<string | null>(null);

  const fetchRules = async () => {
    try {
      const res = await fetch('/api/agent/thresholds/rules', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) {
        const data = await res.json();
        setRules(data.rules || []);
        setDefaults(data.defaults || {});
      }
    } catch {
      setError('Failed to fetch threshold rules.');
    }
  };

  useEffect(() => {
    if (isOpen) {
      fetchRules();
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const handleCreateRule = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      const res = await fetch('/api/agent/thresholds/rules', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          monitored_item_id: monitoredItemId || null,
          metric_name: metricName,
          warning_threshold: Number(warningThreshold),
          critical_threshold: Number(criticalThreshold),
        }),
      });
      const data = await res.json();
      if (res.ok) {
        fetchRules();
      } else {
        setError(data.error || 'Failed to save rule.');
      }
    } catch {
      setError('Network error saving threshold rule.');
    }
  };

  const handleDeleteRule = async (id: string) => {
    try {
      const res = await fetch(`/api/agent/thresholds/rules/${id}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) fetchRules();
    } catch {
      // Ignore transient error
    }
  };

  const serverItems = items.filter((i) => i.type === 'server');

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-fade-in">
      <div className="bg-darkCard border border-darkBorder w-full max-w-2xl rounded-3xl p-6 md:p-8 shadow-2xl max-h-[90vh] flex flex-col">
        <div className="flex items-center justify-between pb-4 border-b border-darkBorder mb-6">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-amber-500/10 border border-amber-500/30 flex items-center justify-center text-amber-400">
              <SlidersHorizontal className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-lg font-bold text-white tracking-tight">Dynamic Metric Thresholds</h3>
              <p className="text-xs text-gray-400">Override default warning & critical limits per tenant or server.</p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-2 text-gray-400 hover:text-white rounded-xl hover:bg-darkBorder/40 transition-all"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {error && (
          <div className="mb-4 p-3 bg-red-950/30 border border-red-500/30 rounded-xl flex items-center gap-2 text-xs text-red-300">
            <AlertTriangle className="w-4 h-4 flex-shrink-0" />
            <span>{error}</span>
          </div>
        )}

        <form onSubmit={handleCreateRule} className="grid grid-cols-1 sm:grid-cols-4 gap-3 mb-6 bg-[#0b0f19] p-4 rounded-2xl border border-darkBorder">
          <div>
            <label className="block text-[11px] font-semibold text-gray-400 mb-1">Metric</label>
            <select
              value={metricName}
              onChange={(e) => setMetricName(e.target.value as any)}
              className="w-full bg-darkCard border border-darkBorder rounded-xl px-3 py-2 text-xs text-white focus:outline-none"
            >
              <option value="cpu">CPU (%)</option>
              <option value="memory">RAM (%)</option>
              <option value="disk">Disk (%)</option>
              <option value="network_errors">Net Errors</option>
              <option value="tcp_connections">TCP Sockets</option>
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-gray-400 mb-1">Scope</label>
            <select
              value={monitoredItemId}
              onChange={(e) => setMonitoredItemId(e.target.value)}
              className="w-full bg-darkCard border border-darkBorder rounded-xl px-3 py-2 text-xs text-white focus:outline-none"
            >
              <option value="">Tenant Default</option>
              {serverItems.map((srv) => (
                <option key={srv.id} value={srv.id}>
                  {srv.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-gray-400 mb-1">Warning / Critical</label>
            <div className="flex items-center gap-1.5">
              <input
                type="number"
                required
                value={warningThreshold}
                onChange={(e) => setWarningThreshold(e.target.value)}
                className="w-1/2 bg-darkCard border border-darkBorder rounded-xl px-2 py-2 text-xs text-amber-300 font-mono focus:outline-none"
              />
              <input
                type="number"
                required
                value={criticalThreshold}
                onChange={(e) => setCriticalThreshold(e.target.value)}
                className="w-1/2 bg-darkCard border border-darkBorder rounded-xl px-2 py-2 text-xs text-red-300 font-mono focus:outline-none"
              />
            </div>
          </div>

          <div className="flex items-end">
            <button
              type="submit"
              className="w-full py-2 bg-blue-600 hover:bg-blue-500 text-white rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition-all"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add Rule</span>
            </button>
          </div>
        </form>

        <div className="overflow-y-auto space-y-2.5 flex-1 pr-1">
          {rules.length === 0 ? (
            <div className="p-4 rounded-2xl bg-[#0b0f19] border border-darkBorder text-xs text-gray-400">
              Using platform defaults:{' '}
              <span className="font-mono text-gray-300">
                {Object.entries(defaults)
                  .map(([k, v]) => `${k}: ${v.warning}/${v.critical}`)
                  .join(' • ') || 'CPU 80/90, RAM 80/90, Disk 85/95'}
              </span>
            </div>
          ) : (
            rules.map((r) => {
              const targetName = r.monitored_item_id
                ? items.find((i) => i.id === r.monitored_item_id)?.name || 'Specific Server'
                : 'Tenant Default';
              return (
                <div
                  key={r.id}
                  className="flex items-center justify-between p-3.5 rounded-2xl bg-[#0b0f19] border border-darkBorder text-xs"
                >
                  <div className="flex items-center gap-3">
                    <span className="uppercase font-mono font-bold px-2 py-0.5 rounded bg-blue-500/10 text-blue-300 border border-blue-500/20">
                      {r.metric_name}
                    </span>
                    <span className="text-gray-300 font-medium">{targetName}</span>
                  </div>
                  <div className="flex items-center gap-4">
                    <span className="font-mono text-amber-300">Warn: {r.warning_threshold}</span>
                    <span className="font-mono text-red-400">Crit: {r.critical_threshold}</span>
                    <button
                      type="button"
                      onClick={() => handleDeleteRule(r.id)}
                      className="p-1.5 text-gray-400 hover:text-red-400 rounded-lg transition-all"
                      title="Delete Threshold Rule"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
