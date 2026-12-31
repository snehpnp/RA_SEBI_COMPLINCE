'use client';

import { useState, useEffect } from 'react';
import { Activity, ShieldCheck, CreditCard, RefreshCw, Bell, FileText, Download, Target, ChevronRight, Loader2, Clock, XCircle, AlertCircle, Newspaper, ExternalLink, TrendingUp, Lock, CheckCircle2, Send, Check, X, Smartphone, Sparkles, HelpCircle } from 'lucide-react';
import api from '../../services/api';
import { toast } from 'react-hot-toast';

export default function Dashboard({ 
  profile, 
  setActiveTab, 
  onTriggerOnboarding,
  onUnlockTrade,
  refreshTrigger
}: { 
  profile: any, 
  setActiveTab: (tab: string, planId?: string | null, planName?: string | null) => void, 
  onTriggerOnboarding?: () => void,
  onUnlockTrade?: (signal?: any) => void,
  refreshTrigger?: number
}) {
  const userName = profile?.name?.split(' ')[0] || 'User';
  const [topSignals, setTopSignals] = useState<any[]>([]);
  const [topReports, setTopReports] = useState<any[]>([]);
  const [topActivity, setTopActivity] = useState<any[]>([]);
  const [activeSub, setActiveSub] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [newsData, setNewsData] = useState<any[]>([]);
  const [newsLoading, setNewsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [lastUpdated, setLastUpdated] = useState<string>('');

  // Telegram Integration State
  const [localProfile, setLocalProfile] = useState<any>(profile);

  useEffect(() => {
    if (profile) {
      setLocalProfile(profile);
    }
  }, [profile]);

  const isTenantTelegramEnabled = Boolean(
    localProfile?.tenant?.telegramTradeEnabled === true ||
    localProfile?.user?.tenant?.telegramTradeEnabled === true
  );
  const botUsername = localProfile?.user?.tenant?.telegramBotUsername || localProfile?.tenant?.telegramBotUsername || '';
  const cleanBotUsername = (botUsername || '').replace(/^@/, '').trim();
  const isBotConfigured = Boolean(cleanBotUsername);
  const clientId = String(localProfile?.id || localProfile?._id || '');
  const telegramDeepLink = isBotConfigured ? `https://t.me/${cleanBotUsername}?start=link_${clientId}` : '#';

  // Telegram Eligibility & Join Rule Check
  const hasActivePlan = Boolean(
    activeSub ||
    localProfile?.subscriptions?.some(
      (s: any) => s.status === 'ACTIVE' && (!s.endDate || new Date(s.endDate).getTime() >= Date.now())
    )
  );

  const isKraVerified = Boolean(localProfile?.kraVerified === true || localProfile?.kycStatus === 'VERIFIED' || localProfile?.kycStatus === 'APPROVED');
  const isAgreementSigned = localProfile?.agreements?.some(
    (a: any) => a.status === 'SIGNED' || a.status === 'ACTIVE'
  ) || !!localProfile?.agreementSigned;
  const isFullyVerified = isKraVerified && isAgreementSigned;

  const telegramJoinRule = localProfile?.user?.tenant?.telegramJoinRule || localProfile?.tenant?.telegramJoinRule || 'ACTIVE_PLAN_ONLY';
  const isKycRuleSatisfied = (telegramJoinRule === 'ACTIVE_PLAN_ONLY' || telegramJoinRule === 'ALL') || isFullyVerified;
  const canConnectTelegram = hasActivePlan && isKycRuleSatisfied;

  // Silent profile check on window focus and polling to auto-detect Telegram connection on return
  const checkTelegramStatus = async (showToastOnConnect = true) => {
    try {
      const res = await api.getClientProfile();
      if (res?.success && res.data) {
        const updated = res.data;
        if (updated.telegramChatId && !localProfile?.telegramChatId && showToastOnConnect) {
          toast.success(`🎉 Telegram connected successfully (@${updated.telegramUsername || 'Linked'})!`, { duration: 6000 });
        }
        setLocalProfile(updated);
      }
    } catch {
      // background silent check
    }
  };

  useEffect(() => {
    if (!isTenantTelegramEnabled) return;
    // When client returns to window/tab after opening Telegram
    const handleFocus = () => {
      checkTelegramStatus(true);
    };
    window.addEventListener('focus', handleFocus);

    // Auto-poll every 4 seconds if not yet connected and bot is configured
    let pollInterval: any = null;
    if (!localProfile?.telegramChatId && isBotConfigured) {
      pollInterval = setInterval(() => {
        checkTelegramStatus(true);
      }, 4000);
    }

    return () => {
      window.removeEventListener('focus', handleFocus);
      if (pollInterval) clearInterval(pollInterval);
    };
  }, [localProfile?.telegramChatId, isBotConfigured, isTenantTelegramEnabled]);

  const handleTelegramCardClick = () => {
    // If already connected, no action (link is permanent, button is not clickable again)
    if (localProfile?.telegramChatId && localProfile?.isTelegramTradeEnabled !== false) {
      return;
    }

    // 1. Mandatory check: Must have an active paid subscription plan
    if (!hasActivePlan) {
      toast.error('Active Plan Required: Please purchase a subscription plan to connect Telegram trade alerts.');
      setActiveTab('subscriptions');
      return;
    }

    // 2. If join rule requires KYC & Agreement, redirect them to KYC center
    if (!isKycRuleSatisfied) {
      toast.error('SEBI Compliance Alert: Please complete DigiLocker KYC and Service Agreement first.');
      setActiveTab('kyc');
      return;
    }

    // 3. If bot is not configured yet, notify user without opening any form
    if (!isBotConfigured) {
      toast.error('Telegram Bot is not configured by the administrator yet.');
      return;
    }

    // Direct 1-Click Redirect to Telegram Bot!
    window.open(telegramDeepLink, '_blank');
  };


  const fetchDashboardData = async (showLoading = false) => {
    if (showLoading) setLoading(true);
    try {
      const [sigRes, repRes, notifRes, subRes] = await Promise.all([
        api.getSignals().catch(() => ({ success: false, data: [] })),
        api.listResearch().catch(() => ({ success: false, data: [] })),
        api.getClientNotifications().catch(() => ({ success: false, data: [] })),
        api.getClientSubscriptions().catch(() => ({ success: false, data: [] }))
      ]);
      
      if (sigRes.success && sigRes.data) {
        setTopSignals(sigRes.data.filter((s: any) => s.status === 'OPEN' || s.status === 'open').slice(0, 3));
      }

      // Combine research reports strictly for active unlocked trades or published during active subscription
      const signalReports = (sigRes?.success && Array.isArray(sigRes.data))
        ? sigRes.data
            .filter((s: any) => !s.isLocked && s.reportUrl)
            .map((s: any) => ({
              id: s.id || s._id,
              title: `${s.stock?.symbol || s.symbol || s.stockName || 'Research Report'} ${s.callType ? `• ${s.callType}` : ''}`,
              symbol: s.stock?.symbol || s.symbol || 'STOCK',
              segment: s.segment || 'CASH',
              callType: s.callType || 'BUY',
              reportUrl: s.reportUrl,
              createdAt: s.createdAt,
              type: 'SIGNAL_REPORT'
            }))
        : [];

      // Only show standalone reports published after the client's subscription start date
      const standaloneReports = (repRes?.success && Array.isArray(repRes.data))
        ? repRes.data
            .filter((r: any) => {
              if (subRes?.data?.length > 0) {
                const earliestStart = Math.min(...subRes.data.map((s: any) => new Date(s.startDate || 0).getTime()));
                return new Date(r.createdAt || 0).getTime() >= earliestStart;
              }
              return false;
            })
            .map((r: any) => ({
              id: r.id || r._id,
              title: r.title,
              symbol: r.symbol || r.category || 'RESEARCH',
              segment: r.segment || 'RESEARCH',
              reportUrl: r.fileUrl || r.pdfUrl || r.reportUrl,
              createdAt: r.createdAt,
              type: 'ARTICLE'
            }))
        : [];

      const combinedReports = [...signalReports, ...standaloneReports].sort(
        (a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime()
      );

      setTopReports(combinedReports.slice(0, 3));
      if (notifRes.success && notifRes.data) {
        setTopActivity(notifRes.data.slice(0, 4));
      }
      if (subRes.success && subRes.data) {
        const now = new Date();
        const active = subRes.data
          .filter((s: any) => s.status === 'ACTIVE' && (!s.endDate || new Date(s.endDate) > now))
          .sort((a: any, b: any) => new Date(b.endDate || 0).getTime() - new Date(a.endDate || 0).getTime())[0];
        setActiveSub(active || null);
      }
    } catch (err) {
      console.error('Error fetching dashboard data', err);
    } finally {
      if (showLoading) setLoading(false);
    }
  };

  useEffect(() => {
    fetchDashboardData(true);
    // Auto-poll dashboard data every 8 seconds so new signals/reports show up in real-time without reload
    const interval = setInterval(() => {
      fetchDashboardData(false);
    }, 8000);
    return () => clearInterval(interval);
  }, [refreshTrigger]);

  const fetchNewsData = async (manual = false) => {
    if (manual) setIsRefreshing(true);
    try {
      const res = await api.getNewsFeed();
      if (res.success && Array.isArray(res.data)) {
        setNewsData(res.data);
        setLastUpdated(new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: true }));
      }
    } catch (err) {
      console.error('Error fetching news feed', err);
    } finally {
      setNewsLoading(false);
      if (manual) {
        setTimeout(() => setIsRefreshing(false), 500);
      }
    }
  };

  useEffect(() => {
    fetchNewsData();
    
    // Auto-refresh every 5 minutes
    const intervalId = setInterval(() => {
      fetchNewsData(false);
    }, 5 * 60 * 1000);
    
    return () => clearInterval(intervalId);
  }, []);

  // Derive KYC status display from verified state
  const kycStatus: string = localProfile?.status || profile?.status || 'PENDING_ONBOARDING';

  const getKycDisplay = () => {
    if (isKraVerified && isAgreementSigned) return { label: 'Fully Verified', color: 'text-premium-success', bg: 'bg-premium-success/20', Icon: ShieldCheck };
    if (kycStatus === 'KYC_FAILED') return { label: 'KYC Failed', color: 'text-premium-danger', bg: 'bg-premium-danger/20', Icon: XCircle };
    if (isKraVerified && !isAgreementSigned) return { label: 'Agreement Pending', color: 'text-premium-warning', bg: 'bg-premium-warning/20', Icon: AlertCircle };
    if (kycStatus === 'KYC_PENDING') return { label: 'KYC Pending', color: 'text-premium-warning', bg: 'bg-premium-warning/20', Icon: Clock };
    return { label: 'KYC Required', color: 'text-amber-500', bg: 'bg-amber-500/20', Icon: AlertCircle };
  };
  const kyc = getKycDisplay();

  const getGreeting = () => {
    const hour = new Date().getHours();
    if (hour < 12) return 'Good Morning';
    if (hour < 17) return 'Good Afternoon';
    return 'Good Evening';
  };

  return (
    <div className="space-y-6 font-sans text-premium-text animate-in fade-in duration-500">
      
      {/* Greeting & Quick Stats */}
      <div className="flex flex-col md:flex-row justify-between items-start md:items-end gap-4">
        <div>
          <h1 className="text-2xl font-bold text-premium-text">{getGreeting()}, {userName} 👋</h1>
          <p className="text-premium-text/60 text-sm mt-1">Here is what's happening with your account today.</p>
        </div>
        <div className="flex gap-3">
          <button onClick={() => setActiveTab('subscriptions')} className="bg-premium-primary hover:bg-premium-primary/90 text-white px-4 py-2 rounded-xl text-sm font-medium transition-colors">
            Buy Plan
          </button>
          <button onClick={() => setActiveTab('support')} className="bg-premium-cards border border-premium-border hover:bg-premium-border text-premium-text px-4 py-2 rounded-xl text-sm font-medium transition-colors">
            Raise Ticket
          </button>
        </div>
      </div>

      <div className={`grid grid-cols-1 ${isTenantTelegramEnabled ? 'md:grid-cols-3' : 'md:grid-cols-2'} gap-6`}>
        {/* Card 1: KYC Status */}
        <div
          className="bg-premium-cards border border-premium-border p-6 rounded-3xl flex items-center gap-4 cursor-pointer hover:border-premium-primary/40 transition-colors"
          onClick={() => setActiveTab('kyc')}
        >
          <div className={`w-12 h-12 rounded-full ${kyc.bg} flex items-center justify-center flex-shrink-0`}>
            <kyc.Icon className={`w-6 h-6 ${kyc.color}`} />
          </div>
          <div>
            <p className="text-sm text-premium-text/60">KYC Status</p>
            <p className={`text-lg font-bold ${kyc.color}`}>{kyc.label}</p>
          </div>
        </div>
        
        {/* Card 2: Subscription */}
        <div
          className="bg-premium-cards border border-premium-border p-6 rounded-3xl flex items-center gap-4 cursor-pointer hover:border-premium-primary/40 transition-colors"
          onClick={() => setActiveTab('subscriptions')}
        >
          <div className="w-12 h-12 rounded-full bg-premium-primary/20 flex items-center justify-center flex-shrink-0">
            <CreditCard className="w-6 h-6 text-premium-primary" />
          </div>
          <div>
            <p className="text-sm text-premium-text/60">Subscription</p>
            {activeSub ? (
              <>
                <p className="text-lg font-bold text-premium-text truncate max-w-[160px]">{activeSub.plan?.name || 'Active Plan'}</p>
                <p className="text-xs text-premium-text/40 mt-0.5">
                  Expires: {new Date(activeSub.endDate).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}
                </p>
              </>
            ) : (
              <p className="text-lg font-bold text-premium-text/40">No Active Plan</p>
            )}
          </div>
        </div>

        {/* Card 3: Telegram Trade Alerts (Shown only if Admin enabled Telegram Trade Delivery) */}
        {isTenantTelegramEnabled && (
          <div
            className={`bg-premium-cards border p-6 rounded-3xl flex items-center justify-between gap-4 transition-all ${
              localProfile?.telegramChatId && localProfile?.isTelegramTradeEnabled !== false
                ? 'border-sky-500/40 bg-gradient-to-br from-sky-500/[0.07] to-transparent shadow-sm cursor-default'
                : !hasActivePlan
                  ? 'border-amber-500/30 hover:border-amber-500/60 bg-gradient-to-br from-amber-500/[0.04] to-transparent cursor-pointer'
                  : !isKycRuleSatisfied
                    ? 'border-amber-500/30 hover:border-amber-500/60 bg-gradient-to-br from-amber-500/[0.04] to-transparent cursor-pointer'
                    : !isBotConfigured
                      ? 'border-slate-800 bg-gradient-to-br from-slate-800/40 to-transparent cursor-not-allowed opacity-75'
                      : 'border-premium-border hover:border-sky-500/60 bg-gradient-to-br from-sky-500/[0.05] to-transparent cursor-pointer shadow-sm hover:shadow-sky-500/10'
            }`}
            onClick={handleTelegramCardClick}
          >
            <div className="flex items-center gap-4 min-w-0">
              <div className={`w-12 h-12 rounded-full flex items-center justify-center flex-shrink-0 ${
                localProfile?.telegramChatId && localProfile?.isTelegramTradeEnabled !== false
                  ? 'bg-sky-500/20 text-sky-400 ring-2 ring-sky-500/30'
                  : !hasActivePlan
                    ? 'bg-amber-500/10 text-amber-400 border border-amber-500/30'
                    : !isKycRuleSatisfied
                      ? 'bg-amber-500/10 text-amber-400 border border-amber-500/30'
                      : !isBotConfigured
                        ? 'bg-slate-800 text-slate-400 border border-slate-700'
                        : 'bg-slate-800 text-sky-400 border border-sky-500/20'
              }`}>
                <Send className="w-6 h-6 transform -translate-x-0.5 translate-y-0.5" />
              </div>
              <div className="min-w-0">
                <p className="text-sm text-premium-text/60">Telegram Alerts</p>
                {localProfile?.telegramChatId && localProfile?.isTelegramTradeEnabled !== false ? (
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-lg font-bold text-sky-400">Connected</span>
                      <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                    </div>
                    <p className="text-xs text-slate-300 font-mono truncate max-w-[150px] mt-0.5">
                      {localProfile.telegramUsername ? `@${localProfile.telegramUsername}` : `ID: ${localProfile.telegramChatId}`}
                    </p>
                  </div>
                ) : !hasActivePlan ? (
                  <div>
                    <div className="flex items-center gap-1.5">
                      <span className="text-lg font-bold text-amber-400">Plan Required</span>
                    </div>
                    <p className="text-xs text-sky-400 hover:underline font-medium mt-0.5 flex items-center gap-1">
                      Buy Plan to Connect ⚡
                    </p>
                  </div>
                ) : !isKycRuleSatisfied ? (
                  <div>
                    <div className="flex items-center gap-1.5">
                      <span className="text-lg font-bold text-amber-400">KYC Required</span>
                    </div>
                    <p className="text-xs text-amber-400/90 font-medium mt-0.5 flex items-center gap-1">
                      Complete KYC to Join ⚡
                    </p>
                  </div>
                ) : !isBotConfigured ? (
                  <div>
                    <div className="flex items-center gap-1.5">
                      <span className="text-lg font-bold text-slate-400">Setup Pending</span>
                    </div>
                    <p className="text-xs text-amber-400/80 font-medium mt-0.5">
                      Bot setup pending by admin
                    </p>
                  </div>
                ) : (
                  <div>
                    <div className="flex items-center gap-1.5">
                      <span className="text-lg font-bold text-sky-400">Not Linked</span>
                    </div>
                    <p className="text-xs text-sky-400 hover:text-sky-300 font-semibold mt-0.5 flex items-center gap-1">
                      Connect Telegram Bot ⚡
                    </p>
                  </div>
                )}
              </div>
            </div>
            {localProfile?.telegramChatId && localProfile?.isTelegramTradeEnabled !== false ? (
              <span className="text-[10px] bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 px-2.5 py-1 rounded-full font-bold flex-shrink-0">
                ACTIVE
              </span>
            ) : (
              <ChevronRight className="w-5 h-5 text-premium-text/40 flex-shrink-0" />
            )}
          </div>
        )}
      </div>



      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        
        {/* Today's Market Signals */}
        <div className="lg:col-span-2 bg-premium-cards border border-premium-border rounded-3xl p-6">
          <div className="flex justify-between items-center mb-6">
            <h2 className="text-lg font-semibold flex items-center gap-2">
              <TrendingUp className="w-5 h-5 text-premium-primary" /> Today's Signals
            </h2>
            <button onClick={() => setActiveTab('signals')} className="text-sm text-premium-primary hover:underline flex items-center">
              View All <ChevronRight className="w-4 h-4 ml-1" />
            </button>
          </div>
          
          <div className="space-y-4">
            {activeSub && !(isKraVerified && isAgreementSigned) ? (
              <div className="p-6 bg-amber-500/10 border border-amber-500/20 rounded-2xl text-center space-y-2">
                <AlertCircle className="w-8 h-8 text-amber-500 mx-auto" />
                <h3 className="font-bold text-sm text-amber-500">Live Signals Locked (SEBI Compliance)</h3>
                <p className="text-xs text-premium-text/70 max-w-sm mx-auto">
                  Your service plan is active, but SEBI mandates completing DigiLocker KYC and eSigning the Service Agreement before receiving live signals.
                </p>
                <button
                  onClick={() => setActiveTab('kyc')}
                  className="mt-2 bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold px-4 py-2 rounded-xl text-xs transition-colors inline-flex items-center gap-1.5"
                >
                  Complete KYC &amp; Agreement <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            ) : loading ? (
              <div className="flex justify-center p-4"><Loader2 className="w-6 h-6 animate-spin text-premium-primary" /></div>
            ) : topSignals.length === 0 ? (
              <p className="text-sm text-premium-text/40">No active signals.</p>
            ) : (
              topSignals.map((signal, i) => {
                const isLocked = Boolean(signal.isLocked);
                const isBuy = (signal.callType || signal.recommendation) === 'BUY';
                return (
                  <div
                    key={signal.id || i}
                    onClick={() => {
                      if (isLocked) {
                        if (onUnlockTrade) onUnlockTrade(signal);
                        else setActiveTab('subscriptions', signal.planId, signal.planName);
                      } else {
                        setActiveTab('signals');
                      }
                    }}
                    className={`p-4 bg-premium-bg border ${
                      isLocked 
                        ? 'border-amber-500/40 hover:border-amber-500/80 shadow-sm shadow-amber-500/5' 
                        : 'border-premium-border hover:border-premium-primary/50'
                    } rounded-2xl flex flex-col md:flex-row justify-between items-start md:items-center gap-4 transition-colors cursor-pointer group`}
                  >
                    <div>
                      <div className="flex items-center gap-2 mb-2 flex-wrap">
                        <span className={`px-2.5 py-0.5 text-xs font-bold rounded-lg uppercase ${
                          isBuy ? 'bg-premium-success/20 text-premium-success' : 'bg-premium-danger/20 text-premium-danger'
                        }`}>
                          {signal.callType || signal.recommendation || 'TRADE'}
                        </span>
                        {isLocked && (
                          <span className="px-2 py-0.5 rounded-md text-[10px] font-bold uppercase bg-amber-500/20 text-amber-500 flex items-center gap-1">
                            <Lock className="w-3 h-3" /> Locked Trade
                          </span>
                        )}
                        {isLocked && signal.planName && (
                          <span className="px-2 py-0.5 rounded-md text-[10px] font-bold uppercase bg-premium-primary/15 text-premium-primary">
                            {(signal.planName || '').replace(/advisory/gi, 'Service')}
                          </span>
                        )}
                        <span className="font-bold text-lg">{signal.symbol}</span>
                      </div>
                      <div className="flex flex-wrap gap-4 text-sm text-premium-text/60">
                        {signal.entryPrice && !isLocked && (
                          <span className="flex items-center gap-1 font-medium text-premium-text/80">
                            Entry: ₹{signal.entryPrice}
                          </span>
                        )}
                        <span className="flex items-center gap-1">
                          <Target className="w-4 h-4 text-premium-primary" /> Target 1: {isLocked ? '₹••••' : (signal.target1 ? `₹${signal.target1}` : 'N/A')}
                        </span>
                        <span className="flex items-center gap-1">
                          <Target className="w-4 h-4 text-premium-primary" /> Target 2: {isLocked ? '₹••••' : (signal.target2 ? `₹${signal.target2}` : 'N/A')}
                        </span>
                        <span className="flex items-center gap-1 text-premium-danger font-semibold">
                          SL: {isLocked ? '₹••••' : (signal.stoploss || signal.stopLoss ? `₹${signal.stoploss || signal.stopLoss}` : 'N/A')}
                        </span>
                      </div>
                    </div>
                    <div className="text-right flex flex-col items-end shrink-0">
                      {isLocked ? (
                        <span className="px-3 py-1.5 bg-gradient-to-r from-amber-500 to-orange-500 group-hover:from-amber-400 group-hover:to-orange-400 text-slate-950 font-black rounded-xl text-xs flex items-center gap-1.5 shadow-md shadow-amber-500/10">
                          <Lock className="w-3.5 h-3.5" /> Unlock Signal
                        </span>
                      ) : (
                        <span className="px-2.5 py-1 rounded-lg text-[10px] font-bold uppercase bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20 flex items-center gap-1">
                          <CheckCircle2 className="w-3 h-3" /> Active
                        </span>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* Market News (RSS Feeds) */}
        <div className="bg-premium-cards border border-premium-border rounded-3xl p-6 flex flex-col justify-between">
          <div>
            <div className="flex justify-between items-center mb-5">
              <div className="flex items-center gap-2">
                <Newspaper className="w-5 h-5 text-premium-primary" />
                <h2 className="text-lg font-bold text-premium-text">Market News</h2>
                <div className="flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-emerald-500/10 border border-emerald-500/20 text-emerald-500 text-[11px] font-semibold">
                  <span className="relative flex h-2 w-2">
                    <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
                    <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500"></span>
                  </span>
                  LIVE
                </div>
              </div>
              <div className="flex items-center gap-2">
                {lastUpdated && (
                  <span className="text-[11px] text-premium-text/40 hidden sm:inline">{lastUpdated}</span>
                )}
                <button
                  onClick={() => fetchNewsData(true)}
                  disabled={isRefreshing}
                  title="Refresh market news"
                  className="p-1.5 rounded-lg hover:bg-premium-bg text-premium-text/60 hover:text-premium-primary transition-colors disabled:opacity-50"
                >
                  <RefreshCw className={`w-4 h-4 ${isRefreshing ? 'animate-spin text-premium-primary' : ''}`} />
                </button>
              </div>
            </div>

            <div className="space-y-2.5 max-h-[360px] overflow-y-auto pr-1">
              {newsLoading ? (
                <div className="flex flex-col items-center justify-center py-12 gap-2">
                  <Loader2 className="w-6 h-6 animate-spin text-premium-primary" />
                  <span className="text-xs text-premium-text/40">Fetching market news...</span>
                </div>
              ) : newsData.length > 0 ? (
                newsData.slice(0, 7).map((item, i) => (
                  <a
                    key={i}
                    href={item.link}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="group block p-3 bg-premium-bg/60 hover:bg-premium-bg border border-premium-border/80 hover:border-premium-primary/40 rounded-2xl transition-all duration-200"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <h3 className="text-xs font-medium text-premium-text group-hover:text-premium-primary line-clamp-2 leading-relaxed transition-colors">
                        {item.title}
                      </h3>
                      <ExternalLink className="w-3.5 h-3.5 text-premium-text/30 group-hover:text-premium-primary flex-shrink-0 mt-0.5 transition-colors" />
                    </div>
                    <div className="flex items-center gap-2 mt-2 text-[11px] text-premium-text/40">
                      <span className="px-1.5 py-0.5 rounded-md font-semibold bg-premium-cards border border-premium-border text-premium-primary text-[10px]">
                        {item.source || 'News'}
                      </span>
                      {item.timeAgo && (
                        <span className="flex items-center gap-1">
                          <Clock className="w-3 h-3" />
                          {item.timeAgo}
                        </span>
                      )}
                    </div>
                  </a>
                ))
              ) : (
                <div className="text-center py-8">
                  <Newspaper className="w-8 h-8 text-premium-text/20 mx-auto mb-2" />
                  <p className="text-sm text-premium-text/40">Market news unavailable.</p>
                  <button onClick={() => fetchNewsData(true)} className="mt-2 text-xs text-premium-primary hover:underline">
                    Try Reconnecting
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Latest Research Reports */}
        <div className="lg:col-span-2 bg-premium-cards border border-premium-border rounded-3xl p-6">
          <div className="flex justify-between items-center mb-6">
            <h2 className="text-lg font-semibold flex items-center gap-2">
              <FileText className="w-5 h-5 text-premium-primary" /> Latest Research
            </h2>
            <button onClick={() => setActiveTab('research')} className="text-sm text-premium-primary hover:underline flex items-center">
              View All <ChevronRight className="w-4 h-4 ml-1" />
            </button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {activeSub && !(isKraVerified && isAgreementSigned) ? (
              <div className="col-span-3 p-6 bg-amber-500/10 border border-amber-500/20 rounded-2xl text-center space-y-2">
                <AlertCircle className="w-8 h-8 text-amber-500 mx-auto" />
                <h3 className="font-bold text-sm text-amber-500">Research Reports Locked (SEBI Compliance)</h3>
                <p className="text-xs text-premium-text/70 max-w-sm mx-auto">
                  Complete DigiLocker KYC and Service Agreement to access detailed technical and fundamental research reports.
                </p>
                <button
                  onClick={() => setActiveTab('kyc')}
                  className="mt-2 bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold px-4 py-2 rounded-xl text-xs transition-colors inline-flex items-center gap-1.5"
                >
                  Go to KYC Center <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            ) : loading ? (
              <div className="col-span-3 flex justify-center p-4"><Loader2 className="w-6 h-6 animate-spin text-premium-primary" /></div>
            ) : topReports.length === 0 ? (
              <p className="col-span-3 text-sm text-premium-text/40">No recent reports.</p>
            ) : (
              topReports.map((r, i) => (
                <div 
                  key={i} 
                  onClick={() => setActiveTab('research')} 
                  className="bg-premium-bg border border-premium-border p-4 rounded-2xl hover:border-premium-primary/50 transition-all duration-300 group cursor-pointer flex flex-col justify-between"
                >
                  <div>
                    <div className="flex justify-between items-start mb-3">
                      <div className="w-9 h-9 rounded-xl bg-premium-primary/10 flex items-center justify-center text-premium-primary group-hover:scale-105 transition-transform">
                        <FileText className="w-4 h-4" />
                      </div>
                      {r.segment && (
                        <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-premium-cards border border-premium-border text-premium-text/70 uppercase">
                          {r.segment}
                        </span>
                      )}
                    </div>
                    <h3 className="font-semibold text-sm mb-1 text-premium-text group-hover:text-premium-primary transition-colors line-clamp-2">
                      {r.title}
                    </h3>
                    <p className="text-xs text-premium-text/50 mb-3">
                      {new Date(r.createdAt || Date.now()).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}
                    </p>
                  </div>
                  
                  {r.reportUrl ? (
                    <a
                      href={api.getDownloadUrl(r.reportUrl)}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={(e) => e.stopPropagation()}
                      className="inline-flex items-center gap-1.5 text-xs text-premium-primary hover:text-white bg-premium-primary/10 hover:bg-premium-primary px-3 py-1.5 rounded-lg font-bold transition-all w-fit mt-2"
                    >
                      <Download className="w-3.5 h-3.5" /> Download PDF
                    </a>
                  ) : (
                    <span className="text-xs text-premium-primary font-semibold flex items-center gap-1 mt-2">
                      View Report <ChevronRight className="w-3 h-3" />
                    </span>
                  )}
                </div>
              ))
            )}
          </div>
        </div>

        {/* Notifications & Activity */}
        <div className="bg-premium-cards border border-premium-border rounded-3xl p-6">
          <div className="flex justify-between items-center mb-6">
            <h2 className="text-lg font-semibold flex items-center gap-2">
              <Bell className="w-5 h-5 text-premium-primary" /> Recent Activity
            </h2>
          </div>
          <div className="space-y-5">
            {loading ? (
              <div className="flex justify-center p-4"><Loader2 className="w-6 h-6 animate-spin text-premium-primary" /></div>
            ) : topActivity.length === 0 ? (
              <p className="text-sm text-premium-text/40">No recent activity.</p>
            ) : (
              topActivity.map((act, i) => (
                <ActivityItem key={i} text={act.title} time={new Date(act.createdAt || Date.now()).toLocaleDateString()} type={act.type || 'report'} />
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

// Helpers
function UserIconProgress({ percentage }: { percentage: number }) {
  return (
    <div className="relative w-full h-full flex items-center justify-center">
       <svg className="w-full h-full transform -rotate-90">
         <circle cx="24" cy="24" r="20" stroke="currentColor" strokeWidth="4" fill="transparent" className="text-premium-warning/20" />
         <circle cx="24" cy="24" r="20" stroke="currentColor" strokeWidth="4" fill="transparent" strokeDasharray="125" strokeDashoffset={125 - (125 * percentage) / 100} className="text-premium-warning" />
       </svg>
       <span className="absolute text-[10px] font-bold text-premium-warning">{percentage}%</span>
    </div>
   );
}

function ReportCard({ title, date, icon: Icon }: { title: string, date: string, icon: any }) {
  return (
    <div className="bg-premium-bg border border-premium-border p-4 rounded-2xl hover:border-premium-primary/50 transition-colors group cursor-pointer">
      <Icon className="w-6 h-6 text-premium-text/50 group-hover:text-premium-primary mb-3 transition-colors" />
      <h3 className="font-semibold text-sm mb-1">{title}</h3>
      <p className="text-xs text-premium-text/50 mb-3">{date}</p>
      <div className="flex items-center gap-1 text-xs text-premium-primary font-medium">
        <Download className="w-3 h-3" /> Download PDF
      </div>
    </div>
  );
}

function ActivityItem({ text, time, type }: { text: string, time: string, type: 'signal'|'report'|'payment' }) {
  const getIcon = () => {
    if (type === 'signal') return <Target className="w-4 h-4 text-premium-success" />;
    if (type === 'report') return <FileText className="w-4 h-4 text-premium-primary" />;
    return <CreditCard className="w-4 h-4 text-premium-warning" />;
  };
  
  return (
    <div className="flex gap-3">
      <div className="mt-0.5">{getIcon()}</div>
      <div>
        <p className="text-sm font-medium">{text}</p>
        <p className="text-xs text-premium-text/50">{time}</p>
      </div>
    </div>
  );
}
