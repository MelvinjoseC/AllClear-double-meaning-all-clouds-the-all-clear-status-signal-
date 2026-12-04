import React, { useState, useEffect } from 'react';
import { X, Bell, Send, CheckCircle2, Trash2, Power, Plus, AlertTriangle } from 'lucide-react';
import { ChannelType, NotificationChannel } from '../types';

interface ChannelSettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  token: string;
}

export const ChannelSettingsModal: React.FC<ChannelSettingsModalProps> = ({
  isOpen,
  onClose,
  token,
}) => {
  const [channels, setChannels] = useState<NotificationChannel[]>([]);
  const [channelType, setChannelType] = useState<ChannelType>('slack');
  const [channelName, setChannelName] = useState('');
  const [endpointValue, setEndpointValue] = useState('');
  const [secondaryValue, setSecondaryValue] = useState('');
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [testingId, setTestingId] = useState<string | null>(null);

  const fetchChannels = async () => {
    try {
      const res = await fetch('/api/channels', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) {
        setChannels(await res.json());
      }
    } catch {
      // Ignore transient error
    }
  };

  useEffect(() => {
    if (isOpen && token) {
      fetchChannels();
    }
  }, [isOpen, token]);

  if (!isOpen) return null;

  const buildConfigJson = (): Record<string, any> => {
    if (channelType === 'slack' || channelType === 'discord' || channelType === 'msteams') {
      return { webhook_url: endpointValue.trim() };
    }
    if (channelType === 'webhook') {
      return { url: endpointValue.trim(), secret: secondaryValue.trim() || undefined };
    }
    if (channelType === 'telegram') {
      return { bot_token: endpointValue.trim(), chat_id: secondaryValue.trim() };
    }
    if (channelType === 'pagerduty') {
      return { routing_key: endpointValue.trim() };
    }
    return {};
  };

  const handleAddChannel = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setStatusMsg(null);

    try {
      const res = await fetch('/api/channels', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          name: channelName || `${channelType.toUpperCase()} Channel`,
          channel_type: channelType,
          config_json: buildConfigJson(),
          is_enabled: true,
        }),
      });
      const data = await res.json();
      if (res.ok) {
        setChannelName('');
        setEndpointValue('');
        setSecondaryValue('');
        setStatusMsg('Notification channel saved and activated.');
        setTimeout(() => setStatusMsg(null), 3000);
        fetchChannels();
      } else {
        setErrorMsg(data.error || 'Failed to save notification channel.');
      }
    } catch {
      setErrorMsg('Network error saving notification channel.');
    }
  };

  const handleTestPing = async (id: string) => {
    setTestingId(id);
    setErrorMsg(null);
    try {
      const res = await fetch(`/api/channels/${id}/test`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json();
      if (res.ok) {
        setStatusMsg(`Diagnostic test ping ${data.delivered ? 'delivered' : 'attempted'} for ${data.channel}.`);
        setTimeout(() => setStatusMsg(null), 3000);
      } else {
        setErrorMsg(data.error || 'Test ping failed.');
      }
    } catch {
      setErrorMsg('Network error sending test ping.');
    } finally {
      setTestingId(null);
    }
  };

  const handleToggleChannel = async (id: string) => {
    const res = await fetch(`/api/channels/${id}/toggle`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${token}` },
    });
    if (res.ok) fetchChannels();
  };

  const handleDeleteChannel = async (id: string) => {
    const res = await fetch(`/api/channels/${id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    });
    if (res.ok) fetchChannels();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-fade-in">
      <div className="bg-darkCard border border-darkBorder w-full max-w-2xl rounded-3xl p-6 md:p-8 shadow-2xl relative overflow-hidden max-h-[90vh] flex flex-col">
        <div className="flex items-center justify-between pb-4 border-b border-darkBorder mb-5 flex-shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-blue-500/10 border border-blue-500/30 flex items-center justify-center text-blue-400">
              <Bell className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-lg font-bold text-white tracking-tight">Notification Channels</h3>
              <p className="text-xs text-gray-400">Persist and test-ping Slack, Discord, Telegram, PagerDuty, MS Teams & Webhooks.</p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-2 text-gray-400 hover:text-white rounded-xl hover:bg-darkBorder/40 transition-all"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {statusMsg && (
          <div className="mb-4 p-3 bg-emerald-500/10 border border-emerald-500/30 rounded-xl flex items-center gap-2 text-xs text-emerald-300">
            <CheckCircle2 className="w-4 h-4 text-emerald-400 flex-shrink-0" />
            <span>{statusMsg}</span>
          </div>
        )}

        {errorMsg && (
          <div className="mb-4 p-3 bg-red-950/30 border border-red-500/30 rounded-xl flex items-center gap-2 text-xs text-red-300">
            <AlertTriangle className="w-4 h-4 text-red-400 flex-shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}

        <form onSubmit={handleAddChannel} className="bg-[#0b0f19] border border-darkBorder rounded-2xl p-4 space-y-3 mb-5 flex-shrink-0">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <select
              value={channelType}
              onChange={(e) => {
                setChannelType(e.target.value as ChannelType);
                setEndpointValue('');
                setSecondaryValue('');
              }}
              className="bg-darkCard border border-darkBorder rounded-xl px-3 py-2 text-xs text-white focus:outline-none"
            >
              <option value="slack">Slack Incoming Webhook</option>
              <option value="discord">Discord Webhook</option>
              <option value="msteams">Microsoft Teams Adaptive Card</option>
              <option value="pagerduty">PagerDuty Events API v2</option>
              <option value="telegram">Telegram Bot Channel</option>
              <option value="webhook">Custom HMAC Webhook</option>
            </select>

            <input
              type="text"
              required
              placeholder="Channel Label (e.g. #ops-incidents)"
              value={channelName}
              onChange={(e) => setChannelName(e.target.value)}
              className="bg-darkCard border border-darkBorder rounded-xl px-3 py-2 text-xs text-white placeholder-gray-600 focus:outline-none focus:border-blue-500"
            />
          </div>

          <input
            type={channelType === 'pagerduty' || channelType === 'telegram' ? 'text' : 'url'}
            required
            placeholder={
              channelType === 'pagerduty'
                ? 'PagerDuty 32-char Routing Key'
                : channelType === 'telegram'
                ? 'Telegram Bot Token (123456:ABC...)'
                : channelType === 'webhook'
                ? 'https://api.yourdomain.com/webhooks/allclear'
                : 'https://hooks.slack.com/services/...'
            }
            value={endpointValue}
            onChange={(e) => setEndpointValue(e.target.value)}
            className="w-full bg-darkCard border border-darkBorder rounded-xl px-3 py-2 text-xs text-white placeholder-gray-600 focus:outline-none focus:border-blue-500 font-mono"
          />

          {(channelType === 'telegram' || channelType === 'webhook') && (
            <input
              type="text"
              required={channelType === 'telegram'}
              placeholder={
                channelType === 'telegram'
                  ? 'Telegram Chat ID (e.g. -1001234567890)'
                  : 'HMAC-SHA256 Signing Secret (optional)'
              }
              value={secondaryValue}
              onChange={(e) => setSecondaryValue(e.target.value)}
              className="w-full bg-darkCard border border-darkBorder rounded-xl px-3 py-2 text-xs text-white placeholder-gray-600 focus:outline-none focus:border-blue-500 font-mono"
            />
          )}

          <button
            type="submit"
            className="w-full py-2.5 bg-blue-600 hover:bg-blue-500 text-white rounded-xl text-xs font-bold flex items-center justify-center gap-2 transition-all"
          >
            <Plus className="w-4 h-4" />
            <span>Save & Enable Channel</span>
          </button>
        </form>

        <div className="overflow-y-auto space-y-2.5 flex-1 pr-1">
          {channels.length === 0 ? (
            <p className="text-xs text-gray-500 text-center py-6">
              No custom notification channels configured yet.
            </p>
          ) : (
            channels.map((ch) => (
              <div
                key={ch.id}
                className="flex items-center justify-between p-3.5 rounded-2xl bg-[#0b0f19] border border-darkBorder text-xs"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <span className="uppercase font-mono font-bold px-2 py-0.5 rounded bg-blue-500/10 text-blue-300 border border-blue-500/20">
                    {ch.channel_type}
                  </span>
                  <span className="text-white font-semibold truncate">{ch.name}</span>
                  <span
                    className={`text-[10px] px-2 py-0.5 rounded-full border ${
                      ch.is_enabled
                        ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20'
                        : 'bg-gray-500/10 text-gray-400 border-gray-500/20'
                    }`}
                  >
                    {ch.is_enabled ? 'Enabled' : 'Disabled'}
                  </span>
                </div>

                <div className="flex items-center gap-1.5 flex-shrink-0">
                  <button
                    type="button"
                    onClick={() => handleTestPing(ch.id)}
                    disabled={testingId === ch.id}
                    className="px-2.5 py-1 bg-darkCard border border-darkBorder hover:border-blue-500/40 text-gray-300 hover:text-white rounded-lg flex items-center gap-1 transition-all"
                  >
                    <Send className="w-3 h-3" />
                    <span>{testingId === ch.id ? 'Sending...' : 'Test'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleToggleChannel(ch.id)}
                    title="Enable/Disable Channel"
                    className="p-1.5 text-gray-400 hover:text-amber-300 rounded-lg transition-all"
                  >
                    <Power className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDeleteChannel(ch.id)}
                    title="Delete Channel"
                    className="p-1.5 text-gray-400 hover:text-red-400 rounded-lg transition-all"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
