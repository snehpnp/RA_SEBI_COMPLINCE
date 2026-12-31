'use client';

import React, { useState, useEffect, useRef } from 'react';
import {
  Plus, Layers, Loader2, X, Trash2, CheckCircle2, Edit2, TrendingUp,
  TrendingDown, ShieldAlert, BarChart3, Lock
} from 'lucide-react';
import api from '../../services/api';
import { toast } from 'react-hot-toast';

const STRATEGY_TYPES = [
  'BULL SPREAD',
  'BEAR SPREAD',
  'IRON CONDOR',
  'BUTTERFLY SPREAD',
  'PUT PROTECTOR (FUTURE)',
  'CALL PROTECTOR (FUTURE)',
  'SHORT BULL SPREAD',
  'LONG/SHORT STRADDLE',
  'STRANGLE',
  'CALENDAR SPREAD',
  'CUSTOM'
];

const INDEX_UNDERLYINGS = [
  { symbol: 'NIFTY', name: 'NIFTY 50 Index', lotSize: 75 },
  { symbol: 'BANKNIFTY', name: 'NIFTY BANK Index', lotSize: 30 },
  { symbol: 'FINNIFTY', name: 'NIFTY FIN SERVICE Index', lotSize: 65 },
  { symbol: 'SENSEX', name: 'BSE SENSEX Index', lotSize: 20 },
  { symbol: 'MIDCPNIFTY', name: 'NIFTY MIDCAP SELECT', lotSize: 120 }
];

const INDEX_SPOT_MAP: Record<string, string> = {
  NIFTY: '^NSEI',
  BANKNIFTY: '^NSEBANK',
  FINNIFTY: 'NIFTY_FIN_SERVICE.NS',
  SENSEX: '^BSESN'
};

const emptyLeg = (lotSize = 75) => ({
  segment: 'OPTION' as 'FUTURE' | 'OPTION',
  callType: 'BUY' as 'BUY' | 'SELL',
  expiry: '',
  optionType: 'CE' as 'CE' | 'PE' | null,
  strikePrice: '' as number | '',
  lots: 1 as number | '',
  lotSize: lotSize as number | '',
  entryPrice: '' as number | '',
  cmpPrice: null as number | null
});

