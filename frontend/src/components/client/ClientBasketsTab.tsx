'use client';

import React, { useState, useEffect } from 'react';
import {
  Layers, Lock, CheckCircle2, Loader2, History, TrendingUp, TrendingDown,
  Play, Briefcase, RefreshCw, RotateCcw, BarChart3, X, ArrowRight
} from 'lucide-react';
import {
  PieChart, Pie, Cell, Tooltip as RechartsTooltip, ResponsiveContainer,
  AreaChart, Area, XAxis, YAxis, CartesianGrid, BarChart, Bar
} from 'recharts';
import api from '../../services/api';
import { toast } from 'react-hot-toast';

const COLORS = ['#4F46E5', '#10B981', '#F59E0B', '#EC4899', '#06B6D4', '#8B5CF6', '#EF4444'];
const BROKERS = ['ZERODHA KITE', 'DHAN', 'ANGEL ONE', 'UPSTOX', 'MANUAL DEMAT'];

export default function ClientBasketsTab() {
  const [baskets, setBaskets] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeSubTab, setActiveSubTab] = useState<'ACTIVE' | 'EXPLORE'>('ACTIVE');
  const [subscribingId, setSubscribingId] = useState<string | null>(null);
  const [expandedHistoryId, setExpandedHistoryId] = useState<string | null>(null);
  const [expandedChartsId, setExpandedChartsId] = useState<string | null>(null);
  const [capitalInputs, setCapitalInputs] = useState<Record<string, number | ''>>({});
  const [busyId, setBusyId] = useState<string | null>(null);

  // Demat modal state
  const [dematBasket, setDematBasket] = useState<any | null>(null);
  const [selectedBroker, setSelectedBroker] = useState<string>('ZERODHA KITE');

  // Rebalance diff preview modal state
  const [rebalancePreview, setRebalancePreview] = useState<{ basket: any; data: any } | null>(null);

  const fetchBaskets = async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const res = await api.getClientBaskets();
      if (res.success && Array.isArray(res.data)) {
        setBaskets(res.data);
        const defaults: Record<string, number> = {};
        res.data.forEach((b: any) => {
          defaults[b.id] = b.minInvestment || 15000;
        });
        setCapitalInputs((prev) => ({ ...defaults, ...prev }));
      }
    } catch {} finally {
      if (!silent) setLoading(false);
    }
  };

  useEffect(() => {
    fetchBaskets();
    const timer = setInterval(() => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') {
        fetchBaskets(true);
      }
    }, 15000);
    return () => clearInterval(timer);
  }, []);

  const handleSubscribe = async (basketId: string) => {
    setSubscribingId(basketId);
    try {
      const res = await api.subscribeStandaloneBasket(basketId);
      if (res.success) {
        toast.success('Basket unlocked!');
        fetchBaskets();
      } else {
        toast.error(res.message || 'Failed to subscribe');
      }
    } catch (err: any) {
      toast.error(err.message || 'Failed to subscribe');
    } finally {
      setSubscribingId(null);
    }
  };

  const handleStartPortfolio = async (basketId: string, mode: 'PAPER' | 'DEMAT', broker?: string) => {
    const targetBasket = baskets.find((x) => x.id === basketId);
    const minInv = Number(targetBasket?.minInvestment || 0);
    const capital = Number(capitalInputs[basketId] ?? minInv);
    if (!Number.isFinite(capital) || capital < minInv) {
      toast.error(`Minimum investment for this basket is ₹${minInv.toLocaleString('en-IN')}`);
      return;
    }
    setBusyId(basketId);
    try {
      const res = await api.startClientBasketPortfolio(basketId, { mode, capital, dematBroker: broker });
      if (res.success) {
        toast.success(res.message || (mode === 'PAPER' ? 'Paper Trade started!' : 'Demat trade recorded!'));
        setDematBasket(null);
        setExpandedChartsId(basketId);
        fetchBaskets();
      } else {
        toast.error(res.message || 'Failed to start portfolio');
      }
    } catch (err: any) {
      toast.error(err.message || 'Failed to start portfolio');
    } finally {
      setBusyId(null);
    }
  };

  const handleOpenRebalancePreview = async (b: any) => {
    setBusyId(b.id);
    try {
      const res = await api.previewClientBasketRebalance(b.id);
      if (res.success) {
        setRebalancePreview({ basket: b, data: res.data });
      } else {
        toast.error(res.message || 'Failed to load rebalance preview');
      }
    } catch (err: any) {
      toast.error(err.message || 'Failed to load rebalance preview');
    } finally {
      setBusyId(null);
    }
  };

  const handleApplyRebalance = async () => {
    if (!rebalancePreview) return;
    const bId = rebalancePreview.basket.id;
    setBusyId(bId);
    try {
      const res = await api.applyClientBasketRebalance(bId);
      if (res.success) {
        toast.success(res.message || 'Rebalance applied!');
        setRebalancePreview(null);
        fetchBaskets();
      } else {
        toast.error(res.message || 'Failed to apply rebalance');
      }
    } catch (err: any) {
      toast.error(err.message || 'Failed to apply rebalance');
    } finally {
      setBusyId(null);
    }
  };

  const handleResetPortfolio = async (basketId: string) => {
    setBusyId(basketId);
    try {
      const res = await api.resetClientBasketPortfolio(basketId);
      if (res.success) {
        toast.success('Portfolio reset');
        fetchBaskets();
      }
    } catch (err: any) {
      toast.error(err.message || 'Failed to reset');
    } finally {
      setBusyId(null);
    }
  };

  if (loading) {
    return <div className="py-16 flex justify-center"><Loader2 className="w-6 h-6 animate-spin text-indigo-500" /></div>;
  }

  if (baskets.length === 0) {
    return null;
  }

  const activeBaskets = baskets.filter((b) => b.hasActiveAccess);
  const exploreBaskets = baskets.filter(
    (b) => !b.hasActiveAccess || (b.canRenew && b.accessType === 'STANDALONE_PAID')
  );
  const displayedBaskets = activeSubTab === 'ACTIVE' ? activeBaskets : exploreBaskets;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-xl font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <Layers className="w-5 h-5 text-indigo-500" /> Model Baskets
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">Curated research portfolios with Paper Trade simulation, Demat execution, live P&amp;L &amp; version history.</p>
        </div>
        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-500/20">
          <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
          Live CMP · Auto 15s
        </span>
      </div>

      {/* 2-Tab Switcher: Active vs Explore/Renew */}
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 dark:border-white/10 pb-3">
        <button
          type="button"
          onClick={() => setActiveSubTab('ACTIVE')}
          className={`px-4 py-2 rounded-xl text-xs font-bold transition-colors flex items-center gap-2 ${
            activeSubTab === 'ACTIVE'
              ? 'bg-indigo-600 text-white shadow-sm'
              : 'bg-slate-100 dark:bg-white/5 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-white/10'
          }`}
        >
          My Active Baskets
          <span className={`px-1.5 py-0.5 rounded-full text-[10px] ${activeSubTab === 'ACTIVE' ? 'bg-white/20 text-white' : 'bg-slate-200 dark:bg-white/10'}`}>
            {activeBaskets.length}
          </span>
        </button>
        <button
          type="button"
          onClick={() => setActiveSubTab('EXPLORE')}
          className={`px-4 py-2 rounded-xl text-xs font-bold transition-colors flex items-center gap-2 ${
            activeSubTab === 'EXPLORE'
              ? 'bg-indigo-600 text-white shadow-sm'
              : 'bg-slate-100 dark:bg-white/5 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-white/10'
          }`}
        >
          Explore / Buy &amp; Renew
          <span className={`px-1.5 py-0.5 rounded-full text-[10px] ${activeSubTab === 'EXPLORE' ? 'bg-white/20 text-white' : 'bg-slate-200 dark:bg-white/10'}`}>
            {exploreBaskets.length}
          </span>
        </button>
      </div>

      {displayedBaskets.length === 0 ? (
        <div className="p-8 rounded-2xl bg-white dark:bg-slate-900/60 border border-slate-200 dark:border-white/10 text-center space-y-2">
          <p className="text-sm font-bold text-slate-700 dark:text-slate-200">
            {activeSubTab === 'ACTIVE'
              ? 'No active baskets yet.'
              : 'All published baskets are active and not due for renewal yet.'}
          </p>
          {activeSubTab === 'ACTIVE' && exploreBaskets.length > 0 && (
            <button
              type="button"
              onClick={() => setActiveSubTab('EXPLORE')}
              className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold"
            >
              Browse Available Baskets ({exploreBaskets.length})
            </button>
          )}
        </div>
      ) : (
      <div className="grid grid-cols-1 gap-6">
        {displayedBaskets.map((b) => {
          const p = b.portfolio;
          const isPositive = (p?.pnlAmount || 0) >= 0;
          const capitalVal = capitalInputs[b.id] ?? (b.minInvestment || 15000);

          // Build version growth chart data
          const growthData = p
            ? [
                ...(p.versionSnapshots || []).map((s: any) => ({
                  name: `v${s.version}`,
                  Invested: s.investedAmount,
                  Value: s.portfolioValueAtApply,
                  PnL: s.pnlAmount
                })),
                {
                  name: 'Live',
                  Invested: p.actualInvested,
                  Value: p.currentTotalValue,
                  PnL: p.pnlAmount
                }
              ]
            : [];

          const stockPnlData = p
            ? (p.holdings || []).map((h: any) => ({
                symbol: h.symbol,
                PnL: h.pnl,
                Value: h.currentValue
              }))
            : [];

          return (
            <div key={b.id} className="bg-white dark:bg-slate-900/60 border border-slate-200 dark:border-white/10 rounded-2xl p-6 space-y-5 shadow-sm">
              {/* Header */}
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-lg font-bold text-slate-900 dark:text-white">{b.name}</h3>
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-indigo-500/15 text-indigo-600">
                      v{b.currentVersion || 1}
                    </span>
                    {(() => {
                      const gainPct = p
                        ? Number(p.pnlPercent || 0)
                        : (() => {
                            const minInv = Number(b.minInvestment || 0);
                            let inv = 0;
                            let gain = 0;
                            let wSum = 0;
                            for (const c of b.constituents || []) {
                              const sp = Number(c.suggestedPrice || 0);
                              const cmp = Number(c.cmpPrice || 0);
                              const w = Number(c.weightPercent || 0);
                              const dir = String(c.action || 'BUY').toUpperCase() === 'SELL' ? -1 : 1;
                              const base = sp > 0 ? sp : cmp;
                              const effCmp = cmp > 0 ? cmp : base;
                              const qty = base > 0 && minInv > 0 ? Math.floor((minInv * (w / 100)) / base) : 0;
                              inv += qty * base;
                              gain += qty * dir * (effCmp - base);
                              if (sp > 0 && cmp > 0) wSum += (w / 100) * dir * ((cmp - sp) / sp) * 100;
                            }
                            return inv > 0 ? Math.round((gain / inv) * 10000) / 100 : Math.round(wSum * 100) / 100;
                          })();
                      return (
                        <span className={`px-3 py-1 rounded-full text-xs sm:text-sm font-extrabold tracking-tight ${
                          gainPct > 0
                            ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 border border-emerald-500/25'
                            : gainPct < 0
                            ? 'bg-rose-500/15 text-rose-700 dark:text-rose-400 border border-rose-500/25'
                            : 'bg-slate-100 dark:bg-white/10 text-slate-600 dark:text-slate-300'
                        }`}>
                          {gainPct > 0 ? `▲ +${gainPct}%` : gainPct < 0 ? `▼ ${gainPct}%` : `${gainPct}%`} Gain
                        </span>
                      );
                    })()}
                    {p && (
                      <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${p.mode === 'PAPER' ? 'bg-violet-500/15 text-violet-600' : 'bg-sky-500/15 text-sky-600'}`}>
                        {p.mode === 'PAPER' ? 'PAPER TRADE' : `DEMAT · ${p.dematBroker || 'MANUAL'}`}
                      </span>
                    )}
                  </div>
                  <span className="text-xs font-medium text-slate-500">
                    {b.riskLevel} Risk · {b.rebalanceFrequency} · Min ₹{Number(b.minInvestment || 0).toLocaleString('en-IN')}
                    {(b.launchDate || b.rebalanceHistory?.length > 0) && (
                      <> · Launched {new Date(
                        b.rebalanceHistory?.length
                          ? b.rebalanceHistory[b.rebalanceHistory.length - 1].rebalanceDate
                          : b.launchDate
                      ).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}</>
                    )}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {b.hasActiveAccess ? (
                    <>
                      <span className="px-3 py-1 rounded-full text-xs font-bold bg-emerald-500/15 text-emerald-600 flex items-center gap-1">
                        <CheckCircle2 className="w-3.5 h-3.5" /> Active till {new Date(b.accessEndDate).toLocaleDateString('en-IN')}
                      </span>
                      {b.canRenew && b.accessType === 'STANDALONE_PAID' && (
                        <button
                          type="button"
                          disabled={subscribingId === b.id}
                          onClick={() => handleSubscribe(b.id)}
                          className="px-3 py-1 rounded-full text-xs font-bold bg-amber-500 hover:bg-amber-600 text-white shadow-sm"
                        >
                          {subscribingId === b.id ? 'Renewing...' : `Renew (${b.daysRemaining ?? 0}d left)`}
                        </button>
                      )}
                    </>
                  ) : (
                    <span className="px-3 py-1 rounded-full text-xs font-bold bg-amber-500/15 text-amber-600 flex items-center gap-1">
                      <Lock className="w-3.5 h-3.5" /> {b.accessEndDate ? 'Expired' : 'Locked'}
                    </span>
                  )}
                </div>
              </div>

              {b.description && <p className="text-xs text-slate-600 dark:text-slate-400">{b.description}</p>}

              {/* Active Portfolio KPIs & Pending Rebalance */}
              {p && (
                <div className="space-y-4 p-4 rounded-2xl bg-slate-50 dark:bg-white/5 border border-slate-200/80 dark:border-white/10">
                  {p.hasPendingRebalance && (
                    <div className="flex flex-wrap items-center justify-between gap-3 p-3 rounded-xl bg-amber-500/10 border border-amber-500/30">
                      <div className="flex items-center gap-2 text-xs font-bold text-amber-700 dark:text-amber-300">
                        <RefreshCw className="w-4 h-4 animate-spin" />
                        New Rebalance (v{b.currentVersion}) available! Your portfolio is on v{p.appliedVersion}.
                      </div>
                      <button
                        type="button"
                        disabled={busyId === b.id}
                        onClick={() => handleOpenRebalancePreview(b)}
                        className="px-3.5 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold flex items-center gap-1"
                      >
                        <RefreshCw className="w-3.5 h-3.5" /> Preview &amp; Apply Rebalance
                      </button>
                    </div>
                  )}

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    <div className="p-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200/70 dark:border-white/10">
                      <div className="text-[10px] font-bold uppercase text-slate-500">Actual Invested</div>
                      <div className="text-base font-extrabold text-slate-900 dark:text-white mt-0.5">
                        ₹{Number(p.actualInvested || 0).toLocaleString('en-IN')}
                      </div>
                      <div className="text-[10px] text-slate-400">Cash left: ₹{Number(p.cashBalance || 0).toLocaleString('en-IN')}</div>
                    </div>

                    <div className="p-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200/70 dark:border-white/10">
                      <div className="text-[10px] font-bold uppercase text-slate-500">Current Value</div>
                      <div className="text-base font-extrabold text-slate-900 dark:text-white mt-0.5">
                        ₹{Number(p.currentHoldingsValue || 0).toLocaleString('en-IN')}
                      </div>
                      <div className="text-[10px] text-slate-400">Total w/ Cash: ₹{Number(p.currentTotalValue || 0).toLocaleString('en-IN')}</div>
                    </div>

                    <div className="p-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200/70 dark:border-white/10">
                      <div className="text-[10px] font-bold uppercase text-slate-500">Overall Return (P&amp;L)</div>
                      <div className={`text-base font-extrabold mt-0.5 flex items-center gap-1 ${isPositive ? 'text-emerald-600' : 'text-rose-600'}`}>
                        {isPositive ? <TrendingUp className="w-4 h-4" /> : <TrendingDown className="w-4 h-4" />}
                        {isPositive ? '+' : ''}₹{Number(p.pnlAmount || 0).toLocaleString('en-IN')}
                      </div>
                      <div className={`text-[11px] font-bold ${isPositive ? 'text-emerald-600' : 'text-rose-600'}`}>
                        {isPositive ? '+' : ''}{p.pnlPercent}%
                      </div>
                    </div>

                    <div className="p-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200/70 dark:border-white/10 flex flex-col justify-between">
                      <div>
                        <div className="text-[10px] font-bold uppercase text-slate-500">Portfolio Actions</div>
                        <div className="text-xs font-bold text-slate-700 dark:text-slate-300 mt-0.5">Synced: v{p.appliedVersion}</div>
                      </div>
                      <div className="flex items-center gap-2 mt-2">
                        <button
                          type="button"
                          onClick={() => setExpandedChartsId(expandedChartsId === b.id ? null : b.id)}
                          className="text-[11px] font-bold text-indigo-600 hover:underline flex items-center gap-1"
                        >
                          <BarChart3 className="w-3.5 h-3.5" /> {expandedChartsId === b.id ? 'Hide Graphs' : 'Graphs'}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleResetPortfolio(b.id)}
                          className="text-[11px] font-bold text-slate-400 hover:text-rose-500 flex items-center gap-0.5 ml-auto"
                          title="Reset Portfolio"
                        >
                          <RotateCcw className="w-3 h-3" /> Reset
                        </button>
                      </div>
                    </div>
                  </div>

                  {/* Graphs Section */}
                  {expandedChartsId === b.id && (
                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 pt-2">
                      <div className="p-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200/70 dark:border-white/10">
                        <div className="text-xs font-bold text-slate-700 dark:text-slate-200 mb-2">Version-wise Value Growth</div>
                        <div className="h-44">
                          <ResponsiveContainer width="100%" height="100%">
                            <AreaChart data={growthData}>
                              <CartesianGrid strokeDasharray="3 3" strokeOpacity={0.15} />
                              <XAxis dataKey="name" tick={{ fontSize: 10 }} />
                              <YAxis tick={{ fontSize: 10 }} />
                              <RechartsTooltip />
                              <Area type="monotone" dataKey="Invested" stroke="#94a3b8" fill="#94a3b8" fillOpacity={0.15} />
                              <Area type="monotone" dataKey="Value" stroke="#4F46E5" fill="#4F46E5" fillOpacity={0.25} />
                            </AreaChart>
                          </ResponsiveContainer>
                        </div>
                      </div>
                      <div className="p-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200/70 dark:border-white/10">
                        <div className="text-xs font-bold text-slate-700 dark:text-slate-200 mb-2">Stock-wise P&amp;L (₹)</div>
                        <div className="h-44">
                          <ResponsiveContainer width="100%" height="100%">
                            <BarChart data={stockPnlData}>
                              <CartesianGrid strokeDasharray="3 3" strokeOpacity={0.15} />
                              <XAxis dataKey="symbol" tick={{ fontSize: 10 }} />
                              <YAxis tick={{ fontSize: 10 }} />
                              <RechartsTooltip />
                              <Bar dataKey="PnL" radius={[4, 4, 0, 0]}>
                                {stockPnlData.map((entry: any, idx: number) => (
                                  <Cell key={idx} fill={entry.PnL >= 0 ? '#10B981' : '#EF4444'} />
                                ))}
                              </Bar>
                            </BarChart>
                          </ResponsiveContainer>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Holdings Table */}
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="text-[10px] text-slate-500 uppercase border-b border-slate-200 dark:border-white/10">
                          <th className="py-1.5">Stock</th>
                          <th className="py-1.5">Qty</th>
                          <th className="py-1.5">Avg Buy</th>
                          <th className="py-1.5">Live CMP</th>
                          <th className="py-1.5">Invested</th>
                          <th className="py-1.5">Current</th>
                          <th className="py-1.5 text-right">P&amp;L</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200/60 dark:divide-white/5">
                        {(p.holdings || []).map((h: any, idx: number) => {
                          const avg = Number(h.avgBuyPrice || 0);
                          const cmp = Number(h.currentPrice || 0);
                          const isSell = String(h.action || 'BUY').toUpperCase() === 'SELL';
                          const isFavorable = cmp > 0 && avg > 0 ? (isSell ? cmp <= avg : cmp >= avg) : true;
                          return (
                          <tr key={idx}>
                            <td className="py-2 font-bold text-xs">{h.symbol}</td>
                            <td className="py-2 font-mono text-xs">{h.qty}</td>
                            <td className="py-2 font-mono text-xs">₹{h.avgBuyPrice}</td>
                            <td className="py-2">
                              <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md font-mono text-xs font-bold ${
                                cmp === avg
                                  ? 'bg-slate-100 dark:bg-white/10 text-slate-700 dark:text-slate-300'
                                  : isFavorable
                                  ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400'
                                  : 'bg-rose-500/15 text-rose-700 dark:text-rose-400'
                              }`}>
                                {cmp !== avg && (cmp > avg ? '▲' : '▼')} ₹{h.currentPrice}
                              </span>
                            </td>
                            <td className="py-2 font-mono text-xs">₹{Number(h.investedAmount || 0).toLocaleString('en-IN')}</td>
                            <td className="py-2 font-mono text-xs font-semibold">₹{Number(h.currentValue || 0).toLocaleString('en-IN')}</td>
                            <td className={`py-2 text-right font-mono text-xs font-extrabold ${h.pnl >= 0 ? 'text-emerald-600' : 'text-rose-600'}`}>
                              {h.pnl >= 0 ? '+' : ''}₹{h.pnl} ({h.pnlPercent}%)
                            </td>
                          </tr>
                        );})}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* Start Paper Trade or Trade on Demat CTA when active and no portfolio started yet */}
              {b.hasActiveAccess && !p && (() => {
                const minInv = Number(b.minInvestment || 0);
                const numericCapital = capitalVal === '' ? 0 : Number(capitalVal);
                const isBelowMin = capitalVal === '' || !Number.isFinite(numericCapital) || numericCapital < minInv;
                return (
                <div className="p-4 rounded-2xl bg-indigo-50/70 dark:bg-indigo-950/20 border border-indigo-200/70 dark:border-indigo-500/20 flex flex-wrap items-center justify-between gap-4">
                  <div className="flex items-center gap-3">
                    <div>
                      <label className="block text-[10px] font-bold uppercase text-slate-500">
                        Investment Capital (₹) · Min ₹{minInv.toLocaleString('en-IN')}
                      </label>
                      <input
                        type="number"
                        min={minInv || 1000}
                        value={capitalVal}
                        onChange={(e) =>
                          setCapitalInputs({
                            ...capitalInputs,
                            [b.id]: e.target.value === '' ? '' : Number(e.target.value)
                          })
                        }
                        className={`mt-1 w-40 px-3 py-1.5 text-sm font-bold rounded-xl border bg-white dark:bg-slate-900 ${
                          isBelowMin
                            ? 'border-rose-500 text-rose-600 focus:outline-none'
                            : 'border-slate-300 dark:border-white/10'
                        }`}
                      />
                    </div>
                    <div className={`text-xs ${isBelowMin ? 'text-rose-600 font-semibold' : 'text-slate-600 dark:text-slate-300'}`}>
                      {isBelowMin
                        ? `Minimum ₹${minInv.toLocaleString('en-IN')} required to start.`
                        : 'Auto-calculates whole shares & live P&L across versions.'}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={busyId === b.id || isBelowMin}
                      onClick={() => handleStartPortfolio(b.id, 'PAPER')}
                      className="px-4 py-2 rounded-xl bg-violet-600 hover:bg-violet-700 disabled:opacity-50 disabled:cursor-not-allowed text-white text-xs font-bold flex items-center gap-1.5 shadow-sm"
                    >
                      <Play className="w-3.5 h-3.5" /> Paper Trade
                    </button>
                    <button
                      type="button"
                      disabled={busyId === b.id || isBelowMin}
                      onClick={() => {
                        if (isBelowMin) {
                          toast.error(`Minimum investment for this basket is ₹${minInv.toLocaleString('en-IN')}`);
                          return;
                        }
                        setDematBasket(b);
                      }}
                      className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 disabled:cursor-not-allowed text-white text-xs font-bold flex items-center gap-1.5 shadow-sm"
                    >
                      <Briefcase className="w-3.5 h-3.5" /> Trade on Demat
                    </button>
                  </div>
                </div>
                );
              })()}

              {/* Basket Allocation Chart & Constituents */}
              {b.constituents && b.constituents.length > 0 && (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 items-center pt-2 border-t border-slate-100 dark:border-white/5">
                  <div className="h-32">
                    <ResponsiveContainer width="100%" height="100%">
                      <PieChart>
                        <Pie data={b.constituents} dataKey="weightPercent" nameKey="symbol" cx="50%" cy="50%" innerRadius={26} outerRadius={46} paddingAngle={2}>
                          {b.constituents.map((_: any, idx: number) => (
                            <Cell key={idx} fill={COLORS[idx % COLORS.length]} />
                          ))}
                        </Pie>
                        <RechartsTooltip formatter={(v: any) => `${v}%`} />
                      </PieChart>
                    </ResponsiveContainer>
                  </div>
                  <div className="sm:col-span-2 overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="text-[10px] text-slate-500 uppercase border-b border-slate-100 dark:border-white/5">
                          <th className="py-1">Stock</th>
                          <th className="py-1">Weight</th>
                          <th className="py-1">Est. Qty</th>
                          <th className="py-1">Action</th>
                          <th className="py-1">Suggested / CMP</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                        {b.constituents.map((c: any, idx: number) => {
                          const unitPrice = Number(c.suggestedPrice || c.cmpPrice || 0);
                          const numericCap = capitalVal === '' ? Number(b.minInvestment || 0) : Number(capitalVal);
                          const estQty = unitPrice > 0 ? Math.floor((numericCap * (Number(c.weightPercent || 0) / 100)) / unitPrice) : 0;
                          const sp = Number(c.suggestedPrice || 0);
                          const cmp = Number(c.cmpPrice || 0);
                          const isSell = String(c.action || 'BUY').toUpperCase() === 'SELL';
                          const isFavorable = sp > 0 && cmp > 0 ? (isSell ? cmp <= sp : cmp >= sp) : true;
                          return (
                          <tr key={idx}>
                            <td className="py-2 font-bold text-xs">{c.symbol}</td>
                            <td className="py-2 font-mono text-xs">{c.weightPercent}%</td>
                            <td className="py-2 font-mono text-xs font-bold text-indigo-600">{estQty > 0 ? estQty : '-'}</td>
                            <td className="py-2 font-semibold text-xs">{c.action}</td>
                            <td className="py-2 text-xs font-mono">
                              <span className="text-slate-500">{c.suggestedPrice != null ? `₹${c.suggestedPrice}` : '-'}</span>
                              <span className="mx-1 text-slate-400">/</span>
                              {c.cmpPrice != null ? (
                                <span className={`inline-flex items-center gap-0.5 px-2 py-0.5 rounded-md font-bold ${
                                  sp <= 0 || cmp === sp
                                    ? 'bg-slate-100 dark:bg-white/10 text-slate-700 dark:text-slate-300'
                                    : isFavorable
                                    ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400'
                                    : 'bg-rose-500/15 text-rose-700 dark:text-rose-400'
                                }`}>
                                  {sp > 0 && cmp !== sp && (cmp > sp ? '▲' : '▼')} ₹{c.cmpPrice}
                                </span>
                              ) : '-'}
                            </td>
                          </tr>
                        );})}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {b.rationale && (
                <div className="p-3 rounded-xl bg-slate-50 dark:bg-white/5 text-xs text-slate-600 dark:text-slate-300">
                  <span className="font-bold">Rationale:</span> {b.rationale}
                </div>
              )}

              {/* Version History */}
              {b.rebalanceHistory && b.rebalanceHistory.length > 0 && (
                <div className="space-y-3 pt-1">
                  <button
                    type="button"
                    onClick={() => setExpandedHistoryId(expandedHistoryId === b.id ? null : b.id)}
                    className="text-xs font-bold text-indigo-600 hover:underline flex items-center gap-1.5"
                  >
                    <History className="w-3.5 h-3.5" />
                    {expandedHistoryId === b.id
                      ? 'Hide Version History'
                      : `View Version History (${b.rebalanceHistory.length} version${b.rebalanceHistory.length > 1 ? 's' : ''})`}
                  </button>

                  {expandedHistoryId === b.id && (
                    <div className="space-y-3 max-h-72 overflow-y-auto pr-1">
                      {b.rebalanceHistory.map((ver: any, vIdx: number) => (
                        <div key={ver._id || vIdx} className="p-3 rounded-xl border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-white/5 space-y-2">
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-indigo-600 text-white">
                                v{ver.version || b.rebalanceHistory.length - vIdx}
                              </span>
                              <span className="text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                                {new Date(ver.rebalanceDate).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}
                              </span>
                            </div>
                            {vIdx === 0 && (
                              <span className="text-[10px] font-bold text-emerald-600">Latest</span>
                            )}
                          </div>
                          {ver.rationale && (
                            <p className="text-[11px] text-slate-600 dark:text-slate-400">{ver.rationale}</p>
                          )}
                          <div className="overflow-x-auto">
                            <table className="w-full text-left text-[11px]">
                              <thead>
                                <tr className="text-[10px] text-slate-500 uppercase border-b border-slate-200 dark:border-white/10">
                                  <th className="py-1">Stock</th>
                                  <th className="py-1">Weight</th>
                                  <th className="py-1">Qty</th>
                                  <th className="py-1">Action</th>
                                  <th className="py-1">{vIdx === 0 ? 'Suggested / Live CMP' : 'Suggested Price'}</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-slate-200/60 dark:divide-white/5">
                                {(ver.constituents || []).map((c: any, cIdx: number) => {
                                  const unitPrice = Number(c.suggestedPrice || c.cmpPrice || 0);
                                  const numericCap = capitalVal === '' ? Number(b.minInvestment || 0) : Number(capitalVal);
                                  const qty = unitPrice > 0 && numericCap > 0 ? Math.floor((numericCap * (Number(c.weightPercent || 0) / 100)) / unitPrice) : 0;
                                  const liveMatch = vIdx === 0
                                    ? (b.constituents || []).find((lc: any) => String(lc.symbol).toUpperCase() === String(c.symbol).toUpperCase())
                                    : null;
                                  const liveCmp = Number(liveMatch?.cmpPrice ?? c.cmpPrice ?? 0);
                                  const sp = Number(c.suggestedPrice || 0);
                                  const isSell = String(c.action || 'BUY').toUpperCase() === 'SELL';
                                  const isFav = sp > 0 && liveCmp > 0 ? (isSell ? liveCmp <= sp : liveCmp >= sp) : true;
                                  return (
                                  <tr key={cIdx}>
                                    <td className="py-1 font-bold">{c.symbol}</td>
                                    <td className="py-1 font-mono">{c.weightPercent}%</td>
                                    <td className="py-1 font-mono font-bold text-indigo-600">{qty > 0 ? qty : '-'}</td>
                                    <td className="py-1 font-semibold">{c.action}</td>
                                    <td className="py-1 font-mono text-slate-500">
                                      {c.suggestedPrice != null ? `₹${c.suggestedPrice}` : '-'}
                                      {vIdx === 0 && liveCmp > 0 && (
                                        <>
                                          <span className="mx-1 text-slate-400">/</span>
                                          <span className={`inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded font-bold ${
                                            sp <= 0 || liveCmp === sp
                                              ? 'bg-slate-100 dark:bg-white/10 text-slate-700 dark:text-slate-300'
                                              : isFav
                                              ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400'
                                              : 'bg-rose-500/15 text-rose-700 dark:text-rose-400'
                                          }`}>
                                            {sp > 0 && liveCmp !== sp && (liveCmp > sp ? '▲' : '▼')} ₹{liveCmp.toLocaleString('en-IN', { maximumFractionDigits: 2 })}
                                          </span>
                                        </>
                                      )}
                                    </td>
                                  </tr>
                                );})}
                              </tbody>
                            </table>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* Locked Subscribe CTA */}
              {b.isLocked && (
                <div className="pt-2 flex items-center justify-between gap-3 border-t border-slate-100 dark:border-white/5">
                  <span className="text-xs text-amber-600 font-semibold">
                    {b.accessType === 'STANDALONE_PAID'
                      ? `Subscribe for ₹${Number(b.price || 0).toLocaleString('en-IN')} (${b.validityDays || 30} days)`
                      : 'Subscribe to an eligible plan to unlock latest rebalances.'}
                  </span>
                  {b.accessType === 'STANDALONE_PAID' && (
                    <button
                      type="button"
                      disabled={subscribingId === b.id}
                      onClick={() => handleSubscribe(b.id)}
                      className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold"
                    >
                      {subscribingId === b.id
                        ? 'Activating...'
                        : b.accessEndDate
                        ? 'Renew Basket'
                        : 'Unlock Basket'}
                    </button>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
      )}

      {/* Demat Execution Modal */}
      {dematBasket && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-white/10 rounded-2xl w-full max-w-lg p-6 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-white/10 pb-3">
              <h3 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <Briefcase className="w-4 h-4 text-indigo-500" /> Trade on Demat: {dematBasket.name}
              </h3>
              <button type="button" onClick={() => setDematBasket(null)}><X className="w-4 h-4" /></button>
            </div>
            <div>
              <label className="block text-xs font-semibold mb-2">Select Broker / Execution Mode</label>
              <div className="flex flex-wrap gap-2">
                {BROKERS.map((br) => (
                  <button
                    key={br}
                    type="button"
                    onClick={() => setSelectedBroker(br)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-bold border ${selectedBroker === br ? 'bg-indigo-600 text-white border-indigo-600' : 'border-slate-300 dark:border-white/10 text-slate-600 dark:text-slate-300'}`}
                  >
                    {br}
                  </button>
                ))}
              </div>
            </div>
            <div className="p-3 rounded-xl bg-slate-50 dark:bg-white/5 text-xs text-slate-600 dark:text-slate-300">
              Capital: <strong>₹{Number(capitalInputs[dematBasket.id] || dematBasket.minInvestment || 15000).toLocaleString('en-IN')}</strong>. Quantities will be calculated per stock using latest CMP/Suggested Price and tracked in your portfolio.
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setDematBasket(null)} className="px-4 py-2 rounded-xl border text-xs font-bold">Cancel</button>
              <button
                type="button"
                disabled={busyId === dematBasket.id}
                onClick={() => handleStartPortfolio(dematBasket.id, 'DEMAT', selectedBroker)}
                className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold"
              >
                {busyId === dematBasket.id ? 'Recording...' : 'Confirm & Record Demat Trade'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Rebalance Diff Preview Modal */}
      {rebalancePreview && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-white/10 rounded-2xl w-full max-w-2xl max-h-[88vh] overflow-y-auto p-6 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-white/10 pb-3">
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                  <RefreshCw className="w-4 h-4 text-amber-500" />
                  Rebalance Preview: v{rebalancePreview.data.fromVersion} <ArrowRight className="w-3.5 h-3.5" /> v{rebalancePreview.data.toVersion}
                </h3>
                <p className="text-xs text-slate-500">Re-allocating current portfolio value (₹{Number(rebalancePreview.data.currentPortfolioValue || 0).toLocaleString('en-IN')})</p>
              </div>
              <button type="button" onClick={() => setRebalancePreview(null)}><X className="w-4 h-4" /></button>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="text-[10px] text-slate-500 uppercase border-b border-slate-200 dark:border-white/10">
                    <th className="py-1.5">Stock</th>
                    <th className="py-1.5">Action</th>
                    <th className="py-1.5">Old Qty</th>
                    <th className="py-1.5">New Qty</th>
                    <th className="py-1.5">Diff</th>
                    <th className="py-1.5">Price</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                  {(rebalancePreview.data.orders || []).map((o: any, idx: number) => (
                    <tr key={idx}>
                      <td className="py-1.5 font-bold">{o.symbol}</td>
                      <td className="py-1.5">
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                          o.action === 'BUY' ? 'bg-emerald-500/15 text-emerald-600' :
                          o.action === 'SELL' ? 'bg-rose-500/15 text-rose-600' :
                          'bg-slate-200/70 text-slate-600'
                        }`}>
                          {o.action}
                        </span>
                      </td>
                      <td className="py-1.5 font-mono">{o.oldQty}</td>
                      <td className="py-1.5 font-mono font-bold">{o.newQty}</td>
                      <td className={`py-1.5 font-mono font-bold ${o.diffQty > 0 ? 'text-emerald-600' : o.diffQty < 0 ? 'text-rose-600' : 'text-slate-400'}`}>
                        {o.diffQty > 0 ? `+${o.diffQty}` : o.diffQty}
                      </td>
                      <td className="py-1.5">₹{o.price}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setRebalancePreview(null)} className="px-4 py-2 rounded-xl border text-xs font-bold">Cancel</button>
              <button
                type="button"
                disabled={busyId === rebalancePreview.basket.id}
                onClick={handleApplyRebalance}
                className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold"
              >
                {busyId === rebalancePreview.basket.id ? 'Applying...' : `Apply Rebalance (v${rebalancePreview.data.toVersion})`}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
