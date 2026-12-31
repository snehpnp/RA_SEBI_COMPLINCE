'use client';

import React, { useState, useEffect } from 'react';
import {
  Layers, Lock, CheckCircle2, Loader2, BarChart3, FileText
} from 'lucide-react';
import {
  AreaChart, Area, XAxis, YAxis, CartesianGrid, Tooltip as RechartsTooltip, ResponsiveContainer, ReferenceLine
} from 'recharts';
import api from '../../services/api';
import { toast } from 'react-hot-toast';

/**
 * Compute expiry payoff curve across a range of underlying spot prices for multi-leg Future & Option strategies.
 */
function buildPayoffData(legs: any[], spotPrice?: number | null) {
  if (!Array.isArray(legs) || legs.length === 0) return [];
  const strikes = legs.map((l) => Number(l.strikePrice || l.entryPrice || 0)).filter((n) => n > 0);
  const center = Number(spotPrice || 0) > 0
    ? Number(spotPrice)
    : strikes.length > 0
    ? strikes.reduce((a, b) => a + b, 0) / strikes.length
    : 24000;

  const minX = Math.round(center * 0.92);
  const maxX = Math.round(center * 1.08);
  const steps = 16;
  const stepSize = Math.max(1, Math.round((maxX - minX) / steps));

  const points: { spot: number; payoff: number }[] = [];
  for (let s = minX; s <= maxX; s += stepSize) {
    let total = 0;
    for (const l of legs) {
      const dir = String(l.callType || 'BUY').toUpperCase() === 'SELL' ? -1 : 1;
      const entry = Number(l.entryPrice || 0);
      const qty = Number(l.lots || 1) * Number(l.lotSize || 1);
      if (l.segment === 'FUTURE') {
        total += (s - entry) * qty * dir;
      } else {
        const k = Number(l.strikePrice || 0);
        const intrinsic = l.optionType === 'PE' ? Math.max(0, k - s) : Math.max(0, s - k);
        total += (intrinsic - entry) * qty * dir;
      }
    }
    points.push({ spot: s, payoff: Math.round(total) });
  }
  return points;
}

