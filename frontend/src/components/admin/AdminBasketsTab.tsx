'use client';

import React, { useState, useEffect } from 'react';
import { Plus, RefreshCw, Edit2, Layers, Loader2, X, Trash2, CheckCircle2, History, Users, Download, UserPlus, BarChart3 } from 'lucide-react';
import { PieChart, Pie, Cell, Tooltip as RechartsTooltip, ResponsiveContainer } from 'recharts';
import api from '../../services/api';
import { toast } from 'react-hot-toast';

const COLORS = ['#4F46E5', '#10B981', '#F59E0B', '#EC4899', '#06B6D4', '#8B5CF6', '#EF4444'];

function computeAdminBasketGainStats(constituents: any[], minInvestment: number) {
  const minInv = Number(minInvestment || 0);
  let totalInvested = 0;
  let totalCurrent = 0;
  let weightedGainPct = 0;

  const rows = (constituents || []).map((c: any) => {
    const sp = Number(c.suggestedPrice || 0);
    const cmp = Number(c.cmpPrice || 0);
    const w = Number(c.weightPercent || 0);
    const isSell = String(c.action || 'BUY').toUpperCase() === 'SELL';
    const dir = isSell ? -1 : 1;
    const basePrice = sp > 0 ? sp : cmp;
    const effectiveCmp = cmp > 0 ? cmp : basePrice;
    const qty = basePrice > 0 && minInv > 0 ? Math.floor((minInv * (w / 100)) / basePrice) : 0;
    const investedVal = qty * basePrice;
    const gainRs = qty * dir * (effectiveCmp - basePrice);
    const currentVal = investedVal + gainRs;
    const stockReturnPct = sp > 0 && cmp > 0 ? dir * ((cmp - sp) / sp) * 100 : 0;
    const weightedContrib = (w / 100) * stockReturnPct;

    totalInvested += investedVal;
    totalCurrent += currentVal;
    weightedGainPct += weightedContrib;

    return {
      ...c,
      sp,
      cmp,
      w,
      qty,
      investedVal,
      currentVal,
      gainRs,
      stockReturnPct,
      weightedContrib
    };
  });

  const totalGainRs = totalCurrent - totalInvested;
  const gainPct =
    totalInvested > 0
      ? Math.round((totalGainRs / totalInvested) * 10000) / 100
      : Math.round(weightedGainPct * 100) / 100;

  return { rows, minInv, totalInvested, totalCurrent, totalGainRs, gainPct };
}

