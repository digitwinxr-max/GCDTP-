import React, { useState } from 'react';
import { AlertTriangle, Bell, Check, CheckCircle2, MapPin, X } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { AlertStatus, UnifiedAlert } from '../types/gcdtp';

interface NotificationPopoverProps {
  isOpen: boolean;
  onClose: () => void;
  alerts: UnifiedAlert[];
  onFocusAsset: (assetId: string) => void;
  onUpdateAlertStatus: (id: string, status: AlertStatus) => void;
}

export const NotificationPopover: React.FC<NotificationPopoverProps> = ({
  isOpen,
  onClose,
  alerts,
  onFocusAsset,
  onUpdateAlertStatus,
}) => {
  const [filter, setFilter] = useState<'active' | 'all'>('active');

  const visibleAlerts =
    filter === 'active'
      ? alerts.filter((a) => a.status !== 'resolved')
      : alerts;

  const openCount = alerts.filter((a) => a.status === 'open').length;

  const getSeverityStyle = (severity: UnifiedAlert['severity']) => {
    switch (severity) {
      case 'critical':
        return 'text-rose-300 border-rose-500/40 bg-rose-950/60';
      case 'high':
        return 'text-amber-300 border-amber-500/40 bg-amber-950/50';
      case 'moderate':
        return 'text-sky-300 border-sky-500/40 bg-sky-950/50';
      default:
        return 'text-emerald-300 border-emerald-500/40 bg-emerald-950/50';
    }
  };

  return (
    <AnimatePresence>
      {isOpen && (
        <>
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
            className="fixed inset-0 bg-slate-950/50 z-40 cursor-pointer"
          />
          <motion.div
            id="notification-panel"
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.14 }}
            className="fixed inset-3 md:inset-auto md:top-16 md:right-4 md:w-[420px] md:max-h-[calc(100dvh-84px)] z-50 bg-[#040e1a] border border-slate-800 rounded-xl shadow-2xl flex flex-col overflow-hidden text-slate-100"
          >
            <div className="px-4 py-3 border-b border-slate-800 bg-slate-950/70 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <Bell className="w-4 h-4 text-[#D9A441] shrink-0" />
                <div className="min-w-0">
                  <h2 className="text-sm font-display font-semibold text-white truncate">
                    Notifications &amp; Alerts
                  </h2>
                  <p className="text-xs text-slate-300 truncate">
                    <span className="font-mono tabular-nums">{openCount}</span> open ·{' '}
                    <span className="font-mono tabular-nums">{alerts.length}</span> total
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close notifications"
                className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg bg-slate-900 border border-slate-800 text-slate-300 hover:text-white cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="px-4 py-2 border-b border-slate-800/80 bg-slate-950/40 flex items-center gap-2">
              <button
                type="button"
                onClick={() => setFilter('active')}
                className={`px-3 py-1 rounded-lg text-xs font-medium cursor-pointer transition ${
                  filter === 'active'
                    ? 'bg-[#1B7F79] text-white'
                    : 'bg-slate-900 text-slate-300 hover:text-white border border-slate-800'
                }`}
              >
                Active ({alerts.filter((a) => a.status !== 'resolved').length})
              </button>
              <button
                type="button"
                onClick={() => setFilter('all')}
                className={`px-3 py-1 rounded-lg text-xs font-medium cursor-pointer transition ${
                  filter === 'all'
                    ? 'bg-[#1B7F79] text-white'
                    : 'bg-slate-900 text-slate-300 hover:text-white border border-slate-800'
                }`}
              >
                All ({alerts.length})
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-3 text-xs">
              {visibleAlerts.length === 0 ? (
                <div className="p-4 rounded-xl bg-slate-900/60 border border-slate-800 text-slate-300 text-center space-y-1">
                  <CheckCircle2 className="w-5 h-5 text-emerald-400 mx-auto" />
                  <p className="font-medium text-slate-200">No active alerts</p>
                  <p className="text-xs text-slate-400">
                    All monitored alerts are resolved or cleared.
                  </p>
                </div>
              ) : (
                visibleAlerts.map((alert) => (
                  <div
                    key={alert.id}
                    className="p-3 rounded-xl bg-slate-900/70 border border-slate-800 space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <AlertTriangle
                          className={`w-4 h-4 shrink-0 ${
                            alert.severity === 'critical'
                              ? 'text-rose-400'
                              : alert.severity === 'high'
                              ? 'text-amber-400'
                              : 'text-sky-400'
                          }`}
                        />
                        <span className="font-medium text-slate-100 truncate">
                          {alert.assetName}
                        </span>
                        <span className="font-mono text-xs text-slate-300 shrink-0">
                          {alert.assetId}
                        </span>
                      </div>
                      <span
                        className={`px-2 py-0.5 rounded border text-xs font-medium capitalize shrink-0 ${getSeverityStyle(
                          alert.severity
                        )}`}
                      >
                        {alert.severity}
                      </span>
                    </div>

                    <p className="text-xs text-slate-200 leading-relaxed">{alert.message}</p>

                    <div className="flex items-center justify-between gap-2 text-xs text-slate-300 pt-1 border-t border-slate-800/80">
                      <div>
                        <span>{alert.hazard}</span>
                        <span className="mx-1.5 text-slate-400">·</span>
                        <span>
                          Risk <span className="font-mono tabular-nums">{alert.riskIndex}/100</span>
                        </span>
                        <span className="mx-1.5 text-slate-400">·</span>
                        <span className="capitalize">{alert.status}</span>
                      </div>
                      <span className="font-mono text-xs text-slate-400 tabular-nums shrink-0">
                        {alert.updatedAt.slice(0, 10)}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => {
                          onFocusAsset(alert.assetId);
                          onClose();
                        }}
                        className="px-2.5 py-1 rounded-lg bg-slate-950 border border-slate-700 text-xs text-teal-300 hover:text-white flex items-center gap-1 cursor-pointer"
                      >
                        <MapPin className="w-3.5 h-3.5" />
                        <span>Focus</span>
                      </button>

                      {alert.status === 'open' && (
                        <button
                          type="button"
                          onClick={() => onUpdateAlertStatus(alert.id, 'acknowledged')}
                          className="px-2.5 py-1 rounded-lg bg-slate-950 border border-slate-700 text-xs text-slate-200 hover:text-white flex items-center gap-1 cursor-pointer"
                        >
                          <Check className="w-3.5 h-3.5" />
                          <span>Acknowledge</span>
                        </button>
                      )}

                      {alert.status !== 'resolved' && (
                        <button
                          type="button"
                          onClick={() => onUpdateAlertStatus(alert.id, 'resolved')}
                          className="px-2.5 py-1 rounded-lg bg-emerald-950/60 border border-emerald-500/40 text-xs text-emerald-300 hover:text-white flex items-center gap-1 cursor-pointer"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>Resolve</span>
                        </button>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>
          </motion.div>
        </>
      )}
    </AnimatePresence>
  );
};