export default function ClientStrategiesTab() {
  const [strategies, setStrategies] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeSubTab, setActiveSubTab] = useState<'OPEN' | 'CLOSED'>('OPEN');
  const [expandedPayoffId, setExpandedPayoffId] = useState<string | null>(null);
  const [subscribingId, setSubscribingId] = useState<string | null>(null);

  const fetchStrategies = async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const res = await api.getClientStrategies();
      if (res.success && Array.isArray(res.data)) setStrategies(res.data);
    } catch {} finally {
      if (!silent) setLoading(false);
    }
  };

  useEffect(() => {
    fetchStrategies();
  }, []);

  const handleSubscribe = async (id: string) => {
    setSubscribingId(id);
    try {
      const res = await api.subscribeStandaloneStrategy(id);
      if (res.success) {
        toast.success('Strategy unlocked!');
        fetchStrategies();
      } else {
        toast.error(res.message || 'Failed to subscribe');
      }
    } catch (err: any) {
      toast.error(err.message || 'Failed to subscribe');
    } finally {
      setSubscribingId(null);
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center py-12">
        <Loader2 className="w-6 h-6 animate-spin text-indigo-500" />
      </div>
    );
  }

  if (strategies.length === 0) {
    return (
      <div className="p-10 text-center bg-white dark:bg-slate-900/50 rounded-2xl border border-slate-200 dark:border-white/10">
        <p className="text-sm font-semibold text-slate-700 dark:text-slate-200">No F&amp;O Strategies Published Yet</p>
      </div>
    );
  }

  const isClosedStatus = (st: string) => ['CLOSED', 'TARGET_HIT', 'SL_HIT', 'AVOIDED'].includes(st);
  const openStrategies = strategies.filter((s) => !isClosedStatus(s.status));
  const closedStrategies = strategies.filter((s) => isClosedStatus(s.status));
  const displayed = activeSubTab === 'OPEN' ? openStrategies : closedStrategies;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-xl font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <Layers className="w-5 h-5 text-indigo-500" /> F&amp;O Multi-Leg Strategies
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Hedged Option &amp; Future strategies with Max Profit/Loss, Margin, Payoff Chart &amp; Closed Track Record.
          </p>
        </div>
      </div>

      {/* 2-Tab Switcher: Open vs Closed */}
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 dark:border-white/10 pb-3">
        <button
          type="button"
          onClick={() => setActiveSubTab('OPEN')}
          className={`px-4 py-2 rounded-xl text-xs font-bold transition-colors flex items-center gap-2 ${
            activeSubTab === 'OPEN'
              ? 'bg-indigo-600 text-white shadow-sm'
              : 'bg-slate-100 dark:bg-white/5 text-slate-600 dark:text-slate-300'
          }`}
        >
          Open Strategies
          <span className={`px-1.5 py-0.5 rounded-full text-[10px] ${activeSubTab === 'OPEN' ? 'bg-white/20 text-white' : 'bg-slate-200 dark:bg-white/10'}`}>
            {openStrategies.length}
          </span>
        </button>
        <button
          type="button"
          onClick={() => setActiveSubTab('CLOSED')}
          className={`px-4 py-2 rounded-xl text-xs font-bold transition-colors flex items-center gap-2 ${
            activeSubTab === 'CLOSED'
              ? 'bg-indigo-600 text-white shadow-sm'
              : 'bg-slate-100 dark:bg-white/5 text-slate-600 dark:text-slate-300'
          }`}
        >
          Closed Strategies
          <span className={`px-1.5 py-0.5 rounded-full text-[10px] ${activeSubTab === 'CLOSED' ? 'bg-white/20 text-white' : 'bg-slate-200 dark:bg-white/10'}`}>
            {closedStrategies.length}
          </span>
        </button>
      </div>

      {displayed.length === 0 ? (
        <div className="p-8 rounded-2xl bg-white dark:bg-slate-900/60 border border-slate-200 dark:border-white/10 text-center space-y-2">
          <p className="text-sm font-bold text-slate-700 dark:text-slate-200">
            {activeSubTab === 'OPEN' ? 'No open strategies right now.' : 'No closed strategies yet.'}
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-6">
          {displayed.map((s) => {
            const pnl = Number(s.totalPnl || 0);
            const isClosed = isClosedStatus(s.status);
            const payoffData = expandedPayoffId === s.id ? buildPayoffData(s.legs || [], s.spotPrice) : [];

            return (
              <div key={s.id} className="bg-white dark:bg-slate-900/60 border border-slate-200 dark:border-white/10 rounded-2xl p-6 space-y-4 shadow-sm">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-lg font-bold text-slate-900 dark:text-white">{s.name}</h3>
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-indigo-500/15 text-indigo-600">{s.underlying}</span>
                      {s.spotPrice && (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-slate-100 dark:bg-white/10">
                          Spot: ₹{Number(s.spotPrice).toLocaleString('en-IN')}
                        </span>
                      )}
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-violet-500/15 text-violet-600">{s.strategyType}</span>

                      {!isClosed ? (
                        <span className="px-2.5 py-0.5 rounded-full text-xs font-extrabold bg-emerald-500/15 text-emerald-700 dark:text-emerald-400">
                          {s.status === 'PARTIALLY_CLOSED'
                            ? `PARTIALLY CLOSED (${s.closeOutcome === 'MAX_LOSS' ? `Loss -₹${Math.abs(pnl).toLocaleString('en-IN')}` : `Profit +₹${Math.abs(pnl).toLocaleString('en-IN')}`})`
                            : 'OPEN'}
                        </span>
                      ) : s.status === 'AVOIDED' ? (
                        <span className="px-2.5 py-0.5 rounded-full text-xs font-extrabold bg-slate-200 dark:bg-white/10 text-slate-700 dark:text-slate-300">
                          CLOSED · AVOIDED SIGNAL
                        </span>
                      ) : (
                        <span className={`px-2.5 py-0.5 rounded-full text-xs font-extrabold ${
                          pnl >= 0
                            ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400'
                            : 'bg-rose-500/15 text-rose-700 dark:text-rose-400'
                        }`}>
                          {pnl >= 0
                            ? `CLOSED ON PROFIT · +₹${pnl.toLocaleString('en-IN')}`
                            : `CLOSED ON LOSS · -₹${Math.abs(pnl).toLocaleString('en-IN')}`}
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-slate-500 mt-1">
                      {s.tradeDuration} · {s.riskLevel} Risk · Max Profit: ₹{s.maxProfit} · Max Loss: ₹{s.maxLoss} · Margin: ₹{Number(s.requiredMargin || 0).toLocaleString('en-IN')}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {s.hasActiveAccess ? (
                      <>
                        <span className="px-3 py-1 rounded-full text-xs font-bold bg-emerald-500/15 text-emerald-600 flex items-center gap-1">
                          <CheckCircle2 className="w-3.5 h-3.5" /> Active till {new Date(s.accessEndDate).toLocaleDateString('en-IN')}
                        </span>
                        {s.canRenew && s.accessType === 'STANDALONE_PAID' && (
                          <button
                            type="button"
                            disabled={subscribingId === s.id}
                            onClick={() => handleSubscribe(s.id)}
                            className="px-3 py-1 rounded-full text-xs font-bold bg-amber-500 hover:bg-amber-600 text-white"
                          >
                            {subscribingId === s.id ? 'Renewing...' : `Renew (${s.daysRemaining ?? 0}d left)`}
                          </button>
                        )}
                      </>
                    ) : (
                      <span className="px-3 py-1 rounded-full text-xs font-bold bg-amber-500/15 text-amber-600 flex items-center gap-1">
                        <Lock className="w-3.5 h-3.5" /> {s.accessEndDate ? 'Expired' : 'Locked'}
                      </span>
                    )}
                  </div>
                </div>

                {/* Legs Table (No Live CMP or Leg P&L shown on client) */}
                {s.legs && s.legs.length > 0 && (
                  <div className="overflow-x-auto border border-slate-200 dark:border-white/10 rounded-xl">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-slate-50 dark:bg-white/5 text-[10px] uppercase font-bold text-slate-500">
                        <tr>
                          <th className="px-3 py-2">Segment</th>
                          <th className="px-3 py-2">Action</th>
                          <th className="px-3 py-2">Expiry</th>
                          <th className="px-3 py-2">Contract</th>
                          <th className="px-3 py-2 text-right">Lots (Qty)</th>
                          <th className="px-3 py-2 text-right">Entry Price</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                        {s.legs.map((l: any, idx: number) => {
                          const qty = Number(l.lots || 1) * Number(l.lotSize || 1);
                          return (
                            <tr key={idx}>
                              <td className="px-3 py-2 font-bold">{l.segment}</td>
                              <td className="px-3 py-2">
                                <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${l.callType === 'BUY' ? 'bg-emerald-500/15 text-emerald-600' : 'bg-rose-500/15 text-rose-600'}`}>
                                  {l.callType}
                                </span>
                              </td>
                              <td className="px-3 py-2 font-mono">{l.expiry}</td>
                              <td className="px-3 py-2 font-mono font-bold">
                                {l.segment === 'OPTION' ? `${l.strikePrice} ${l.optionType}` : 'FUTURE'}
                              </td>
                              <td className="px-3 py-2 text-right font-mono">{l.lots} ({qty})</td>
                              <td className="px-3 py-2 text-right font-mono font-bold">₹{l.entryPrice}</td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}

                {s.closeRemark && (
                  <div className="p-3 rounded-xl bg-amber-50/70 dark:bg-amber-500/10 border border-amber-200/70 dark:border-amber-500/20 text-xs text-slate-700 dark:text-slate-200">
                    <span className="font-bold">Close Remark:</span> {s.closeRemark}
                  </div>
                )}

                {s.legs && s.legs.length > 0 && (
                  <div className="flex flex-wrap items-center gap-3">
                    <button
                      type="button"
                      onClick={() => setExpandedPayoffId(expandedPayoffId === s.id ? null : s.id)}
                      className="text-xs font-bold text-indigo-600 hover:underline flex items-center gap-1"
                    >
                      <BarChart3 className="w-3.5 h-3.5" />
                      {expandedPayoffId === s.id ? 'Hide Payoff Chart' : 'View Expiry Payoff Chart'}
                    </button>
                    {s.reportUrl && (
                      <a
                        href={s.reportUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="text-xs font-bold text-emerald-600 hover:underline flex items-center gap-1"
                      >
                        <FileText className="w-3.5 h-3.5" /> View Research Report
                      </a>
                    )}
                  </div>
                )}

                {expandedPayoffId === s.id && payoffData.length > 0 && (
                  <div className="p-4 rounded-xl bg-slate-50 dark:bg-white/5 border border-slate-200 dark:border-white/10">
                    <div className="text-xs font-bold text-slate-700 dark:text-slate-200 mb-2">Estimated Expiry Payoff (₹)</div>
                    <div className="h-48">
                      <ResponsiveContainer width="100%" height="100%">
                        <AreaChart data={payoffData}>
                          <CartesianGrid strokeDasharray="3 3" strokeOpacity={0.15} />
                          <XAxis dataKey="spot" tick={{ fontSize: 10 }} />
                          <YAxis tick={{ fontSize: 10 }} />
                          <RechartsTooltip formatter={(v: any) => [`₹${Number(v).toLocaleString('en-IN')}`, 'Payoff']} />
                          <ReferenceLine y={0} stroke="#64748b" strokeDasharray="3 3" />
                          <Area type="monotone" dataKey="payoff" stroke="#4F46E5" fill="#4F46E5" fillOpacity={0.2} />
                        </AreaChart>
                      </ResponsiveContainer>
                    </div>
                  </div>
                )}

                {s.rationale && (
                  <div className="p-3 rounded-xl bg-slate-50 dark:bg-white/5 text-xs text-slate-600 dark:text-slate-300">
                    <span className="font-bold">Rationale:</span> {s.rationale}
                  </div>
                )}

                {s.isLocked && (
                  <div className="pt-2 flex items-center justify-between gap-3 border-t border-slate-100 dark:border-white/5">
                    <span className="text-xs text-amber-600 font-semibold">
                      {s.accessType === 'STANDALONE_PAID'
                        ? `Subscribe for ₹${Number(s.price || 0).toLocaleString('en-IN')} (${s.validityDays || 30} days)`
                        : 'Upgrade your active Plan to unlock this Strategy.'}
                    </span>
                    {s.accessType === 'STANDALONE_PAID' && (
                      <button
                        type="button"
                        disabled={subscribingId === s.id}
                        onClick={() => handleSubscribe(s.id)}
                        className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold"
                      >
                        {subscribingId === s.id ? 'Activating...' : s.accessEndDate ? 'Renew Strategy' : 'Unlock Strategy'}
                      </button>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