export default function AdminBasketsTab({
  plans: initialPlans = [],
  canManage = true,
  canAssign = true
}: {
  plans?: any[];
  canManage?: boolean;
  canAssign?: boolean;
}) {
  const [plans, setPlans] = useState<any[]>(initialPlans);
  const [baskets, setBaskets] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [isRebalanceMode, setIsRebalanceMode] = useState(false);
  const [saving, setSaving] = useState(false);
  const [stockOptions, setStockOptions] = useState<any[]>([]);
  const [activeSymbolRow, setActiveSymbolRow] = useState<number | null>(null);
  const [detailsBasketId, setDetailsBasketId] = useState<string | null>(null);
  const [historyBasket, setHistoryBasket] = useState<any | null>(null);
  const [originalConstituents, setOriginalConstituents] = useState<any[]>([]);
  const [subscribersModal, setSubscribersModal] = useState<any | null>(null);
  const [loadingSubscribers, setLoadingSubscribers] = useState(false);
  const [assignBasket, setAssignBasket] = useState<any | null>(null);
  const [clientsList, setClientsList] = useState<any[]>([]);
  const [assignSearch, setAssignSearch] = useState('');
  const [assignForm, setAssignForm] = useState<{ clientId: string; isFree: boolean; discountAmount: number; paymentRef: string }>({
    clientId: '',
    isFree: false,
    discountAmount: 0,
    paymentRef: ''
  });
  const [assigning, setAssigning] = useState(false);

  const openAssignModal = async (b: any) => {
    setAssignBasket(b);
    setAssignSearch('');
    setAssignForm({
      clientId: '',
      isFree: false,
      discountAmount: 0,
      paymentRef: ''
    });
    if (clientsList.length === 0) {
      try {
        const res = await api.getAdminClients();
        const rawList = Array.isArray(res?.data) ? res.data : (Array.isArray(res?.clients) ? res.clients : []);
        const activeList = rawList.filter((c: any) =>
          !c.isDeleted &&
          c.status !== 'DELETED' &&
          !String(c.email || '').includes('_deleted_') &&
          !String(c.mobile || '').includes('_deleted_')
        );
        setClientsList(activeList);
      } catch {}
    }
  };

  const handleAssignSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!assignBasket || !assignForm.clientId) {
      toast.error('Please select a client.');
      return;
    }
    setAssigning(true);
    try {
      const res = await api.assignAdminBasketToClient(assignBasket._id || assignBasket.id, assignForm);
      if (res.success) {
        toast.success(res.message || 'Basket assigned!');
        setAssignBasket(null);
        fetchBaskets();
      } else {
        toast.error(res.message || 'Failed to assign basket');
      }
    } catch (err: any) {
      toast.error(err.message || 'Failed to assign basket');
    } finally {
      setAssigning(false);
    }
  };

  const openSubscribersModal = async (b: any) => {
    setLoadingSubscribers(true);
    setSubscribersModal({ basketName: b.name, summary: null, subscribers: [] });
    try {
      const res = await api.getAdminBasketSubscribers(b._id || b.id);
      if (res.success && res.data) {
        setSubscribersModal(res.data);
      } else {
        toast.error(res.message || 'Failed to load subscribers');
      }
    } catch (err: any) {
      toast.error(err.message || 'Failed to load subscribers');
    } finally {
      setLoadingSubscribers(false);
    }
  };

  const downloadSubscribersCsv = () => {
    if (!subscribersModal?.subscribers?.length) {
      toast.error('No subscriber records to export.');
      return;
    }
    const escapeCsv = (val: any) => `"${String(val ?? '').replace(/"/g, '""')}"`;
    const headers = [
      'Client Name',
      'Email',
      'Mobile',
      'Access Type',
      'Plan / Amount',
      'Start Date',
      'Valid Till',
      'Status',
      'Execution Mode',
      'Applied Version'
    ];
    const rows = subscribersModal.subscribers.map((s: any) => [
      s.clientName,
      s.email,
      s.mobile,
      s.source === 'PLAN' ? 'Free with Plan' : 'Paid Standalone',
      s.source === 'PLAN' ? (s.planName || 'Plan') : `INR ${Number(s.amountPaid || 0)}`,
      s.startDate ? new Date(s.startDate).toLocaleDateString('en-IN') : '-',
      s.endDate ? new Date(s.endDate).toLocaleDateString('en-IN') : '-',
      s.isActive ? 'ACTIVE' : 'EXPIRED',
      s.portfolioMode ? (s.portfolioMode === 'DEMAT' ? `DEMAT (${s.dematBroker || 'MANUAL'})` : 'PAPER') : 'Not Started',
      s.appliedVersion ? `v${s.appliedVersion}` : '-'
    ]);
    const csvContent = [headers.map(escapeCsv).join(','), ...rows.map((r: any[]) => r.map(escapeCsv).join(','))].join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', `${(subscribersModal.basketName || 'basket').replace(/[^a-z0-9_-]/gi, '_')}_subscribers.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const searchStocks = async (query: string) => {
    try {
      const res = await api.getStocks(query);
      if (res.success && Array.isArray(res.data)) {
        setStockOptions(res.data);
      }
    } catch {}
  };

  const [form, setForm] = useState<any>({
    name: '',
    description: '',
    riskLevel: 'MEDIUM',
    rebalanceFrequency: 'MONTHLY',
    minInvestment: 10000,
    accessType: 'INCLUDED_IN_PLAN',
    includeAllPlans: false,
    includedPlanIds: [] as string[],
    price: 0,
    validityDays: 30,
    rationale: '',
    status: 'PUBLISHED',
    constituents: [{ symbol: '', companyName: '', weightPercent: 100, action: 'BUY', suggestedPrice: '', cmpPrice: '' }]
  });

  const fetchBaskets = async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const res = await api.getAdminBaskets();
      if (res.success && Array.isArray(res.data)) setBaskets(res.data);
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

  const fetchLiveCmpForForm = async (symbols: string[]) => {
    const clean = Array.from(new Set(symbols.map((s) => String(s || '').trim().toUpperCase()).filter(Boolean)));
    if (clean.length === 0) return;
    try {
      const res = await api.getAdminBasketLiveQuotes(clean);
      if (res.success && res.data) {
        const quoteMap = res.data as Record<string, number>;
        setForm((prev: any) => ({
          ...prev,
          constituents: (prev.constituents || []).map((c: any) => {
            const sym = String(c.symbol || '').trim().toUpperCase();
            const live = quoteMap[sym];
            return live && live > 0 ? { ...c, cmpPrice: live } : c;
          })
        }));
      }
    } catch {}
  };

  useEffect(() => {
    if (!isModalOpen) return;
    const syms = (form.constituents || []).map((c: any) => String(c.symbol || '').trim().toUpperCase()).filter(Boolean);
    if (syms.length > 0) fetchLiveCmpForForm(syms);
    const timer = setInterval(() => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') {
        setForm((curr: any) => {
          const activeSyms = (curr.constituents || []).map((c: any) => String(c.symbol || '').trim().toUpperCase()).filter(Boolean);
          if (activeSyms.length > 0) fetchLiveCmpForForm(activeSyms);
          return curr;
        });
      }
    }, 15000);
    return () => clearInterval(timer);
  }, [isModalOpen]);

  useEffect(() => {
    fetchBaskets();
    const timer = setInterval(() => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') {
        fetchBaskets(true);
      }
    }, 15000);
    return () => clearInterval(timer);
  }, []);

  const totalWeight = Math.round(((form.constituents || []).reduce((s: number, c: any) => s + Number(c.weightPercent || 0), 0)) * 100) / 100;

  const openCreate = () => {
    setEditingId(null);
    setIsRebalanceMode(false);
    setForm({
      name: '',
      description: '',
      riskLevel: 'MEDIUM',
      rebalanceFrequency: 'MONTHLY',
      minInvestment: 10000,
      accessType: 'INCLUDED_IN_PLAN',
      includeAllPlans: false,
      includedPlanIds: [],
      price: 0,
      validityDays: 30,
      rationale: '',
      status: 'PUBLISHED',
      constituents: [{ symbol: '', companyName: '', weightPercent: 100, action: 'BUY', suggestedPrice: '', cmpPrice: '' }]
    });
    setIsModalOpen(true);
  };

  const openEditOrRebalance = (b: any, rebalance = false) => {
    setEditingId(b._id || b.id);
    setIsRebalanceMode(rebalance);
    const initialConstituents = (b.constituents || []).length > 0
      ? JSON.parse(JSON.stringify(b.constituents))
      : [{ symbol: '', companyName: '', weightPercent: 100, action: 'BUY', suggestedPrice: '', cmpPrice: '' }];
    setOriginalConstituents(JSON.parse(JSON.stringify(b.constituents || [])));
    setForm({
      name: b.name || '',
      description: b.description || '',
      riskLevel: b.riskLevel || 'MEDIUM',
      rebalanceFrequency: b.rebalanceFrequency || 'MONTHLY',
      minInvestment: b.minInvestment || 10000,
      accessType: b.accessType || 'INCLUDED_IN_PLAN',
      includeAllPlans: Boolean(b.includeAllPlans),
      includedPlanIds: (b.includedPlanIds || []).map((p: any) => String(p._id || p.id || p)),
      price: b.price || 0,
      validityDays: b.validityDays || 30,
      rationale: b.rationale || '',
      status: b.status || 'PUBLISHED',
      constituents: initialConstituents
    });
    setIsModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const editingStocks = !editingId || isRebalanceMode;
    if (editingStocks) {
      const seenSyms = new Set<string>();
      for (const c of form.constituents || []) {
        const sym = String(c.symbol || '').trim().toUpperCase();
        if (sym) {
          if (seenSyms.has(sym)) {
            toast.error(`Duplicate stock "${sym}" is not allowed. Each stock can only be added once.`);
            return;
          }
          seenSyms.add(sym);
        }
      }
      if (totalWeight > 100) {
        toast.error(`Total stock weight cannot exceed 100% (currently ${totalWeight}%)`);
        return;
      }
      const mustPublish = isRebalanceMode || form.status === 'PUBLISHED';
      if (mustPublish) {
        if (totalWeight !== 100) {
          toast.error(`Total stock weightage must be exactly 100% to publish (currently ${totalWeight}%)`);
          return;
        }
        if ((form.constituents || []).some((c: any) => Number(c.weightPercent || 0) <= 0)) {
          toast.error('Every stock constituent must have weight > 0% to publish.');
          return;
        }
      }
      if (isRebalanceMode) {
        const normalizeList = (arr: any[]) =>
          (arr || [])
            .map((c: any) => ({
              symbol: String(c.symbol || '').trim().toUpperCase(),
              weightPercent: Math.round(Number(c.weightPercent || 0) * 100) / 100,
              action: String(c.action || 'BUY').toUpperCase(),
              suggestedPrice: c.suggestedPrice !== undefined && c.suggestedPrice !== '' && c.suggestedPrice !== null ? Number(c.suggestedPrice) : null,
              cmpPrice: c.cmpPrice !== undefined && c.cmpPrice !== '' && c.cmpPrice !== null ? Number(c.cmpPrice) : null
            }))
            .sort((a, b) => a.symbol.localeCompare(b.symbol));
        if (JSON.stringify(normalizeList(originalConstituents)) === JSON.stringify(normalizeList(form.constituents))) {
          toast.error('No changes detected. Please add/remove a stock or change weightage/action/price to rebalance.');
          return;
        }
      }
    }
    if (!isRebalanceMode && form.accessType === 'INCLUDED_IN_PLAN' && !form.includeAllPlans && (form.includedPlanIds || []).length === 0) {
      toast.error('Please select at least one plan or choose "All Plans".');
      return;
    }
    setSaving(true);
    try {
      let res: any;
      if (editingId && isRebalanceMode) {
        res = await api.rebalanceBasket(editingId, { constituents: form.constituents, rationale: form.rationale });
      } else if (editingId) {
        const { constituents: _omit, ...detailsPayload } = form;
        res = await api.updateBasket(editingId, detailsPayload);
      } else {
        res = await api.createBasket(form);
      }
      if (res.success) {
        toast.success(res.message || 'Saved successfully');
        setIsModalOpen(false);
        fetchBaskets();
      } else {
        toast.error(res.message || 'Failed to save basket');
      }
    } catch (err: any) {
      toast.error(err.message || 'Failed to save basket');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <Layers className="w-5 h-5 text-indigo-500" /> Baskets
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">Create model portfolios, map to plans or sell standalone, and publish rebalances.</p>
        </div>
        <div className="flex items-center gap-2.5">
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-500/20">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
            Live CMP · Auto 15s
          </span>
          {canManage && (
            <button
              type="button"
              onClick={openCreate}
              className="px-4 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold rounded-xl flex items-center gap-1.5 shadow-sm"
            >
              <Plus className="w-4 h-4" /> Create Basket
            </button>
          )}
        </div>
      </div>

      {baskets.length > 0 && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div className="p-3.5 rounded-2xl bg-white dark:bg-slate-900/60 border border-slate-200 dark:border-white/10">
            <div className="text-[10px] font-bold uppercase text-slate-500">Total Baskets</div>
            <div className="text-xl font-extrabold text-slate-900 dark:text-white mt-0.5">{baskets.length}</div>
          </div>
          <div className="p-3.5 rounded-2xl bg-white dark:bg-slate-900/60 border border-slate-200 dark:border-white/10">
            <div className="text-[10px] font-bold uppercase text-slate-500">Published</div>
            <div className="text-xl font-extrabold text-emerald-600 mt-0.5">{baskets.filter((b) => b.status === 'PUBLISHED').length}</div>
          </div>
          <div className="p-3.5 rounded-2xl bg-white dark:bg-slate-900/60 border border-slate-200 dark:border-white/10">
            <div className="text-[10px] font-bold uppercase text-slate-500">Paper Trade Users</div>
            <div className="text-xl font-extrabold text-violet-600 mt-0.5">{baskets.reduce((s, b) => s + (b.stats?.paperTradeCount || 0), 0)}</div>
          </div>
          <div className="p-3.5 rounded-2xl bg-white dark:bg-slate-900/60 border border-slate-200 dark:border-white/10">
            <div className="text-[10px] font-bold uppercase text-slate-500">Demat Users</div>
            <div className="text-xl font-extrabold text-sky-600 mt-0.5">{baskets.reduce((s, b) => s + (b.stats?.dematTradeCount || 0), 0)}</div>
          </div>
        </div>
      )}

      {loading ? (
        <div className="py-16 flex justify-center"><Loader2 className="w-6 h-6 animate-spin text-indigo-500" /></div>
      ) : baskets.length === 0 ? (
        <div className="p-12 text-center bg-white dark:bg-slate-900/50 border border-slate-200 dark:border-white/10 rounded-2xl">
          <Layers className="w-10 h-10 text-slate-400 mx-auto mb-3" />
          <p className="text-sm font-semibold text-slate-700 dark:text-slate-200">No Baskets Created Yet</p>
          <p className="text-xs text-slate-500 mt-1">Click &ldquo;Create Basket&rdquo; to launch your first research strategy.</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {baskets.map((b) => (
            <div key={b._id || b.id} className="bg-white dark:bg-slate-900/60 border border-slate-200 dark:border-white/10 rounded-2xl p-5 flex flex-col justify-between space-y-4 shadow-sm">
              <div className="space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h3 className="font-bold text-slate-900 dark:text-white text-base">{b.name}</h3>
                    <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">{b.riskLevel} Risk · {b.rebalanceFrequency}</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-indigo-500/15 text-indigo-600">
                      v{b.currentVersion || 1}
                    </span>
                    <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${b.status === 'PUBLISHED' ? 'bg-emerald-500/15 text-emerald-600' : 'bg-amber-500/15 text-amber-600'}`}>
                      {b.status}
                    </span>
                  </div>
                </div>
                {b.description && <p className="text-xs text-slate-600 dark:text-slate-400 line-clamp-2">{b.description}</p>}
                <div className="flex items-center justify-between text-xs pt-2 border-t border-slate-100 dark:border-white/5">
                  <span className="text-slate-500">Access:</span>
                  <span className="font-bold text-slate-800 dark:text-slate-200">
                    {b.accessType === 'STANDALONE_PAID'
                      ? `₹${Number(b.price || 0).toLocaleString('en-IN')} / ${b.validityDays || 30}d`
                      : b.includeAllPlans
                      ? 'Free with All Plans'
                      : `Included in ${(b.includedPlanIds || []).length} Plan(s)`}
                  </span>
                </div>
                <div className="flex items-center justify-between text-xs">
                  <span className="text-slate-500">Min Investment:</span>
                  <span className="font-mono font-bold text-slate-800 dark:text-slate-200">₹{Number(b.minInvestment || 0).toLocaleString('en-IN')}</span>
                </div>
                <div className="flex items-center justify-between text-xs">
                  <span className="text-slate-500">Launch Date:</span>
                  <span className="font-semibold text-slate-700 dark:text-slate-300">
                    {new Date(
                      b.rebalanceHistory?.length
                        ? b.rebalanceHistory[b.rebalanceHistory.length - 1].rebalanceDate
                        : b.createdAt
                    ).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}
                  </span>
                </div>
                {(() => {
                  const { gainPct } = computeAdminBasketGainStats(b.constituents || [], b.minInvestment || 0);
                  return (
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-slate-500">Basket Gain:</span>
                      <button
                        type="button"
                        onClick={() => setDetailsBasketId(b._id || b.id)}
                        title="Click to view stock-wise return & live CMP breakdown"
                        className={`px-2.5 py-1 rounded-full text-xs sm:text-sm font-extrabold hover:opacity-80 transition-opacity cursor-pointer ${
                          gainPct > 0
                            ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 border border-emerald-500/25'
                            : gainPct < 0
                            ? 'bg-rose-500/15 text-rose-700 dark:text-rose-400 border border-rose-500/25'
                            : 'bg-slate-100 dark:bg-white/10 text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        {gainPct > 0 ? `▲ +${gainPct}%` : gainPct < 0 ? `▼ ${gainPct}%` : `${gainPct}%`}
                      </button>
                    </div>
                  );
                })()}
                {b.stats && (
                  <div className="flex items-center gap-1.5 text-[10px] font-bold">
                    <button
                      type="button"
                      onClick={() => openSubscribersModal(b)}
                      className="px-2 py-0.5 rounded-full bg-indigo-500/15 text-indigo-600 hover:bg-indigo-500/25 flex items-center gap-1 transition-colors"
                      title="View subscribed clients & validity"
                    >
                      <Users className="w-3 h-3" /> {b.stats.subscriberCount || 0} Subs
                    </button>
                    <span className="px-2 py-0.5 rounded-full bg-violet-500/15 text-violet-600">
                      {b.stats.paperTradeCount || 0} Paper
                    </span>
                    <span className="px-2 py-0.5 rounded-full bg-sky-500/15 text-sky-600">
                      {b.stats.dematTradeCount || 0} Demat
                    </span>
                    {b.accessType === 'STANDALONE_PAID' && canAssign && (
                      <button
                        type="button"
                        onClick={() => openAssignModal(b)}
                        className="ml-auto px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-600 hover:bg-emerald-500/25 flex items-center gap-1 transition-colors"
                        title="Assign this paid basket to a client"
                      >
                        <UserPlus className="w-3 h-3" /> Assign
                      </button>
                    )}
                  </div>
                )}
                <div className="h-28 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie data={b.constituents || []} dataKey="weightPercent" nameKey="symbol" cx="50%" cy="50%" innerRadius={24} outerRadius={42} paddingAngle={2}>
                        {(b.constituents || []).map((_: any, idx: number) => (
                          <Cell key={idx} fill={COLORS[idx % COLORS.length]} />
                        ))}
                      </Pie>
                      <RechartsTooltip formatter={(v: any) => `${v}%`} />
                    </PieChart>
                  </ResponsiveContainer>
                </div>
              </div>
              <div className="flex items-center gap-1.5 pt-2 border-t border-slate-100 dark:border-white/5">
                <button type="button" onClick={() => setDetailsBasketId(b._id || b.id)} className="flex-1 py-2 rounded-xl bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-500/20 text-xs font-bold flex items-center justify-center gap-1">
                  <BarChart3 className="w-3.5 h-3.5" /> Details
                </button>
                {canManage && (
                  <button type="button" onClick={() => openEditOrRebalance(b, false)} className="flex-1 py-2 rounded-xl bg-slate-100 dark:bg-white/10 hover:bg-slate-200 text-xs font-bold flex items-center justify-center gap-1">
                    <Edit2 className="w-3.5 h-3.5" /> Edit
                  </button>
                )}
                <button type="button" onClick={() => setHistoryBasket(b)} className="flex-1 py-2 rounded-xl bg-slate-100 dark:bg-white/10 hover:bg-slate-200 text-xs font-bold flex items-center justify-center gap-1">
                  <History className="w-3.5 h-3.5" /> History ({b.rebalanceHistory?.length || 0})
                </button>
                {canManage && (
                  <button type="button" onClick={() => openEditOrRebalance(b, true)} className="flex-1 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold flex items-center justify-center gap-1">
                    <RefreshCw className="w-3.5 h-3.5" /> Rebalance
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {isModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-white/10 rounded-2xl w-full max-w-4xl max-h-[90vh] overflow-y-auto p-6 space-y-5 shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-white/10 pb-3">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                {isRebalanceMode ? `Rebalance: ${form.name}` : editingId ? 'Edit Basket' : 'Create New Basket'}
              </h3>
              <button type="button" onClick={() => setIsModalOpen(false)} className="p-1 rounded-lg hover:bg-slate-100 dark:hover:bg-white/10"><X className="w-4 h-4" /></button>
            </div>

            <form onSubmit={handleSave} className="space-y-4">
              {!isRebalanceMode && (
                <>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-semibold mb-1">Basket Name *</label>
                      <input type="text" required value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} className="w-full px-3 py-2 text-sm rounded-xl border border-slate-300 dark:border-white/10 bg-transparent" />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold mb-1">Min Investment (₹)</label>
                      <input type="number" value={form.minInvestment ?? ''} onChange={e => setForm({ ...form, minInvestment: e.target.value === '' ? '' : Number(e.target.value) })} className="w-full px-3 py-2 text-sm rounded-xl border border-slate-300 dark:border-white/10 bg-transparent" />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold mb-1">Risk Level</label>
                      <select value={form.riskLevel} onChange={e => setForm({ ...form, riskLevel: e.target.value })} className="w-full px-3 py-2 text-sm rounded-xl border border-slate-300 dark:border-white/10 bg-white dark:bg-slate-900">
                        <option value="LOW">LOW</option>
                        <option value="MEDIUM">MEDIUM</option>
                        <option value="HIGH">HIGH</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-semibold mb-1">Rebalance Frequency</label>
                      <select value={form.rebalanceFrequency} onChange={e => setForm({ ...form, rebalanceFrequency: e.target.value })} className="w-full px-3 py-2 text-sm rounded-xl border border-slate-300 dark:border-white/10 bg-white dark:bg-slate-900">
                        <option value="WEEKLY">WEEKLY</option>
                        <option value="MONTHLY">MONTHLY</option>
                        <option value="QUARTERLY">QUARTERLY</option>
                        <option value="CUSTOM">CUSTOM</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-semibold mb-1">Status</label>
                      <select value={form.status} onChange={e => setForm({ ...form, status: e.target.value })} className="w-full px-3 py-2 text-sm rounded-xl border border-slate-300 dark:border-white/10 bg-white dark:bg-slate-900">
                        <option value="PUBLISHED">PUBLISHED (Visible to All)</option>
                        <option value="ARCHIVED">ARCHIVED (Old Subscribers Only — No New Purchases)</option>
                        <option value="DRAFT">DRAFT (Hidden)</option>
                      </select>
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold mb-1">Pricing &amp; Access Mode</label>
                    <div className="flex gap-4">
                      <label className="flex items-center gap-2 text-xs font-semibold cursor-pointer">
                        <input type="radio" checked={form.accessType === 'INCLUDED_IN_PLAN'} onChange={() => setForm({ ...form, accessType: 'INCLUDED_IN_PLAN' })} />
                        Included with Plan (Free with Plan)
                      </label>
                      <label className="flex items-center gap-2 text-xs font-semibold cursor-pointer">
                        <input type="radio" checked={form.accessType === 'STANDALONE_PAID'} onChange={() => setForm({ ...form, accessType: 'STANDALONE_PAID' })} />
                        Standalone Paid Basket
                      </label>
                    </div>
                  </div>

                  {form.accessType === 'INCLUDED_IN_PLAN' ? (
                    <div>
                      <label className="block text-xs font-semibold mb-1.5">Select Plans that Unlock this Basket</label>
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={() => setForm({ ...form, includeAllPlans: !form.includeAllPlans })}
                          className={`px-3 py-1.5 rounded-lg text-xs font-bold border ${form.includeAllPlans ? 'bg-emerald-600 text-white border-emerald-600' : 'border-slate-300 dark:border-white/10 text-slate-700 dark:text-slate-200'}`}
                        >
                          All Plans
                        </button>
                        {!form.includeAllPlans && plans.map((p: any) => {
                          const pId = String(p._id || p.id);
                          const checked = form.includedPlanIds.includes(pId);
                          return (
                            <button
                              key={pId}
                              type="button"
                              onClick={() => setForm({ ...form, includedPlanIds: checked ? form.includedPlanIds.filter((x: string) => x !== pId) : [...form.includedPlanIds, pId] })}
                              className={`px-3 py-1.5 rounded-lg text-xs font-bold border ${checked ? 'bg-indigo-600 text-white border-indigo-600' : 'border-slate-300 dark:border-white/10 text-slate-600 dark:text-slate-300'}`}
                            >
                              {p.name}
                            </button>
                          );
                        })}
                        {!form.includeAllPlans && plans.length === 0 && (
                          <span className="text-xs text-slate-400 py-1">No plans found. Create a plan first or select &ldquo;All Plans&rdquo;.</span>
                        )}
                      </div>
                    </div>
                  ) : (
                    <div className="grid grid-cols-2 gap-4">
                      <div>
                        <label className="block text-xs font-semibold mb-1">Basket Price (₹)</label>
                        <input type="number" value={form.price ?? ''} onChange={e => setForm({ ...form, price: e.target.value === '' ? '' : Number(e.target.value) })} className="w-full px-3 py-2 text-sm rounded-xl border border-slate-300 dark:border-white/10 bg-transparent" />
                      </div>
                      <div>
                        <label className="block text-xs font-semibold mb-1">Validity (Days)</label>
                        <input type="number" value={form.validityDays ?? ''} onChange={e => setForm({ ...form, validityDays: e.target.value === '' ? '' : Number(e.target.value) })} className="w-full px-3 py-2 text-sm rounded-xl border border-slate-300 dark:border-white/10 bg-transparent" />
                      </div>
                    </div>
                  )}

                  <div>
                    <label className="block text-xs font-semibold mb-1">Description</label>
                    <textarea rows={2} value={form.description} onChange={e => setForm({ ...form, description: e.target.value })} className="w-full px-3 py-2 text-sm rounded-xl border border-slate-300 dark:border-white/10 bg-transparent" />
                  </div>
                </>
              )}

              {/* Constituents (only on Create or Rebalance; Edit only updates basket details) */}
              {(!editingId || isRebalanceMode) && (
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-bold">Stock Constituents (Total Weight: <span className={totalWeight === 100 ? 'text-emerald-600' : 'text-rose-500'}>{totalWeight}%</span>)</label>
                  <button
                    type="button"
                    onClick={() => setForm({ ...form, constituents: [...form.constituents, { symbol: '', companyName: '', weightPercent: 0, action: 'BUY', suggestedPrice: '', cmpPrice: '' }] })}
                    className="text-xs font-bold text-indigo-600 hover:underline flex items-center gap-1"
                  >
                    <Plus className="w-3.5 h-3.5" /> Add Stock
                  </button>
                </div>
                <div className="grid grid-cols-[2.4fr_0.9fr_1fr_1.4fr_1.4fr_0.7fr_0.4fr] gap-2 text-[10px] font-bold uppercase text-slate-500 px-0.5">
                  <div>Symbol (DB)</div>
                  <div>Weight %</div>
                  <div>Action</div>
                  <div>Suggested Price</div>
                  <div>Live CMP</div>
                  <div className="text-center">Qty</div>
                  <div></div>
                </div>
                {form.constituents.map((c: any, idx: number) => (
                  <div key={idx} className="grid grid-cols-[2.4fr_0.9fr_1fr_1.4fr_1.4fr_0.7fr_0.4fr] gap-2 items-center">
                    <div className="relative">
                      <input
                        type="text"
                        placeholder="Search Symbol (e.g. TCS)"
                        required
                        value={c.symbol}
                        onFocus={() => {
                          setActiveSymbolRow(idx);
                          searchStocks(c.symbol || '');
                        }}
                        onBlur={() => {
                          setTimeout(() => setActiveSymbolRow((prev) => (prev === idx ? null : prev)), 150);
                          if (c.symbol) fetchLiveCmpForForm([c.symbol]);
                        }}
                        onChange={e => {
                          const val = e.target.value.toUpperCase();
                          const arr = [...form.constituents];
                          arr[idx].symbol = val;
                          setForm({ ...form, constituents: arr });
                          setActiveSymbolRow(idx);
                          searchStocks(val);
                        }}
                        className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-white/10 bg-transparent"
                      />
                      {activeSymbolRow === idx && stockOptions.length > 0 && (
                        <div className="absolute left-0 right-0 top-full mt-1 z-50 max-h-44 overflow-y-auto rounded-lg border border-slate-200 dark:border-white/10 bg-white dark:bg-slate-800 shadow-xl">
                          {stockOptions.map((st: any) => {
                            const symUpper = String(st.symbol || '').trim().toUpperCase();
                            const alreadyAdded = (form.constituents || []).some(
                              (item: any, i: number) => i !== idx && String(item.symbol || '').trim().toUpperCase() === symUpper
                            );
                            return (
                            <button
                              key={st.id || st._id || st.symbol}
                              type="button"
                              disabled={alreadyAdded}
                              onMouseDown={(ev) => {
                                ev.preventDefault();
                                if (alreadyAdded) {
                                  toast.error(`${st.symbol} is already added in this basket.`);
                                  return;
                                }
                                const arr = [...form.constituents];
                                arr[idx].symbol = st.symbol;
                                arr[idx].companyName = st.name || '';
                                setForm({ ...form, constituents: arr });
                                setActiveSymbolRow(null);
                                fetchLiveCmpForForm([st.symbol]);
                              }}
                              className={`w-full text-left px-2.5 py-1.5 flex flex-col border-b last:border-b-0 border-slate-100 dark:border-white/5 ${
                                alreadyAdded
                                  ? 'opacity-45 cursor-not-allowed bg-slate-50 dark:bg-white/5'
                                  : 'hover:bg-indigo-50 dark:hover:bg-white/10'
                              }`}
                            >
                              <span className="text-xs font-bold text-slate-900 dark:text-white flex items-center justify-between">
                                <span>{st.symbol}</span>
                                {alreadyAdded && <span className="text-[9px] text-rose-500 font-semibold">Already Added</span>}
                              </span>
                              <span className="text-[10px] text-slate-500 truncate">{st.name} · {st.segment}</span>
                            </button>
                          );})}
                        </div>
                      )}
                    </div>
                    <input
                      type="number"
                      min={0}
                      max={100}
                      step="any"
                      placeholder="Weight %"
                      required
                      value={c.weightPercent ?? ''}
                      onChange={e => {
                        if (e.target.value === '') {
                          const arr = [...form.constituents];
                          arr[idx].weightPercent = '';
                          setForm({ ...form, constituents: arr });
                          return;
                        }
                        let val = Number(e.target.value);
                        if (Number.isNaN(val) || val < 0) val = 0;
                        const otherWeight = (form.constituents || []).reduce(
                          (sum: number, item: any, i: number) => (i === idx ? sum : sum + Number(item.weightPercent || 0)),
                          0
                        );
                        const maxAllowed = Math.max(0, Math.round((100 - otherWeight) * 100) / 100);
                        if (val > maxAllowed) {
                          toast.error(`Total stock weight cannot exceed 100% (max ${maxAllowed}% available)`);
                          val = maxAllowed;
                        }
                        const arr = [...form.constituents];
                        arr[idx].weightPercent = val;
                        setForm({ ...form, constituents: arr });
                      }}
                      className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-white/10 bg-transparent"
                    />
                    <select value={c.action} onChange={e => { const arr = [...form.constituents]; arr[idx].action = e.target.value; setForm({ ...form, constituents: arr }); }} className="w-full px-2 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-white/10 bg-white dark:bg-slate-900">
                      <option value="BUY">BUY</option>
                      <option value="HOLD">HOLD</option>
                      <option value="SELL">SELL</option>
                    </select>
                    <input type="number" min={0} step="any" placeholder="Suggested" value={c.suggestedPrice ?? ''} onChange={e => { const arr = [...form.constituents]; arr[idx].suggestedPrice = e.target.value !== '' ? Number(e.target.value) : null; setForm({ ...form, constituents: arr }); }} className="w-full px-2.5 py-1.5 text-xs font-mono rounded-lg border border-slate-300 dark:border-white/10 bg-transparent" />
                    <div className="w-full px-2.5 py-1.5 text-xs font-mono rounded-lg bg-slate-100 dark:bg-white/5 border border-slate-200 dark:border-white/10 text-indigo-600 dark:text-indigo-400 font-semibold truncate" title="Live CMP is auto-fetched from market">
                      {c.cmpPrice != null && Number(c.cmpPrice) > 0
                        ? `₹${Number(c.cmpPrice).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`
                        : 'Auto'}
                    </div>
                    <div className="text-center text-xs font-mono font-bold text-indigo-600">
                      {(() => {
                        const p = Number(c.suggestedPrice || c.cmpPrice || 0);
                        const cap = Number(form.minInvestment || 0);
                        const w = Number(c.weightPercent || 0);
                        return p > 0 && cap > 0 ? Math.floor((cap * (w / 100)) / p) : '-';
                      })()}
                    </div>
                    <button type="button" onClick={() => setForm({ ...form, constituents: form.constituents.filter((_: any, i: number) => i !== idx) })} className="text-rose-500 flex justify-center"><Trash2 className="w-3.5 h-3.5" /></button>
                  </div>
                ))}
              </div>
              )}

              <div>
                <label className="block text-xs font-semibold mb-1">Research Rationale / Rebalance Note</label>
                <textarea rows={2} value={form.rationale} onChange={e => setForm({ ...form, rationale: e.target.value })} className="w-full px-3 py-2 text-sm rounded-xl border border-slate-300 dark:border-white/10 bg-transparent" />
              </div>

              <div className="flex justify-end gap-3 pt-2">
                <button type="button" onClick={() => setIsModalOpen(false)} className="px-4 py-2 rounded-xl border border-slate-300 dark:border-white/10 text-xs font-bold">Cancel</button>
                <button type="submit" disabled={saving} className="px-5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold flex items-center gap-1.5 disabled:opacity-50">
                  {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle2 className="w-3.5 h-3.5" />}
                  {isRebalanceMode ? 'Publish Rebalance' : 'Save Basket'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {historyBasket && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-white/10 rounded-2xl w-full max-w-3xl max-h-[88vh] overflow-y-auto p-6 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-white/10 pb-3">
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                  <History className="w-4 h-4 text-indigo-500" /> Version History: {historyBasket.name}
                </h3>
                <p className="text-xs text-slate-500">All published &amp; rebalanced versions with date and stock constituents.</p>
              </div>
              <button type="button" onClick={() => setHistoryBasket(null)} className="p-1 rounded-lg hover:bg-slate-100 dark:hover:bg-white/10"><X className="w-4 h-4" /></button>
            </div>

            {!historyBasket.rebalanceHistory || historyBasket.rebalanceHistory.length === 0 ? (
              <p className="text-xs text-slate-500 py-8 text-center">No version history recorded yet for this basket.</p>
            ) : (
              <div className="space-y-4">
                {historyBasket.rebalanceHistory.map((ver: any, vIdx: number) => {
                  const prevVer = historyBasket.rebalanceHistory[vIdx + 1] || null;
                  const prevMap = new Map<string, number>();
                  (prevVer?.constituents || []).forEach((pc: any) => prevMap.set(pc.symbol, Number(pc.weightPercent || 0)));
                  const currSet = new Set((ver.constituents || []).map((c: any) => c.symbol));
                  const removedSymbols = (prevVer?.constituents || []).filter((pc: any) => !currSet.has(pc.symbol));

                  return (
                  <div key={ver._id || vIdx} className="border border-slate-200 dark:border-white/10 rounded-xl p-4 space-y-3 bg-slate-50/60 dark:bg-white/5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-indigo-600 text-white">
                          v{ver.version}
                        </span>
                        <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                          {new Date(ver.rebalanceDate).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}
                        </span>
                      </div>
                      {vIdx === 0 && (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/15 text-emerald-600">Latest Version</span>
                      )}
                    </div>
                    {ver.rationale && (
                      <p className="text-xs text-slate-600 dark:text-slate-300"><span className="font-bold">Note:</span> {ver.rationale}</p>
                    )}
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead>
                          <tr className="text-[10px] text-slate-500 uppercase border-b border-slate-200 dark:border-white/10">
                            <th className="py-1.5">Symbol</th>
                            <th className="py-1.5">Weight %</th>
                            <th className="py-1.5">Qty</th>
                            <th className="py-1.5">Action</th>
                            <th className="py-1.5">Suggested Price</th>
                            {vIdx === 0 && <th className="py-1.5">Live CMP</th>}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-200/70 dark:divide-white/5">
                          {(ver.constituents || []).map((c: any, cIdx: number) => {
                            const prevW = prevMap.get(c.symbol);
                            const isNew = prevVer && prevW === undefined;
                            const delta = prevVer && prevW !== undefined ? Math.round((Number(c.weightPercent) - prevW) * 100) / 100 : 0;
                            const unitPrice = Number(c.suggestedPrice || c.cmpPrice || 0);
                            const cap = Number(historyBasket.minInvestment || 0);
                            const qty = unitPrice > 0 && cap > 0 ? Math.floor((cap * (Number(c.weightPercent || 0) / 100)) / unitPrice) : 0;
                            const liveMatch = vIdx === 0
                              ? (historyBasket.constituents || []).find((lc: any) => String(lc.symbol).toUpperCase() === String(c.symbol).toUpperCase())
                              : null;
                            const liveCmp = Number(liveMatch?.cmpPrice ?? c.cmpPrice ?? 0);
                            const sp = Number(c.suggestedPrice || 0);
                            const isSell = String(c.action || 'BUY').toUpperCase() === 'SELL';
                            const isFav = sp > 0 && liveCmp > 0 ? (isSell ? liveCmp <= sp : liveCmp >= sp) : true;
                            return (
                            <tr key={cIdx}>
                              <td className="py-1.5 font-bold flex items-center gap-1.5">
                                {c.symbol}
                                {isNew && <span className="px-1.5 py-0.2 rounded bg-emerald-500/15 text-emerald-600 text-[9px]">NEW</span>}
                                {!isNew && delta !== 0 && (
                                  <span className={`px-1.5 py-0.2 rounded text-[9px] ${delta > 0 ? 'bg-indigo-500/15 text-indigo-600' : 'bg-amber-500/15 text-amber-600'}`}>
                                    {delta > 0 ? `+${delta}%` : `${delta}%`}
                                  </span>
                                )}
                              </td>
                              <td className="py-1.5 font-mono">{c.weightPercent}%</td>
                              <td className="py-1.5 font-mono font-bold text-indigo-600">{qty > 0 ? qty : '-'}</td>
                              <td className="py-1.5 font-semibold">{c.action}</td>
                              <td className="py-1.5 font-mono">{c.suggestedPrice != null ? `₹${c.suggestedPrice}` : '-'}</td>
                              {vIdx === 0 && (
                                <td className="py-1.5 font-mono">
                                  {liveCmp > 0 ? (
                                    <span className={`inline-flex items-center gap-0.5 px-2 py-0.5 rounded-md font-bold ${
                                      sp <= 0 || liveCmp === sp
                                        ? 'bg-slate-100 dark:bg-white/10 text-slate-700 dark:text-slate-300'
                                        : isFav
                                        ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400'
                                        : 'bg-rose-500/15 text-rose-700 dark:text-rose-400'
                                    }`}>
                                      {sp > 0 && liveCmp !== sp && (liveCmp > sp ? '▲' : '▼')} ₹{liveCmp.toLocaleString('en-IN', { maximumFractionDigits: 2 })}
                                    </span>
                                  ) : '-'}
                                </td>
                              )}
                            </tr>
                          );})}
                          {removedSymbols.map((rc: any, rIdx: number) => (
                            <tr key={`rem-${rIdx}`} className="opacity-60">
                              <td className="py-1.5 font-bold line-through flex items-center gap-1.5">
                                {rc.symbol}
                                <span className="px-1.5 py-0.2 rounded bg-rose-500/15 text-rose-600 text-[9px] no-underline">EXIT</span>
                              </td>
                              <td className="py-1.5 font-mono">0%</td>
                              <td className="py-1.5 font-mono">0</td>
                              <td className="py-1.5 font-semibold">EXIT</td>
                              <td className="py-1.5">-</td>
                              {vIdx === 0 && <td className="py-1.5">-</td>}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                );})}
              </div>
            )}
          </div>
        </div>
      )}

      {subscribersModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-white/10 rounded-2xl w-full max-w-4xl max-h-[88vh] overflow-y-auto p-6 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-white/10 pb-3">
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                  <Users className="w-4 h-4 text-indigo-500" /> Subscribed Clients: {subscribersModal.basketName}
                </h3>
                <p className="text-xs text-slate-500">Clients with Paid purchase or Free-with-Plan access and their validity details.</p>
              </div>
              <div className="flex items-center gap-2">
                {subscribersModal.subscribers?.length > 0 && (
                  <button
                    type="button"
                    onClick={downloadSubscribersCsv}
                    className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1.5"
                  >
                    <Download className="w-3.5 h-3.5" /> Download CSV
                  </button>
                )}
                <button type="button" onClick={() => setSubscribersModal(null)} className="p-1 rounded-lg hover:bg-slate-100 dark:hover:bg-white/10"><X className="w-4 h-4" /></button>
              </div>
            </div>

            {subscribersModal.summary && (
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
                <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-white/5 border border-slate-200 dark:border-white/10">
                  <div className="text-[10px] font-bold uppercase text-slate-500">Total</div>
                  <div className="text-base font-extrabold text-slate-900 dark:text-white">{subscribersModal.summary.total}</div>
                </div>
                <div className="p-2.5 rounded-xl bg-emerald-500/10 border border-emerald-500/20">
                  <div className="text-[10px] font-bold uppercase text-emerald-600">Active</div>
                  <div className="text-base font-extrabold text-emerald-600">{subscribersModal.summary.active}</div>
                </div>
                <div className="p-2.5 rounded-xl bg-rose-500/10 border border-rose-500/20">
                  <div className="text-[10px] font-bold uppercase text-rose-600">Expired</div>
                  <div className="text-base font-extrabold text-rose-600">{subscribersModal.summary.expired}</div>
                </div>
                <div className="p-2.5 rounded-xl bg-indigo-500/10 border border-indigo-500/20">
                  <div className="text-[10px] font-bold uppercase text-indigo-600">Free (Plan)</div>
                  <div className="text-base font-extrabold text-indigo-600">{subscribersModal.summary.freePlanCount}</div>
                </div>
                <div className="p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/20">
                  <div className="text-[10px] font-bold uppercase text-amber-600">Paid Buy</div>
                  <div className="text-base font-extrabold text-amber-600">{subscribersModal.summary.paidCount}</div>
                </div>
              </div>
            )}

            {loadingSubscribers ? (
              <div className="py-12 flex justify-center"><Loader2 className="w-6 h-6 animate-spin text-indigo-500" /></div>
            ) : !subscribersModal.subscribers || subscribersModal.subscribers.length === 0 ? (
              <p className="text-xs text-slate-500 py-8 text-center">No clients have subscribed or unlocked this basket yet.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="text-[10px] text-slate-500 uppercase border-b border-slate-200 dark:border-white/10">
                      <th className="py-2">Client</th>
                      <th className="py-2">Access Type</th>
                      <th className="py-2">Start Date</th>
                      <th className="py-2">Valid Till</th>
                      <th className="py-2">Status</th>
                      <th className="py-2">Execution Mode</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200/70 dark:divide-white/5">
                    {subscribersModal.subscribers.map((s: any, idx: number) => (
                      <tr key={s.clientId || idx}>
                        <td className="py-2">
                          <div className="font-bold text-slate-900 dark:text-white">{s.clientName}</div>
                          <div className="text-[10px] text-slate-500">{s.email} · {s.mobile}</div>
                        </td>
                        <td className="py-2">
                          {s.source === 'PLAN' ? (
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-indigo-500/15 text-indigo-600">
                              Free ({s.planName || 'Plan'})
                            </span>
                          ) : (
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/15 text-amber-600">
                              Paid (₹{Number(s.amountPaid || 0).toLocaleString('en-IN')})
                            </span>
                          )}
                        </td>
                        <td className="py-2 text-slate-600 dark:text-slate-300">
                          {s.startDate ? new Date(s.startDate).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '-'}
                        </td>
                        <td className="py-2 font-semibold text-slate-800 dark:text-slate-200">
                          {s.endDate ? new Date(s.endDate).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '-'}
                        </td>
                        <td className="py-2">
                          <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${s.isActive ? 'bg-emerald-500/15 text-emerald-600' : 'bg-rose-500/15 text-rose-600'}`}>
                            {s.isActive ? 'ACTIVE' : 'EXPIRED'}
                          </span>
                        </td>
                        <td className="py-2">
                          {s.portfolioMode ? (
                            <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${s.portfolioMode === 'PAPER' ? 'bg-violet-500/15 text-violet-600' : 'bg-sky-500/15 text-sky-600'}`}>
                              {s.portfolioMode === 'PAPER' ? `PAPER (v${s.appliedVersion || 1})` : `DEMAT · ${s.dematBroker || 'MANUAL'}`}
                            </span>
                          ) : (
                            <span className="text-[11px] text-slate-400">Not Started</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {assignBasket && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-white/10 rounded-2xl w-full max-w-lg p-6 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-white/10 pb-3">
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                  <UserPlus className="w-4 h-4 text-emerald-500" /> Assign Paid Basket: {assignBasket.name}
                </h3>
                <p className="text-xs text-slate-500">Directly assign this standalone basket to a client.</p>
              </div>
              <button type="button" onClick={() => setAssignBasket(null)} className="p-1 rounded-lg hover:bg-slate-100 dark:hover:bg-white/10"><X className="w-4 h-4" /></button>
            </div>

            <form onSubmit={handleAssignSubmit} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold mb-1">Search &amp; Select Client *</label>
                <input
                  type="text"
                  placeholder="Search by name, email or mobile..."
                  value={assignSearch}
                  onChange={(e) => setAssignSearch(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-white/10 bg-transparent mb-2"
                />
                <select
                  required
                  value={assignForm.clientId}
                  onChange={(e) => setAssignForm({ ...assignForm, clientId: e.target.value })}
                  className="w-full px-3 py-2 text-sm rounded-xl border border-slate-300 dark:border-white/10 bg-white dark:bg-slate-900"
                >
                  <option value="">-- Select Client --</option>
                  {clientsList
                    .filter((c: any) => {
                      if (!assignSearch.trim()) return true;
                      const q = assignSearch.toLowerCase();
                      return (
                        (c.fullName || c.name || '').toLowerCase().includes(q) ||
                        (c.email || '').toLowerCase().includes(q) ||
                        (c.mobile || '').toLowerCase().includes(q)
                      );
                    })
                    .map((c: any) => (
                      <option key={c._id || c.id} value={c._id || c.id}>
                        {c.fullName || c.name || 'Client'} ({c.email || c.mobile})
                      </option>
                    ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold mb-1">Validity (Days)</label>
                  <input
                    type="number"
                    readOnly
                    disabled
                    value={Number(assignBasket.validityDays || 30)}
                    className="w-full px-3 py-2 text-sm rounded-xl border border-slate-200 dark:border-white/10 bg-slate-100 dark:bg-white/5 text-slate-500 cursor-not-allowed"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">Basket Price (₹)</label>
                  <input
                    type="number"
                    readOnly
                    disabled
                    value={Number(assignBasket.price || 0)}
                    className="w-full px-3 py-2 text-sm rounded-xl border border-slate-200 dark:border-white/10 bg-slate-100 dark:bg-white/5 text-slate-500 cursor-not-allowed"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3 items-end">
                <label className="flex items-center gap-2 px-3 py-2.5 rounded-xl border border-slate-300 dark:border-white/10 cursor-pointer text-xs font-bold">
                  <input
                    type="checkbox"
                    checked={assignForm.isFree}
                    onChange={(e) => setAssignForm({ ...assignForm, isFree: e.target.checked, discountAmount: e.target.checked ? Number(assignBasket.price || 0) : 0 })}
                  />
                  Free Assign (₹0)
                </label>
                <div>
                  <label className="block text-xs font-semibold mb-1">Discount Amount (₹)</label>
                  <input
                    type="number"
                    min={0}
                    max={Number(assignBasket.price || 0)}
                    disabled={assignForm.isFree}
                    value={assignForm.isFree ? Number(assignBasket.price || 0) : (assignForm.discountAmount ?? '')}
                    onChange={(e) => {
                      if (e.target.value === '') {
                        setAssignForm({ ...assignForm, discountAmount: '' as any });
                        return;
                      }
                      const maxD = Number(assignBasket.price || 0);
                      const val = Math.min(maxD, Math.max(0, Number(e.target.value || 0)));
                      setAssignForm({ ...assignForm, discountAmount: val });
                    }}
                    className="w-full px-3 py-2 text-sm rounded-xl border border-slate-300 dark:border-white/10 bg-transparent disabled:opacity-50"
                  />
                </div>
              </div>

              <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-between text-xs font-bold">
                <span className="text-slate-700 dark:text-slate-300">Final Payable Amount (for Payment History &amp; Invoice):</span>
                <span className="text-base text-emerald-600">
                  ₹{assignForm.isFree ? 0 : Math.max(0, Number(assignBasket.price || 0) - Number(assignForm.discountAmount || 0)).toLocaleString('en-IN')}
                </span>
              </div>

              <div>
                <label className="block text-xs font-semibold mb-1">Payment Reference (Optional)</label>
                <input
                  type="text"
                  placeholder="e.g. UPI / Manual / UTR"
                  value={assignForm.paymentRef}
                  onChange={(e) => setAssignForm({ ...assignForm, paymentRef: e.target.value })}
                  className="w-full px-3 py-2 text-sm rounded-xl border border-slate-300 dark:border-white/10 bg-transparent"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setAssignBasket(null)} className="px-4 py-2 rounded-xl border text-xs font-bold">Cancel</button>
                <button type="submit" disabled={assigning} className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold disabled:opacity-50">
                  {assigning ? 'Assigning...' : 'Assign Basket'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      {detailsBasketId && (() => {
        const db = baskets.find((x) => (x._id || x.id) === detailsBasketId);
        if (!db) return null;
        const {
          rows,
          minInv,
          totalInvested,
          totalCurrent,
          totalGainRs,
          gainPct: roundedWeightedGain
        } = computeAdminBasketGainStats(db.constituents || [], db.minInvestment || 0);

        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-white/10 rounded-2xl w-full max-w-4xl max-h-[90vh] overflow-y-auto p-6 space-y-5 shadow-2xl">
              <div className="flex items-center justify-between border-b border-slate-200 dark:border-white/10 pb-3">
                <div>
                  <h3 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                    <BarChart3 className="w-4 h-4 text-emerald-500" />
                    {db.name} — Live CMP &amp; Stock Gain Breakdown
                  </h3>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    v{db.currentVersion || 1} · Auto-updates every 15s · BUY/HOLD: (CMP - Suggested), SELL: (Suggested - CMP)
                  </p>
                </div>
                <button type="button" onClick={() => setDetailsBasketId(null)} className="p-1 rounded-lg hover:bg-slate-100 dark:hover:bg-white/10">
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="p-3 rounded-xl bg-slate-50 dark:bg-white/5 border border-slate-200/70 dark:border-white/10">
                  <div className="text-[10px] font-bold uppercase text-slate-500">Min Investment</div>
                  <div className="text-base font-extrabold text-slate-900 dark:text-white mt-0.5">₹{minInv.toLocaleString('en-IN')}</div>
                </div>
                <div className="p-3 rounded-xl bg-slate-50 dark:bg-white/5 border border-slate-200/70 dark:border-white/10">
                  <div className="text-[10px] font-bold uppercase text-slate-500">Est. Invested (Whole Qty)</div>
                  <div className="text-base font-extrabold text-slate-900 dark:text-white mt-0.5">₹{Math.round(totalInvested).toLocaleString('en-IN')}</div>
                </div>
                <div className="p-3 rounded-xl bg-slate-50 dark:bg-white/5 border border-slate-200/70 dark:border-white/10">
                  <div className="text-[10px] font-bold uppercase text-slate-500">Current Value</div>
                  <div className="text-base font-extrabold text-slate-900 dark:text-white mt-0.5">₹{Math.round(totalCurrent).toLocaleString('en-IN')}</div>
                </div>
                <div className="p-3 rounded-xl bg-slate-50 dark:bg-white/5 border border-slate-200/70 dark:border-white/10">
                  <div className="text-[10px] font-bold uppercase text-slate-500">Basket Gain</div>
                  <div className={`text-base font-extrabold mt-0.5 ${roundedWeightedGain >= 0 ? 'text-emerald-600' : 'text-rose-600'}`}>
                    {roundedWeightedGain > 0 ? `+${roundedWeightedGain}%` : `${roundedWeightedGain}%`}
                    <span className="text-xs font-bold ml-1.5">
                      ({totalGainRs >= 0 ? `+₹${Math.round(totalGainRs).toLocaleString('en-IN')}` : `-₹${Math.abs(Math.round(totalGainRs)).toLocaleString('en-IN')}`})
                    </span>
                  </div>
                </div>
              </div>

              <div className="overflow-x-auto border border-slate-200 dark:border-white/10 rounded-xl">
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-50 dark:bg-white/5 text-[10px] uppercase font-bold text-slate-500">
                    <tr>
                      <th className="px-3 py-2.5">Stock</th>
                      <th className="px-3 py-2.5 text-center">Action</th>
                      <th className="px-3 py-2.5 text-right">Weight</th>
                      <th className="px-3 py-2.5 text-right">Suggested</th>
                      <th className="px-3 py-2.5 text-right">Live CMP</th>
                      <th className="px-3 py-2.5 text-right">Qty</th>
                      <th className="px-3 py-2.5 text-right">Stock Return</th>
                      <th className="px-3 py-2.5 text-right">Gain (₹)</th>
                      <th className="px-3 py-2.5 text-right">Basket Impact</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                    {rows.map((r: any, i: number) => (
                      <tr key={i} className="hover:bg-slate-50/70 dark:hover:bg-white/5">
                        <td className="px-3 py-2.5">
                          <div className="font-bold text-slate-900 dark:text-white">{r.symbol}</div>
                          {r.companyName && <div className="text-[10px] text-slate-500 truncate max-w-[140px]">{r.companyName}</div>}
                        </td>
                        <td className="px-3 py-2.5 text-center">
                          <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                            r.action === 'BUY' ? 'bg-emerald-500/15 text-emerald-600' :
                            r.action === 'SELL' ? 'bg-rose-500/15 text-rose-600' :
                            'bg-amber-500/15 text-amber-600'
                          }`}>{r.action}</span>
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono font-semibold">{r.w}%</td>
                        <td className="px-3 py-2.5 text-right font-mono">
                          {r.sp > 0 ? `₹${r.sp.toLocaleString('en-IN', { maximumFractionDigits: 2 })}` : '-'}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono font-bold">
                          {r.cmp > 0 ? (
                            <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-xs font-extrabold ${
                              r.sp <= 0 || r.cmp === r.sp
                                ? 'bg-slate-100 dark:bg-white/10 text-slate-700 dark:text-slate-300'
                                : r.stockReturnPct >= 0
                                ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400'
                                : 'bg-rose-500/15 text-rose-700 dark:text-rose-400'
                            }`}>
                              {r.sp > 0 && r.cmp !== r.sp && (r.cmp > r.sp ? '▲' : '▼')} ₹{r.cmp.toLocaleString('en-IN', { maximumFractionDigits: 2 })}
                            </span>
                          ) : '-'}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono">{r.qty || '-'}</td>
                        <td className={`px-3 py-2.5 text-right font-mono font-bold ${r.stockReturnPct >= 0 ? 'text-emerald-600' : 'text-rose-600'}`}>
                          {r.sp > 0 && r.cmp > 0
                            ? `${r.stockReturnPct > 0 ? '+' : ''}${r.stockReturnPct.toFixed(2)}%`
                            : '-'}
                        </td>
                        <td className={`px-3 py-2.5 text-right font-mono font-bold ${r.gainRs >= 0 ? 'text-emerald-600' : 'text-rose-600'}`}>
                          {r.qty > 0
                            ? `${r.gainRs >= 0 ? '+' : '-'}₹${Math.abs(Math.round(r.gainRs)).toLocaleString('en-IN')}`
                            : '-'}
                        </td>
                        <td className={`px-3 py-2.5 text-right font-mono font-bold ${r.weightedContrib >= 0 ? 'text-emerald-600' : 'text-rose-600'}`}>
                          {r.sp > 0 && r.cmp > 0
                            ? `${r.weightedContrib > 0 ? '+' : ''}${r.weightedContrib.toFixed(2)}%`
                            : '-'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
}
