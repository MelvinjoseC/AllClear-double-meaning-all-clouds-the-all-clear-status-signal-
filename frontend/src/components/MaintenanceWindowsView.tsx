import React, { useState, useEffect } from 'react';
import { Calendar, Plus, Trash2, Power, Clock, AlertCircle } from 'lucide-react';
import { MaintenanceWindow, MonitoredItem } from '../types';

interface MaintenanceWindowsViewProps {
  token: string;
  items: MonitoredItem[];
}

export const MaintenanceWindowsView: React.FC<MaintenanceWindowsViewProps> = ({ token, items }) => {
  const [windows, setWindows] = useState<MaintenanceWindow[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [name, setName] = useState('');
  const [monitoredItemId, setMonitoredItemId] = useState('');
  const [startTime, setStartTime] = useState(() => new Date().toISOString().slice(0, 16));
  const [endTime, setEndTime] = useState(() => new Date(Date.now() + 2 * 3600 * 1000).toISOString().slice(0, 16));
  const [reason, setReason] = useState('');

  const fetchWindows = async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/maintenance-windows', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) {
        setWindows(await res.json());
      }
    } catch {
      setError('Failed to load maintenance windows.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchWindows();
  }, [token]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      const res = await fetch('/api/maintenance-windows', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          name,
          monitored_item_id: monitoredItemId || null,
          start_time: new Date(startTime).toISOString(),
          end_time: new Date(endTime).toISOString(),
          reason,
        }),
      });
      const data = await res.json();
      if (res.ok) {
        setName('');
        setReason('');
        fetchWindows();
      } else {
        setError(data.error || 'Failed to schedule maintenance window.');
      }
    } catch {
      setError('Network error while scheduling window.');
    }
  };

  const handleToggle = async (id: string) => {
    try {
      const res = await fetch(`/api/maintenance-windows/${id}/toggle`, {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) fetchWindows();
    } catch {
      // Ignore transient error
    }
  };

  const handleDelete = async (id: string) => {
    try {
      const res = await fetch(`/api/maintenance-windows/${id}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) fetchWindows();
    } catch {
      // Ignore transient error
    }
  };

  return (
    <div className="space-y-6">
      <div className="bg-darkCard border border-darkBorder rounded-3xl p-6">
        <div className="flex items-center gap-3 mb-5">
          <div className="w-10 h-10 rounded-2xl bg-amber-500/10 border border-amber-500/30 flex items-center justify-center text-amber-400">
            <Calendar className="w-5 h-5" />
          </div>
          <div>
            <h3 className="text-base font-bold text-white">Schedule Maintenance Window</h3>
            <p className="text-xs text-gray-400">Suppress false-positive alerts during planned upgrades and patching.</p>
          </div>
        </div>

        {error && (
          <div className="mb-4 p-3 bg-red-950/30 border border-red-500/30 rounded-xl flex items-center gap-2 text-xs text-red-300">
            <AlertCircle className="w-4 h-4 flex-shrink-0" />
            <span>{error}</span>
          </div>
        )}

        <form onSubmit={handleCreate} className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-semibold text-gray-400 mb-1">Window Title</label>
            <input
              type="text"
              required
              placeholder="PostgreSQL 16 Minor Upgrade"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full bg-[#0b0f19] border border-darkBorder rounded-xl px-4 py-2 text-xs text-white focus:outline-none focus:border-blue-500"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-gray-400 mb-1">Target Scope</label>
            <select
              value={monitoredItemId}
              onChange={(e) => setMonitoredItemId(e.target.value)}
              className="w-full bg-[#0b0f19] border border-darkBorder rounded-xl px-4 py-2 text-xs text-white focus:outline-none focus:border-blue-500"
            >
              <option value="">All Tenant Nodes (Global)</option>
              {items.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name} ({item.type})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-gray-400 mb-1">Start Time</label>
            <input
              type="datetime-local"
              required
              value={startTime}
              onChange={(e) => setStartTime(e.target.value)}
              className="w-full bg-[#0b0f19] border border-darkBorder rounded-xl px-4 py-2 text-xs text-white focus:outline-none focus:border-blue-500 font-mono"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-gray-400 mb-1">End Time</label>
            <input
              type="datetime-local"
              required
              value={endTime}
              onChange={(e) => setEndTime(e.target.value)}
              className="w-full bg-[#0b0f19] border border-darkBorder rounded-xl px-4 py-2 text-xs text-white focus:outline-none focus:border-blue-500 font-mono"
            />
          </div>

          <div className="md:col-span-2 flex flex-col sm:flex-row gap-3">
            <input
              type="text"
              placeholder="Reason / change ticket ID (optional)"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              className="flex-1 bg-[#0b0f19] border border-darkBorder rounded-xl px-4 py-2 text-xs text-white focus:outline-none focus:border-blue-500"
            />
            <button
              type="submit"
              className="px-5 py-2 bg-blue-600 hover:bg-blue-500 text-white rounded-xl text-xs font-bold flex items-center justify-center gap-2 transition-all"
            >
              <Plus className="w-4 h-4" />
              <span>Schedule Window</span>
            </button>
          </div>
        </form>
      </div>

      <div className="bg-darkCard border border-darkBorder rounded-3xl p-6">
        <h4 className="text-sm font-bold text-white mb-4">Scheduled & Active Windows</h4>
        {loading ? (
          <p className="text-xs text-gray-500">Loading maintenance windows...</p>
        ) : windows.length === 0 ? (
          <p className="text-xs text-gray-400">No maintenance windows configured yet.</p>
        ) : (
          <div className="space-y-3">
            {windows.map((w) => (
              <div
                key={w.id}
                className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-2xl bg-[#0b0f19] border border-darkBorder"
              >
                <div>
                  <div className="flex items-center gap-2 mb-1">
                    <span className="text-sm font-bold text-white">{w.name}</span>
                    <span
                      className={`text-[10px] font-bold uppercase px-2 py-0.5 rounded-full border ${
                        w.is_active
                          ? 'bg-amber-500/10 text-amber-300 border-amber-500/30'
                          : 'bg-gray-500/10 text-gray-400 border-gray-500/30'
                      }`}
                    >
                      {w.is_active ? 'Active' : 'Paused'}
                    </span>
                    <span className="text-[11px] font-mono text-blue-400">
                      {w.item_name || 'Global Scope'}
                    </span>
                  </div>
                  <div className="flex items-center gap-2 text-[11px] text-gray-400 font-mono">
                    <Clock className="w-3 h-3" />
                    <span>
                      {new Date(w.start_time).toLocaleString()} → {new Date(w.end_time).toLocaleString()}
                    </span>
                  </div>
                  {w.reason && <p className="text-xs text-gray-500 mt-1">{w.reason}</p>}
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleToggle(w.id)}
                    title={w.is_active ? 'Pause Window' : 'Activate Window'}
                    className="p-2 rounded-xl border border-darkBorder text-gray-300 hover:text-amber-300 hover:border-amber-500/40 transition-all"
                  >
                    <Power className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDelete(w.id)}
                    title="Delete Window"
                    className="p-2 rounded-xl border border-darkBorder text-gray-300 hover:text-red-400 hover:border-red-500/40 transition-all"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