export default function AdminStrategiesTab({ plans: initialPlans = [], userRole }: { plans?: any[]; userRole?: string }) {
  const resolvedRole = String(
    userRole ||
      (typeof window !== 'undefined' ? JSON.parse(localStorage.getItem('user') || '{}')?.role : '') ||
      ''
  ).toUpperCase();
  const canManageStrategies = resolvedRole === 'RESEARCHER';
  const [plans, setPlans] = useState<any[]>(initialPlans);
  const [strategies, setStrategies] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [filterStatus, setFilterStatus] = useState<'ALL' | 'OPEN' | 'CLOSED'>('ALL');
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [stockOptions, setStockOptions] = useState<any[]>([]);
  const [showStockDropdown, setShowStockDropdown] = useState(false);
  const [showPlanDropdown, setShowPlanDropdown] = useState(false);
  const planDropdownRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (planDropdownRef.current && !planDropdownRef.current.contains(e.target as Node)) {
        setShowPlanDropdown(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);
  const [underlyingSpot, setUnderlyingSpot] = useState<number | null>(null);
  const [fnoMeta, setFnoMeta] = useState<{
    expiries: string[];
    monthlyExpiries: string[];
    strikePrices: number[];
    optionLtpMap: Record<string, number>;
    source?: string;
  }>({ expiries: [], monthlyExpiries: [], strikePrices: [], optionLtpMap: {} });

  // Close strategy modal
  const [closingStrategy, setClosingStrategy] = useState<any | null>(null);
  const [closeMode, setCloseMode] = useState<'FULLY_CLOSED' | 'PARTIALLY_CLOSED' | 'AVOID_SIGNAL'>('FULLY_CLOSED');
  const [closeOutcome, setCloseOutcome] = useState<'MAX_PROFIT' | 'MAX_LOSS'>('MAX_PROFIT');
  const [closeAmount, setCloseAmount] = useState<number | ''>('');
  const [markClosed, setMarkClosed] = useState(false);
  const [closeRemark, setCloseRemark] = useState('');
  const [closingBusy, setClosingBusy] = useState(false);

  const [form, setForm] = useState<any>({
    name: '',
    underlying: 'NIFTY',
    strategyType: 'BULL SPREAD',
    tradeDuration: 'INTRADAY',
    riskLevel: 'MEDIUM',
    maxProfit: '5000',
    maxLoss: '25000',
    requiredMargin: 50000 as number | '',
    accessType: 'INCLUDED_IN_PLAN',
    includeAllPlans: true,
    includedPlanIds: [] as string[],
    price: 0 as number | '',
    validityDays: 30 as number | '',
    rationale: '',
    reportUrl: '',
    status: 'OPEN',
    legs: [emptyLeg(75), emptyLeg(75)]
  });

  const fetchStrategies = async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const res = await api.getAdminStrategies();
      if (res.success && Array.isArray(res.data)) setStrategies(res.data);
    } catch {} finally {
      if (!silent) setLoading(false);
    }
  };

  useEffect(() => {
    if (initialPlans && initialPlans.length > 0) {
      setPlans(initialPlans);
    } else {
      api.getAdminPlans().then((res: any) => {
        if (res.success && Array.isArray(res.data)) setPlans(res.data);
      }).catch(() => {});
    }
  }, [initialPlans]);

  useEffect(() => {
    fetchStrategies();
  }, []);

  const searchUnderlyings = async (q: string) => {
    try {
      const res = await api.getAdminFnoStocks(q || '');
      if (res?.success && Array.isArray(res.data)) {
        setStockOptions(res.data.map((st: any) => {
          const idxMatch = INDEX_UNDERLYINGS.find((x) => x.symbol === st.symbol);
          return { ...st, lotSize: idxMatch?.lotSize || st.lotSize || 1 };
        }));
        return;
      }
    } catch {}
    const query = q.trim().toUpperCase();
    setStockOptions(
      INDEX_UNDERLYINGS.filter((idx) => !query || idx.symbol.includes(query)).map((idx) => ({
        symbol: idx.symbol,
        name: idx.name,
        segment: 'INDEX',
        lotSize: idx.lotSize
      }))
    );
  };

  const fetchUnderlyingLiveCmp = async (rawUnderlying: string) => {
    const u = String(rawUnderlying || '').trim().toUpperCase();
    if (!u) return;
    const querySym = INDEX_SPOT_MAP[u] || u;
    try {
      const [quoteRes, metaRes] = await Promise.all([
        api.getAdminBasketLiveQuotes([querySym]).catch(() => null),
        api.getAdminFnoMeta(u).catch(() => null)
      ]);
      const price = quoteRes?.success && quoteRes?.data ? Number(quoteRes.data[querySym] || 0) : 0;
      const meta = metaRes?.success && metaRes?.data ? metaRes.data : null;
      if (meta) {
        setFnoMeta(meta);
      }
      if (price > 0) {
        setUnderlyingSpot(price);
      }
      setForm((prev: any) => ({
        ...prev,
        legs: (prev.legs || []).map((l: any) => {
          if (l.segment === 'FUTURE') {
            return { ...l, cmpPrice: l.expiry && price > 0 ? price : null };
          }
          const optKey = l.expiry && l.strikePrice && l.optionType ? `${l.expiry}_${l.strikePrice}_${l.optionType}` : '';
          const optLtp = optKey && meta?.optionLtpMap ? meta.optionLtpMap[optKey] : null;
          return { ...l, cmpPrice: optLtp || null };
        })
      }));
    } catch {}
  };

  const openCreate = () => {
    setEditingId(null);
    setUnderlyingSpot(null);
    setForm({
      name: '',
      underlying: 'NIFTY',
      strategyType: 'BULL SPREAD',
      tradeDuration: 'INTRADAY',
      riskLevel: 'MEDIUM',
      maxProfit: '5000',
      maxLoss: '25000',
      requiredMargin: 50000,
      accessType: 'INCLUDED_IN_PLAN',
      includeAllPlans: false,
      includedPlanIds: [],
      price: 0,
      validityDays: 30,
      rationale: '',
      status: 'OPEN',
      legs: [emptyLeg(75), emptyLeg(75)]
    });
    setIsModalOpen(true);
    fetchUnderlyingLiveCmp('NIFTY');
  };

  const openEdit = (s: any) => {
    setEditingId(s._id || s.id);
    setForm({
      name: s.name || '',
      underlying: s.underlying || 'NIFTY',
      strategyType: s.strategyType || 'BULL SPREAD',
      tradeDuration: s.tradeDuration || 'INTRADAY',
      riskLevel: s.riskLevel || 'MEDIUM',
      maxProfit: s.maxProfit ?? '0',
      maxLoss: s.maxLoss ?? '0',
      requiredMargin: s.requiredMargin ?? 50000,
      accessType: s.accessType || 'INCLUDED_IN_PLAN',
      includeAllPlans: Boolean(s.includeAllPlans),
      includedPlanIds: (s.includedPlanIds || []).map((p: any) => String(p._id || p.id || p)),
      price: s.price ?? 0,
      validityDays: s.validityDays ?? 30,
      rationale: s.rationale || '',
      reportUrl: s.reportUrl || '',
      status: s.status || 'OPEN',
      legs: (s.legs || []).map((l: any) => ({
        segment: l.segment || 'OPTION',
        callType: l.callType || 'BUY',
        expiry: l.expiry || '',
        optionType: l.segment === 'FUTURE' ? null : (l.optionType || 'CE'),
        strikePrice: l.segment === 'FUTURE' ? '' : (l.strikePrice ?? ''),
        lots: l.lots ?? 1,
        lotSize: l.lotSize ?? 1,
        entryPrice: l.entryPrice ?? '',
        cmpPrice: l.cmpPrice ?? ''
      }))
    });
    setIsModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.underlying.trim()) {
      toast.error('Underlying stock/index is required.');
      return;
    }
    if (!form.includeAllPlans && (!form.includedPlanIds || form.includedPlanIds.length === 0)) {
      toast.error('Please select at least one Plan.');
      return;
    }
    if (!form.legs || form.legs.length === 0) {
      toast.error('Add at least one Future or Option leg.');
      return;
    }
    setSaving(true);
    try {
      const payload = {
        ...form,
        name: form.name?.trim() || `${form.underlying.trim().toUpperCase()} ${form.strategyType}`,
        requiredMargin: Number(form.requiredMargin || 0),
        price: Number(form.price || 0),
        validityDays: Number(form.validityDays || 30),
        legs: form.legs.map((l: any) => ({
          segment: l.segment,
          callType: l.callType,
          expiry: l.expiry,
          optionType: l.segment === 'FUTURE' ? null : l.optionType,
          strikePrice: l.segment === 'FUTURE' ? null : Number(l.strikePrice || 0),
          lots: Number(l.lots || 1),
          lotSize: Number(l.lotSize || 1),
          entryPrice: Number(l.entryPrice || 0),
          cmpPrice: l.cmpPrice !== '' && l.cmpPrice !== null ? Number(l.cmpPrice) : null
        }))
      };
      const res = editingId
        ? await api.updateStrategy(editingId, payload)
        : await api.createStrategy(payload);
      if (res.success) {
        toast.success(editingId ? 'Strategy updated!' : 'Strategy published!');
        setIsModalOpen(false);
        fetchStrategies();
      } else {
        toast.error(res.message || 'Failed to save strategy');
      }
    } catch (err: any) {
      toast.error(err.message || 'Failed to save strategy');
    } finally {
      setSaving(false);
    }
  };

  const openCloseModal = (s: any) => {
    setClosingStrategy(s);
    setCloseMode('FULLY_CLOSED');
    setCloseOutcome('MAX_PROFIT');
    const mp = Number(s.maxProfit);
    setCloseAmount(Number.isFinite(mp) ? mp : '');
    setMarkClosed(false);
    setCloseRemark('');
  };

  const handleCloseSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!closingStrategy) return;
    setClosingBusy(true);
    try {
      const res = await api.closeStrategy(closingStrategy._id || closingStrategy.id, {
        closeMode,
        closeOutcome: closeMode === 'AVOID_SIGNAL' ? undefined : closeOutcome,
        markClosed: closeMode === 'PARTIALLY_CLOSED' ? markClosed : true,
        closeRemark,
        customAmount: closeMode === 'PARTIALLY_CLOSED' && closeAmount !== '' ? Number(closeAmount) : undefined
      });
      if (res.success) {
        toast.success('Strategy status updated!');
        setClosingStrategy(null);
        fetchStrategies();
      } else {
        toast.error(res.message || 'Failed to close strategy');
      }
    } catch (err: any) {
      toast.error(err.message || 'Failed to close strategy');
    } finally {
      setClosingBusy(false);
    }
  };

  const filtered = strategies.filter((s) => {
    if (filterStatus === 'OPEN') return s.status === 'OPEN' || s.status === 'PARTIALLY_CLOSED' || s.status === 'DRAFT';
    if (filterStatus === 'CLOSED') return ['CLOSED', 'TARGET_HIT', 'SL_HIT', 'AVOIDED'].includes(s.status);
    return true;
  });

  const strategyPlans = plans.filter((p: any) =>
    String(p.category?.segments || '')
      .toUpperCase()
      .split(',')
      .map((s) => s.trim())
      .includes('STRATEGY')
  );

  const closedList = strategies.filter((s) => ['CLOSED', 'TARGET_HIT', 'SL_HIT', 'AVOIDED'].includes(s.status));
  const wins = closedList.filter((s) => Number(s.totalPnl || 0) > 0).length;
  const winRate = closedList.length > 0 ? Math.round((wins / closedList.length) * 100) : 0;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <Layers className="w-5 h-5 text-indigo-500" /> F&amp;O Multi-Leg Strategies
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Create Future &amp; Option multi-leg strategies (Spreads, Iron Condor, Straddles, Protectors) with margin, payoff &amp; P&amp;L tracking.
          </p>
        </div>
        {canManageStrategies ? (
          <button
            type="button"
            onClick={openCreate}
            className="px-4 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold rounded-xl flex items-center gap-1.5 shadow-sm"
          >
            <Plus className="w-4 h-4" /> Add Multi-Leg Strategy
          </button>
        ) : (
          <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold bg-slate-100 dark:bg-white/10 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-white/10">
            <Lock className="w-3.5 h-3.5" /> View Only · Researcher Manages Strategies
          </span>
        )}
      </div>

      {/* KPI Summary */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="p-3.5 rounded-2xl bg-white dark:bg-slate-900/60 border border-slate-200 dark:border-white/10">
          <div className="text-[10px] font-bold uppercase text-slate-500">Total Strategies</div>
          <div className="text-xl font-extrabold text-slate-900 dark:text-white mt-0.5">{strategies.length}</div>
        </div>
        <div className="p-3.5 rounded-2xl bg-white dark:bg-slate-900/60 border border-slate-200 dark:border-white/10">
          <div className="text-[10px] font-bold uppercase text-slate-500">Open Live</div>
          <div className="text-xl font-extrabold text-emerald-600 mt-0.5">{strategies.filter((s) => s.status === 'OPEN').length}</div>
        </div>
        <div className="p-3.5 rounded-2xl bg-white dark:bg-slate-900/60 border border-slate-200 dark:border-white/10">
          <div className="text-[10px] font-bold uppercase text-slate-500">Closed</div>
          <div className="text-xl font-extrabold text-indigo-600 mt-0.5">{closedList.length}</div>
        </div>
        <div className="p-3.5 rounded-2xl bg-white dark:bg-slate-900/60 border border-slate-200 dark:border-white/10">
          <div className="text-[10px] font-bold uppercase text-slate-500">Win Rate</div>
          <div className="text-xl font-extrabold text-violet-600 mt-0.5">{winRate}%</div>
        </div>
      </div>

      {/* Filter Pills */}
      <div className="flex items-center gap-2">
        {(['ALL', 'OPEN', 'CLOSED'] as const).map((tab) => (
          <button
            key={tab}
            type="button"
            onClick={() => setFilterStatus(tab)}
            className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition-colors ${
              filterStatus === tab
                ? 'bg-indigo-600 text-white'
                : 'bg-slate-100 dark:bg-white/5 text-slate-600 dark:text-slate-300 hover:bg-slate-200'
            }`}
          >
            {tab === 'ALL' ? 'All Strategies' : tab === 'OPEN' ? 'Open Signals' : 'Closed Track Record'}
          </button>
        ))}
      </div>

      {loading ? (
        <div className="flex justify-center py-12"><Loader2 className="w-6 h-6 animate-spin text-indigo-500" /></div>
      ) : filtered.length === 0 ? (
        <div className="p-10 text-center bg-white dark:bg-slate-900/50 rounded-2xl border border-dashed border-slate-300 dark:border-white/10">
          <p className="text-sm font-semibold text-slate-700 dark:text-slate-200">No Strategies Found</p>
          <p className="text-xs text-slate-500 mt-1">Click &ldquo;Add Multi-Leg Strategy&rdquo; to publish an Option/Future strategy.</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-5">
          {filtered.map((s) => {
            const pnl = Number(s.totalPnl || 0);
            const isClosed = ['CLOSED', 'TARGET_HIT', 'SL_HIT'].includes(s.status);
            return (
              <div key={s._id || s.id} className="bg-white dark:bg-slate-900/60 border border-slate-200 dark:border-white/10 rounded-2xl p-5 space-y-4 shadow-sm">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-base font-bold text-slate-900 dark:text-white">{s.name}</h3>
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-indigo-500/15 text-indigo-600">{s.underlying}</span>
                      {s.spotPrice && (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-slate-100 dark:bg-white/10 text-slate-700 dark:text-slate-300">
                          Spot: ₹{Number(s.spotPrice).toLocaleString('en-IN')}
                        </span>
                      )}
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-violet-500/15 text-violet-600">{s.strategyType}</span>
                      <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                        s.status === 'OPEN' ? 'bg-emerald-500/15 text-emerald-600' :
                        s.status === 'TARGET_HIT' ? 'bg-emerald-600 text-white' :
                        s.status === 'SL_HIT' ? 'bg-rose-600 text-white' :
                        'bg-slate-200 dark:bg-white/10 text-slate-600 dark:text-slate-300'
                      }`}>
                        {s.status}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      {s.tradeDuration} · {s.riskLevel} Risk · Max Profit: ₹{s.maxProfit} · Max Loss: ₹{s.maxLoss} · Margin: ₹{Number(s.requiredMargin || 0).toLocaleString('en-IN')}
                      {s.createdByName && (
                        <span className="ml-2 font-semibold text-indigo-600 dark:text-indigo-400">
                          · Researcher: {s.createdByName}
                        </span>
                      )}
                    </p>
                  </div>

                  <div className="flex items-center gap-2">
                    <span className={`px-3 py-1 rounded-full text-xs font-extrabold ${
                      pnl >= 0 ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400' : 'bg-rose-500/15 text-rose-700 dark:text-rose-400'
                    }`}>
                      {pnl >= 0 ? `▲ +₹${pnl.toLocaleString('en-IN')}` : `▼ -₹${Math.abs(pnl).toLocaleString('en-IN')}`} ({s.totalPnlPercent || 0}%)
                    </span>
                  </div>
                </div>

                {/* Legs Table */}
                <div className="overflow-x-auto border border-slate-200 dark:border-white/10 rounded-xl">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 dark:bg-white/5 text-[10px] uppercase font-bold text-slate-500">
                      <tr>
                        <th className="px-3 py-2">Segment</th>
                        <th className="px-3 py-2">Call</th>
                        <th className="px-3 py-2">Expiry</th>
                        <th className="px-3 py-2">Strike / Type</th>
                        <th className="px-3 py-2 text-right">Lots (Qty)</th>
                        <th className="px-3 py-2 text-right">Entry</th>
                        <th className="px-3 py-2 text-right">{isClosed ? 'Exit' : 'CMP'}</th>
                        <th className="px-3 py-2 text-right">Leg P&amp;L</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                      {(s.legs || []).map((l: any, idx: number) => {
                        const dir = l.callType === 'SELL' ? -1 : 1;
                        const ref = l.exitPrice ?? l.cmpPrice ?? l.entryPrice;
                        const qty = Number(l.lots || 1) * Number(l.lotSize || 1);
                        const legPnl = Math.round((Number(ref) - Number(l.entryPrice)) * qty * dir * 100) / 100;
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
                              {l.segment === 'OPTION' ? `${l.strikePrice} ${l.optionType}` : 'FUT'}
                            </td>
                            <td className="px-3 py-2 text-right font-mono">{l.lots} ({qty})</td>
                            <td className="px-3 py-2 text-right font-mono">₹{l.entryPrice}</td>
                            <td className="px-3 py-2 text-right font-mono font-bold text-indigo-600">
                              {l.exitPrice != null ? `₹${l.exitPrice}` : l.cmpPrice != null ? `₹${l.cmpPrice}` : '-'}
                            </td>
                            <td className={`px-3 py-2 text-right font-mono font-bold ${legPnl >= 0 ? 'text-emerald-600' : 'text-rose-600'}`}>
                              {legPnl >= 0 ? '+' : ''}₹{legPnl.toLocaleString('en-IN')}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {s.rationale && (
                  <p className="text-xs text-slate-600 dark:text-slate-300 bg-slate-50 dark:bg-white/5 p-2.5 rounded-xl">
                    <span className="font-bold">Rationale:</span> {s.rationale}
                  </p>
                )}

                {canManageStrategies && (
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <button type="button" onClick={() => openEdit(s)} className="px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-white/10 hover:bg-slate-200 text-xs font-bold flex items-center gap-1">
                      <Edit2 className="w-3.5 h-3.5" /> Edit / Update CMP
                    </button>
                    {!isClosed && (
                      <button type="button" onClick={() => openCloseModal(s)} className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1">
                        <CheckCircle2 className="w-3.5 h-3.5" /> Close Strategy
                      </button>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Create / Edit Multi-Leg Strategy Modal */}
      {isModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-white/10 rounded-2xl w-full max-w-5xl max-h-[92vh] overflow-y-auto p-6 space-y-5 shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-white/10 pb-3">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                {editingId ? 'Edit Multi-Leg Strategy' : 'Add Multi-Leg Signal Strategy'}
              </h3>
              <button type="button" onClick={() => setIsModalOpen(false)} className="p-1 rounded-lg hover:bg-slate-100 dark:hover:bg-white/10">
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSave} className="space-y-4">
              {/* Multi-Select Plan Dropdown (First Field) */}
              <div ref={planDropdownRef} className="relative">
                <label className="block text-xs font-semibold mb-1">Plan * (Select one or more plans)</label>
                <div
                  onClick={() => setShowPlanDropdown((v) => !v)}
                  className="min-h-[40px] w-full px-3 py-1.5 rounded-xl border border-slate-300 dark:border-white/10 bg-white dark:bg-slate-900 flex flex-wrap items-center gap-1.5 cursor-pointer"
                >
                  {form.includeAllPlans ? (
                    <span className="px-2 py-0.5 rounded-md text-xs font-semibold bg-indigo-500/15 text-indigo-600 flex items-center gap-1">
                      All Plans
                      <button
                        type="button"
                        onClick={(ev) => {
                          ev.stopPropagation();
                          setForm({ ...form, includeAllPlans: false });
                        }}
                        className="hover:text-rose-600"
                      >
                        ×
                      </button>
                    </span>
                  ) : (form.includedPlanIds || []).length === 0 ? (
                    <span className="text-sm text-slate-400">Select one or more plans...</span>
                  ) : (
                    (form.includedPlanIds || []).map((pid: string) => {
                      const pObj = plans.find((x: any) => String(x._id || x.id) === pid);
                      return (
                        <span key={pid} className="px-2 py-0.5 rounded-md text-xs font-semibold bg-slate-100 dark:bg-white/10 text-slate-800 dark:text-slate-200 flex items-center gap-1">
                          {pObj?.name || 'Plan'}
                          <button
                            type="button"
                            onClick={(ev) => {
                              ev.stopPropagation();
                              setForm({
                                ...form,
                                includedPlanIds: form.includedPlanIds.filter((x: string) => x !== pid)
                              });
                            }}
                            className="hover:text-rose-600 font-bold"
                          >
                            ×
                          </button>
                        </span>
                      );
                    })
                  )}
                </div>
                {showPlanDropdown && (
                  <div className="absolute left-0 right-0 top-full mt-1 z-50 max-h-48 overflow-y-auto rounded-xl border border-slate-200 dark:border-white/10 bg-white dark:bg-slate-800 shadow-xl">
                    <button
                      type="button"
                      onClick={() => {
                        setForm({ ...form, includeAllPlans: !form.includeAllPlans, includedPlanIds: [] });
                        setShowPlanDropdown(false);
                      }}
                      className="w-full text-left px-3 py-2 text-xs font-bold text-indigo-600 hover:bg-indigo-50 dark:hover:bg-white/10 border-b border-slate-100 dark:border-white/5"
                    >
                      {form.includeAllPlans ? '✓ All Active Plans (Selected)' : 'All Active Plans'}
                    </button>
                    {strategyPlans.length === 0 ? (
                      <div className="px-3 py-2.5 text-xs text-amber-600">
                        No plans with STRATEGY segment found. Enable STRATEGY in Plan Management → Categories.
                      </div>
                    ) : strategyPlans.map((p: any) => {
                      const pid = String(p._id || p.id);
                      const isSel = !form.includeAllPlans && (form.includedPlanIds || []).includes(pid);
                      return (
                        <button
                          key={pid}
                          type="button"
                          onClick={() => {
                            const curr = form.includedPlanIds || [];
                            const next = isSel ? curr.filter((x: string) => x !== pid) : [...curr, pid];
                            setForm({ ...form, includeAllPlans: false, includedPlanIds: next });
                          }}
                          className={`w-full text-left px-3 py-2 text-xs flex items-center justify-between hover:bg-indigo-50 dark:hover:bg-white/10 border-b last:border-b-0 border-slate-100 dark:border-white/5 ${
                            isSel ? 'bg-indigo-50/60 dark:bg-indigo-500/10 font-bold text-indigo-600' : 'text-slate-700 dark:text-slate-200'
                          }`}
                        >
                          <span>{p.name}</span>
                          {isSel && <span>✓</span>}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div className="relative">
                  <label className="block text-xs font-semibold mb-1 flex items-center justify-between">
                    <span>Select Stock / Underlying *</span>
                    {underlyingSpot && (
                      <span className="text-[11px] font-mono font-bold text-emerald-600">
                        Spot CMP: ₹{underlyingSpot.toLocaleString('en-IN')}
                      </span>
                    )}
                  </label>
                  <input
                    required
                    value={form.underlying}
                    onFocus={() => {
                      setShowStockDropdown(true);
                      searchUnderlyings(form.underlying || '');
                    }}
                    onBlur={() => {
                      setTimeout(() => setShowStockDropdown(false), 150);
                      if (form.underlying) fetchUnderlyingLiveCmp(form.underlying);
                    }}
                    onChange={(e) => {
                      const u = e.target.value.toUpperCase();
                      const idxMatch = INDEX_UNDERLYINGS.find((x) => x.symbol === u);
                      setForm((prev: any) => ({
                        ...prev,
                        underlying: u,
                        legs: idxMatch ? prev.legs.map((l: any) => ({ ...l, lotSize: idxMatch.lotSize })) : prev.legs
                      }));
                      setShowStockDropdown(true);
                      searchUnderlyings(u);
                    }}
                    placeholder="Search stock or index (NIFTY, RELIANCE...)"
                    className="w-full px-3 py-2 text-sm rounded-xl border border-slate-300 dark:border-white/10 bg-transparent"
                  />
                  {showStockDropdown && stockOptions.length > 0 && (
                    <div className="absolute left-0 right-0 top-full mt-1 z-50 max-h-52 overflow-y-auto rounded-xl border border-slate-200 dark:border-white/10 bg-white dark:bg-slate-800 shadow-xl">
                      {stockOptions.map((st: any) => (
                        <button
                          key={st.symbol}
                          type="button"
                          onMouseDown={(ev) => {
                            ev.preventDefault();
                            setForm((prev: any) => ({
                              ...prev,
                              underlying: st.symbol,
                              legs: prev.legs.map((l: any) => ({ ...l, lotSize: st.lotSize || 1 }))
                            }));
                            setShowStockDropdown(false);
                            fetchUnderlyingLiveCmp(st.symbol);
                          }}
                          className="w-full text-left px-3 py-2 hover:bg-indigo-50 dark:hover:bg-white/10 flex items-center justify-between border-b last:border-b-0 border-slate-100 dark:border-white/5"
                        >
                          <div>
                            <div className="text-xs font-bold text-slate-900 dark:text-white">{st.symbol}</div>
                            <div className="text-[10px] text-slate-500 truncate max-w-[180px]">{st.name}</div>
                          </div>
                          <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-slate-100 dark:bg-white/10 text-slate-600 dark:text-slate-300">
                            {st.segment}
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">Strategy Type *</label>
                  <select
                    value={form.strategyType}
                    onChange={(e) => setForm({ ...form, strategyType: e.target.value })}
                    className="w-full px-3 py-2 text-sm rounded-xl border border-slate-300 dark:border-white/10 bg-white dark:bg-slate-900"
                  >
                    {STRATEGY_TYPES.map((st) => <option key={st} value={st}>{st}</option>)}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">Strategy Title (Optional)</label>
                  <input
                    type="text"
                    value={form.name}
                    onChange={(e) => setForm({ ...form, name: e.target.value })}
                    placeholder={`${form.underlying || 'NIFTY'} ${form.strategyType}`}
                    className="w-full px-3 py-2 text-sm rounded-xl border border-slate-300 dark:border-white/10 bg-transparent"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
                <div>
                  <label className="block text-xs font-semibold mb-1">Trade Duration *</label>
                  <select
                    value={form.tradeDuration}
                    onChange={(e) => setForm({ ...form, tradeDuration: e.target.value })}
                    className="w-full px-3 py-2 text-sm rounded-xl border border-slate-300 dark:border-white/10 bg-white dark:bg-slate-900"
                  >
                    <option value="INTRADAY">Intraday</option>
                    <option value="SWING">Swing</option>
                    <option value="POSITIONAL">Positional</option>
                    <option value="WEEKLY">Weekly</option>
                    <option value="MONTHLY">Monthly</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">Risk Level</label>
                  <select
                    value={form.riskLevel}
                    onChange={(e) => setForm({ ...form, riskLevel: e.target.value })}
                    className="w-full px-3 py-2 text-sm rounded-xl border border-slate-300 dark:border-white/10 bg-white dark:bg-slate-900"
                  >
                    <option value="LOW">LOW</option>
                    <option value="MEDIUM">MEDIUM</option>
                    <option value="HIGH">HIGH</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">Max Profit (₹) *</label>
                  <input
                    type="text"
                    value={form.maxProfit}
                    onChange={(e) => setForm({ ...form, maxProfit: e.target.value })}
                    placeholder="5000 or UNLIMITED"
                    className="w-full px-3 py-2 text-sm rounded-xl border border-slate-300 dark:border-white/10 bg-transparent"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">Max Loss (₹) *</label>
                  <input
                    type="text"
                    value={form.maxLoss}
                    onChange={(e) => setForm({ ...form, maxLoss: e.target.value })}
                    placeholder="25000 or UNLIMITED"
                    className="w-full px-3 py-2 text-sm rounded-xl border border-slate-300 dark:border-white/10 bg-transparent"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">Required Margin (₹) *</label>
                  <input
                    type="number"
                    value={form.requiredMargin ?? ''}
                    onChange={(e) => setForm({ ...form, requiredMargin: e.target.value === '' ? '' : Number(e.target.value) })}
                    className="w-full px-3 py-2 text-sm rounded-xl border border-slate-300 dark:border-white/10 bg-transparent"
                  />
                </div>
              </div>

              {/* Multi-Leg Builder */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-bold">Strategy Legs (Future / Option)</label>
                  <button
                    type="button"
                    onClick={() => {
                      const idxMatch = INDEX_UNDERLYINGS.find((x) => x.symbol === form.underlying);
                      const baseLeg = emptyLeg(idxMatch?.lotSize || 1);
                      setForm({ ...form, legs: [...form.legs, baseLeg] });
                    }}
                    className="text-xs font-bold text-indigo-600 hover:underline flex items-center gap-1"
                  >
                    <Plus className="w-3.5 h-3.5" /> Add More
                  </button>
                </div>

                <div className="grid grid-cols-[1fr_0.9fr_1.4fr_1fr_1.1fr_0.8fr_1.1fr_1.1fr_0.4fr] gap-2 text-[10px] font-bold uppercase text-slate-500 px-0.5">
                  <div>Segment</div>
                  <div>Call Type</div>
                  <div>Expiry</div>
                  <div>Opt Type</div>
                  <div>Strike</div>
                  <div>Lots</div>
                  <div>Entry Price</div>
                  <div>Live CMP</div>
                  <div></div>
                </div>

                {form.legs.map((l: any, idx: number) => {
                  const isFuture = l.segment === 'FUTURE';
                  return (
                    <div key={idx} className="grid grid-cols-[1fr_0.9fr_1.4fr_1fr_1.1fr_0.8fr_1.1fr_1.1fr_0.4fr] gap-2 items-center">
                      <select
                        value={l.segment}
                        onChange={(e) => {
                          const arr = [...form.legs];
                          arr[idx].segment = e.target.value;
                          if (e.target.value === 'FUTURE') {
                            arr[idx].optionType = null;
                            arr[idx].strikePrice = '';
                            arr[idx].cmpPrice = arr[idx].expiry && underlyingSpot ? underlyingSpot : null;
                          } else {
                            arr[idx].optionType = arr[idx].optionType || 'CE';
                            arr[idx].cmpPrice = null;
                          }
                          setForm({ ...form, legs: arr });
                        }}
                        className="w-full px-2 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-white/10 bg-white dark:bg-slate-900"
                      >
                        <option value="OPTION">Option</option>
                        <option value="FUTURE">Future</option>
                      </select>

                      <select
                        value={l.callType}
                        onChange={(e) => {
                          const arr = [...form.legs];
                          arr[idx].callType = e.target.value;
                          setForm({ ...form, legs: arr });
                        }}
                        className="w-full px-2 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-white/10 bg-white dark:bg-slate-900"
                      >
                        <option value="BUY">BUY</option>
                        <option value="SELL">SELL</option>
                      </select>

                      <select
                        required
                        value={l.expiry}
                        onChange={(e) => {
                          const exp = e.target.value;
                          const arr = [...form.legs];
                          arr[idx].expiry = exp;
                          if (arr[idx].segment === 'FUTURE') {
                            arr[idx].cmpPrice = exp && underlyingSpot ? underlyingSpot : null;
                          } else {
                            const optKey = exp && arr[idx].strikePrice && arr[idx].optionType ? `${exp}_${arr[idx].strikePrice}_${arr[idx].optionType}` : '';
                            arr[idx].cmpPrice = optKey && fnoMeta.optionLtpMap[optKey] ? fnoMeta.optionLtpMap[optKey] : null;
                          }
                          setForm({ ...form, legs: arr });
                        }}
                        className="w-full px-2 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-white/10 bg-white dark:bg-slate-900"
                      >
                        <option value="">Select Expiry</option>
                        {(isFuture && fnoMeta.monthlyExpiries.length > 0 ? fnoMeta.monthlyExpiries : fnoMeta.expiries).map((exp) => (
                          <option key={exp} value={exp}>{exp}</option>
                        ))}
                        {l.expiry && !fnoMeta.expiries.includes(l.expiry) && (
                          <option value={l.expiry}>{l.expiry}</option>
                        )}
                      </select>

                      <select
                        disabled={isFuture}
                        value={isFuture ? '' : (l.optionType || 'CE')}
                        onChange={(e) => {
                          const ot = e.target.value;
                          const arr = [...form.legs];
                          arr[idx].optionType = ot;
                          const optKey = arr[idx].expiry && arr[idx].strikePrice && ot ? `${arr[idx].expiry}_${arr[idx].strikePrice}_${ot}` : '';
                          arr[idx].cmpPrice = optKey && fnoMeta.optionLtpMap[optKey] ? fnoMeta.optionLtpMap[optKey] : null;
                          setForm({ ...form, legs: arr });
                        }}
                        className="w-full px-2 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-white/10 bg-white dark:bg-slate-900 disabled:opacity-40"
                      >
                        {isFuture ? <option value="">-</option> : (
                          <>
                            <option value="CE">CALL (CE)</option>
                            <option value="PE">PUT (PE)</option>
                          </>
                        )}
                      </select>

                      <input
                        list="strategy-strikes"
                        type="number"
                        step="any"
                        disabled={isFuture}
                        required={!isFuture}
                        placeholder={isFuture ? '-' : 'Strike'}
                        value={isFuture ? '' : (l.strikePrice ?? '')}
                        onChange={(e) => {
                          const sp = e.target.value === '' ? '' : Number(e.target.value);
                          const arr = [...form.legs];
                          arr[idx].strikePrice = sp;
                          const optKey = arr[idx].expiry && sp !== '' && arr[idx].optionType ? `${arr[idx].expiry}_${sp}_${arr[idx].optionType}` : '';
                          arr[idx].cmpPrice = optKey && fnoMeta.optionLtpMap[optKey] ? fnoMeta.optionLtpMap[optKey] : null;
                          setForm({ ...form, legs: arr });
                        }}
                        className="w-full px-2 py-1.5 text-xs font-mono rounded-lg border border-slate-300 dark:border-white/10 bg-transparent disabled:opacity-40"
                      />

                      <input
                        type="number"
                        min={1}
                        required
                        placeholder="Lots"
                        value={l.lots ?? ''}
                        onChange={(e) => {
                          const arr = [...form.legs];
                          arr[idx].lots = e.target.value === '' ? '' : Number(e.target.value);
                          setForm({ ...form, legs: arr });
                        }}
                        className="w-full px-2 py-1.5 text-xs font-mono rounded-lg border border-slate-300 dark:border-white/10 bg-transparent"
                      />

                      <input
                        type="number"
                        step="any"
                        required
                        placeholder="Entry"
                        value={l.entryPrice ?? ''}
                        onChange={(e) => {
                          const arr = [...form.legs];
                          arr[idx].entryPrice = e.target.value === '' ? '' : Number(e.target.value);
                          setForm({ ...form, legs: arr });
                        }}
                        className="w-full px-2 py-1.5 text-xs font-mono rounded-lg border border-slate-300 dark:border-white/10 bg-transparent"
                      />

                      <div className="w-full px-2.5 py-1.5 text-xs font-mono rounded-lg bg-slate-100 dark:bg-white/5 border border-slate-200 dark:border-white/10 text-indigo-600 dark:text-indigo-400 font-semibold truncate">
                        {!l.expiry
                          ? '-'
                          : isFuture
                          ? (l.cmpPrice || underlyingSpot ? `₹${Number(l.cmpPrice || underlyingSpot).toLocaleString('en-IN')}` : '-')
                          : (l.cmpPrice ? `₹${Number(l.cmpPrice).toLocaleString('en-IN')}` : '-')}
                      </div>

                      <button
                        type="button"
                        disabled={form.legs.length <= 1}
                        onClick={() => setForm({ ...form, legs: form.legs.filter((_: any, i: number) => i !== idx) })}
                        className="text-rose-500 flex justify-center disabled:opacity-30"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  );
                })}
                {fnoMeta.strikePrices.length > 0 && (
                  <datalist id="strategy-strikes">
                    {fnoMeta.strikePrices.map((sp) => <option key={sp} value={sp} />)}
                  </datalist>
                )}
              </div>

              <div>
                <label className="block text-xs font-semibold mb-1">Research Rationale / Notes *</label>
                <textarea
                  rows={2}
                  value={form.rationale}
                  onChange={(e) => setForm({ ...form, rationale: e.target.value })}
                  placeholder="Explain market view, hedging rationale, SL & target levels..."
                  className="w-full px-3 py-2 text-sm rounded-xl border border-slate-300 dark:border-white/10 bg-transparent"
                />
              </div>

              <div className="flex justify-end gap-3 pt-2">
                <button type="button" onClick={() => setIsModalOpen(false)} className="px-4 py-2 rounded-xl border text-xs font-bold">Cancel</button>
                <button type="submit" disabled={saving} className="px-5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold disabled:opacity-50">
                  {saving ? 'Saving...' : editingId ? 'Update Strategy' : 'Publish Strategy'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Close Strategy Modal */}
      {closingStrategy && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-white/10 rounded-2xl w-full max-w-xl p-6 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-white/10 pb-3">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                Close Strategy: {closingStrategy.underlying} ({closingStrategy.strategyType})
              </h3>
              <button type="button" onClick={() => setClosingStrategy(null)} className="p-1 rounded-lg hover:bg-slate-100 dark:hover:bg-white/10">
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleCloseSubmit} className="space-y-4">
              {/* 3 Mode Radios: Fully Closed | Partially Closed | Avoid Signal */}
              <div className="grid grid-cols-3 gap-2 p-2.5 rounded-xl border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-white/5 text-xs font-bold">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="radio"
                    name="closeMode"
                    checked={closeMode === 'FULLY_CLOSED'}
                    onChange={() => setCloseMode('FULLY_CLOSED')}
                  />
                  <span>Fully Closed</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="radio"
                    name="closeMode"
                    checked={closeMode === 'PARTIALLY_CLOSED'}
                    onChange={() => setCloseMode('PARTIALLY_CLOSED')}
                  />
                  <span>Partially Closed</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="radio"
                    name="closeMode"
                    checked={closeMode === 'AVOID_SIGNAL'}
                    onChange={() => setCloseMode('AVOID_SIGNAL')}
                  />
                  <span>Avoid Signal</span>
                </label>
              </div>

              {closeMode !== 'AVOID_SIGNAL' && (
                <div className="space-y-3">
                  <div>
                    <label className="block text-xs font-bold mb-1.5">Select Option</label>
                    <div className="flex items-center gap-4 text-xs font-semibold">
                      <label className="flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={closeOutcome === 'MAX_PROFIT'}
                          onChange={() => {
                            setCloseOutcome('MAX_PROFIT');
                            const mp = Number(closingStrategy.maxProfit);
                            setCloseAmount(Number.isFinite(mp) ? mp : '');
                          }}
                        />
                        <span>Max Profit</span>
                      </label>
                      <label className="flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={closeOutcome === 'MAX_LOSS'}
                          onChange={() => {
                            setCloseOutcome('MAX_LOSS');
                            const ml = Number(closingStrategy.maxLoss);
                            setCloseAmount(Number.isFinite(ml) ? ml : '');
                          }}
                        />
                        <span>Max Loss</span>
                      </label>
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold mb-1">
                      {closeOutcome === 'MAX_PROFIT' ? 'Max Profit' : 'Max Loss'}
                    </label>
                    {closeMode === 'PARTIALLY_CLOSED' ? (
                      <input
                        type="number"
                        step="any"
                        required
                        value={closeAmount}
                        onChange={(e) => setCloseAmount(e.target.value === '' ? '' : Number(e.target.value))}
                        placeholder="Enter booked amount"
                        className="w-full max-w-xs px-3 py-2 text-sm font-mono font-bold rounded-xl border border-slate-300 dark:border-white/10 bg-white dark:bg-slate-900"
                      />
                    ) : (
                      <input
                        type="text"
                        readOnly
                        disabled
                        value={closeOutcome === 'MAX_PROFIT' ? (closingStrategy.maxProfit ?? '0') : (closingStrategy.maxLoss ?? '0')}
                        className="w-full max-w-xs px-3 py-2 text-sm font-mono font-bold rounded-xl border border-slate-200 dark:border-white/10 bg-slate-100 dark:bg-white/5 text-slate-700 dark:text-slate-200 cursor-not-allowed"
                      />
                    )}
                  </div>

                  {closeMode === 'PARTIALLY_CLOSED' && (
                    <label className="flex items-center gap-2 text-xs font-bold cursor-pointer">
                      <input
                        type="checkbox"
                        checked={markClosed}
                        onChange={(e) => setMarkClosed(e.target.checked)}
                      />
                      <span>Close</span>
                    </label>
                  )}
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold mb-1">Remark</label>
                <textarea
                  rows={3}
                  value={closeRemark}
                  onChange={(e) => setCloseRemark(e.target.value)}
                  placeholder="Remark ..."
                  className="w-full px-3 py-2 text-sm rounded-xl border border-slate-300 dark:border-white/10 bg-transparent"
                />
              </div>

              <div className="flex justify-end gap-2 pt-1">
                <button type="button" onClick={() => setClosingStrategy(null)} className="px-4 py-2 rounded-xl border text-xs font-bold">
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={closingBusy}
                  className="px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold disabled:opacity-50"
                >
                  {closingBusy ? 'Submitting...' : 'Submit'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
