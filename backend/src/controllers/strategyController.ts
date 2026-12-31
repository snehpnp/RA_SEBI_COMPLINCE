import { Response } from 'express';
import { AuthenticatedRequest } from '../middlewares/auth';
import dynamicDb, { Strategy, StrategySubscription } from '../config/db';
import { getLiveCmpMap } from '../services/marketPriceService';
import { getFnoMeta, getFnoStockList } from '../services/fnoMetaService';

function sanitizeLegs(rawLegs: any[]): { legs: any[]; error: string | null } {
  if (!Array.isArray(rawLegs) || rawLegs.length === 0) {
    return { legs: [], error: 'At least one Future or Option leg is required.' };
  }

  const sanitized: any[] = [];
  for (let i = 0; i < rawLegs.length; i++) {
    const l = rawLegs[i] || {};
    const segment = String(l.segment || '').toUpperCase() === 'FUTURE' ? 'FUTURE' : 'OPTION';
    const callType = String(l.callType || '').toUpperCase() === 'SELL' ? 'SELL' : 'BUY';
    const expiry = String(l.expiry || '').trim();
    const lots = Number(l.lots || 0);
    const lotSize = Math.max(1, Number(l.lotSize || 1));
    const entryPrice = Number(l.entryPrice ?? 0);

    if (!expiry) return { legs: [], error: `Leg #${i + 1}: Expiry date is required.` };
    if (!Number.isFinite(lots) || lots < 1) return { legs: [], error: `Leg #${i + 1}: Lots must be at least 1.` };
    if (!Number.isFinite(entryPrice) || entryPrice < 0) return { legs: [], error: `Leg #${i + 1}: Valid entry price is required.` };

    let optionType: 'CE' | 'PE' | null = null;
    let strikePrice: number | null = null;
    if (segment === 'OPTION') {
      const ot = String(l.optionType || '').toUpperCase();
      if (ot !== 'CE' && ot !== 'PE' && ot !== 'CALL' && ot !== 'PUT') {
        return { legs: [], error: `Leg #${i + 1}: Option Type (CALL/PUT) is required.` };
      }
      optionType = ot === 'CALL' || ot === 'CE' ? 'CE' : 'PE';
      const sp = Number(l.strikePrice);
      if (!Number.isFinite(sp) || sp <= 0) {
        return { legs: [], error: `Leg #${i + 1}: Valid Strike Price is required for Option leg.` };
      }
      strikePrice = sp;
    }

    const cmpPrice = l.cmpPrice !== undefined && l.cmpPrice !== null && l.cmpPrice !== '' ? Number(l.cmpPrice) : null;
    const exitPrice = l.exitPrice !== undefined && l.exitPrice !== null && l.exitPrice !== '' ? Number(l.exitPrice) : null;

    sanitized.push({
      segment,
      callType,
      expiry,
      optionType,
      strikePrice,
      lots,
      lotSize,
      entryPrice,
      cmpPrice,
      exitPrice
    });
  }
  return { legs: sanitized, error: null };
}

function computeStrategyPnl(legs: any[], requiredMargin: number) {
  let totalPnl = 0;
  for (const l of legs || []) {
    const dir = String(l.callType || 'BUY').toUpperCase() === 'SELL' ? -1 : 1;
    const entry = Number(l.entryPrice || 0);
    const ref = l.exitPrice != null ? Number(l.exitPrice) : l.cmpPrice != null ? Number(l.cmpPrice) : entry;
    const qty = Number(l.lots || 1) * Number(l.lotSize || 1);
    totalPnl += (ref - entry) * qty * dir;
  }
  totalPnl = Math.round(totalPnl * 100) / 100;
  const margin = Number(requiredMargin || 0);
  const totalPnlPercent = margin > 0 ? Math.round((totalPnl / margin) * 10000) / 100 : 0;
  return { totalPnl, totalPnlPercent };
}

async function resolveStrategyRenewalWindow(strategyId: any, clientId: any, validityDays: number) {
  const now = new Date();
  const existingActive: any = await StrategySubscription.findOne({
    strategyId,
    clientId,
    endDate: { $gt: now }
  })
    .sort({ endDate: -1 })
    .lean();

  if (existingActive) {
    const existingEnd = new Date(existingActive.endDate);
    const daysRemaining = (existingEnd.getTime() - now.getTime()) / (24 * 60 * 60 * 1000);
    if (daysRemaining > 7) {
      return {
        allowed: false as const,
        message: `Already active until ${existingEnd.toLocaleDateString('en-IN')}. Renewal/re-assign is allowed only within 7 days before expiry.`
      };
    }
    const startDate = existingEnd;
    const endDate = new Date(startDate.getTime() + validityDays * 24 * 60 * 60 * 1000);
    return { allowed: true as const, isRenewal: true, startDate, endDate };
  }

  const startDate = now;
  const endDate = new Date(now.getTime() + validityDays * 24 * 60 * 60 * 1000);
  return { allowed: true as const, isRenewal: false, startDate, endDate };
}

async function computeStrategyGstAmounts(tenantId: any, rawPrice: number, discountInput = 0, isFree = false) {
  const tenantObj: any = await dynamicDb.Tenant.findById(tenantId).lean();
  const isGstActive = tenantObj?.gstEnabled !== false;
  const isExclusive = tenantObj?.gstCalculationType === 'EXCLUSIVE';
  const preTaxBase = isGstActive && !isExclusive ? parseFloat((rawPrice / 1.18).toFixed(2)) : rawPrice;
  const rawDiscount = isFree ? rawPrice : Math.min(rawPrice, Math.max(0, Number(discountInput || 0)));
  const baseDiscount = isGstActive && !isExclusive ? parseFloat((rawDiscount / 1.18).toFixed(2)) : rawDiscount;
  const taxableBase = Math.max(0, parseFloat((preTaxBase - baseDiscount).toFixed(2)));
  const gstAmount = isGstActive ? parseFloat((taxableBase * 0.18).toFixed(2)) : 0;
  const finalAmount = parseFloat((taxableBase + gstAmount).toFixed(2));
  return { isGstActive, gstRate: isGstActive ? 18 : 0, baseAmount: taxableBase, gstAmount, discountApplied: rawDiscount, finalAmount };
}

const INDEX_YAHOO_MAP: Record<string, string> = {
  NIFTY: '^NSEI',
  'NIFTY 50': '^NSEI',
  BANKNIFTY: '^NSEBANK',
  'NIFTY BANK': '^NSEBANK',
  FINNIFTY: 'NIFTY_FIN_SERVICE.NS',
  SENSEX: '^BSESN'
};

export const getAdminFnoMeta = async (req: AuthenticatedRequest, res: Response) => {
  try {
    const symbol = String(req.query.symbol || 'NIFTY');
    const data = await getFnoMeta(symbol);
    return res.status(200).json({ success: true, data });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

export const getAdminFnoStocks = async (req: AuthenticatedRequest, res: Response) => {
  try {
    const q = String(req.query.q || '');
    const data = await getFnoStockList(q);
    return res.status(200).json({ success: true, data });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

export const listAdminStrategies = async (req: AuthenticatedRequest, res: Response) => {
  try {
    const tenantId = req.user!.tenantId!;
    const query: any = { tenantId };
    // Researchers only see their own created strategies; Admin/SuperAdmin/Compliance see all
    if (req.user!.role === 'RESEARCHER') {
      query.createdById = req.user!.id;
    }

    const strategies: any[] = await Strategy.find(query)
      .populate('includedPlanIds', 'name amount durationMonths')
      .populate('createdById', 'name fullName email')
      .sort({ createdAt: -1 })
      .lean();

    const now = new Date();
    const strategyIds = strategies.map((s) => s._id);
    const [allSubs, activePlanSubs, spotMap]: [any[], any[], Map<string, number>] = await Promise.all([
      strategyIds.length > 0
        ? StrategySubscription.find({ strategyId: { $in: strategyIds }, status: 'ACTIVE', endDate: { $gt: now } }).lean()
        : Promise.resolve([]),
      dynamicDb.Subscription.find({ status: 'ACTIVE', endDate: { $gt: now } }).select('clientId planId').lean(),
      getLiveCmpMap(
        strategies.map((s) => INDEX_YAHOO_MAP[String(s.underlying || '').toUpperCase()] || String(s.underlying || ''))
      )
    ]);

    const enriched = strategies.map((s) => {
      const sKey = String(s._id);
      const subClientIds = new Set(
        allSubs.filter((sub) => String(sub.strategyId) === sKey).map((sub) => String(sub.clientId))
      );
      if (s.status !== 'DRAFT' && s.accessType === 'INCLUDED_IN_PLAN') {
        const includedIds = (s.includedPlanIds || []).map((p: any) => String(p._id || p.id || p));
        for (const ps of activePlanSubs) {
          if (s.includeAllPlans || includedIds.includes(String(ps.planId))) {
            subClientIds.add(String(ps.clientId));
          }
        }
      }
      const spotKey = INDEX_YAHOO_MAP[String(s.underlying || '').toUpperCase()] || String(s.underlying || '').toUpperCase();
      const spotPrice = spotMap.get(spotKey) || null;
      const { totalPnl, totalPnlPercent } = computeStrategyPnl(s.legs || [], s.requiredMargin || 0);
      const creatorObj = s.createdById && typeof s.createdById === 'object' ? s.createdById : null;
      const createdByName = creatorObj?.fullName || creatorObj?.name || creatorObj?.email || null;
      return {
        ...s,
        createdByName,
        spotPrice,
        totalPnl: s.status === 'OPEN' || s.status === 'DRAFT' ? totalPnl : s.totalPnl ?? totalPnl,
        totalPnlPercent: s.status === 'OPEN' || s.status === 'DRAFT' ? totalPnlPercent : s.totalPnlPercent ?? totalPnlPercent,
        stats: { subscriberCount: subClientIds.size }
      };
    });

    return res.status(200).json({ success: true, data: enriched });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

export const createStrategy = async (req: AuthenticatedRequest, res: Response) => {
  try {
    const tenantId = req.user!.tenantId!;
    const {
      name,
      underlying,
      strategyType,
      tradeDuration,
      riskLevel,
      maxProfit,
      maxLoss,
      requiredMargin,
      accessType,
      includeAllPlans,
      includedPlanIds,
      price,
      validityDays,
      legs,
      rationale,
      reportUrl,
      status
    } = req.body;

    if (!underlying || !strategyType) {
      return res.status(400).json({ success: false, message: 'Underlying stock/index and Strategy type are required.' });
    }

    const { legs: cleanLegs, error } = sanitizeLegs(legs);
    if (error) return res.status(400).json({ success: false, message: error });

    const marginNum = Number(requiredMargin || 0);
    const { totalPnl, totalPnlPercent } = computeStrategyPnl(cleanLegs, marginNum);

    const strategy = await Strategy.create({
      tenantId,
      createdById: req.user!.id,
      name: String(name || `${String(underlying).toUpperCase()} ${strategyType}`).trim(),
      underlying: String(underlying).trim().toUpperCase(),
      strategyType: String(strategyType).trim(),
      tradeDuration: tradeDuration || 'INTRADAY',
      riskLevel: riskLevel || 'MEDIUM',
      maxProfit: String(maxProfit ?? '0'),
      maxLoss: String(maxLoss ?? '0'),
      requiredMargin: marginNum,
      accessType: accessType === 'STANDALONE_PAID' ? 'STANDALONE_PAID' : 'INCLUDED_IN_PLAN',
      includeAllPlans: Boolean(includeAllPlans),
      includedPlanIds: Array.isArray(includedPlanIds) ? includedPlanIds : [],
      price: Number(price || 0),
      validityDays: Number(validityDays || 30),
      legs: cleanLegs,
      rationale: rationale || '',
      reportUrl: reportUrl || null,
      status: status === 'DRAFT' ? 'DRAFT' : 'OPEN',
      totalPnl,
      totalPnlPercent
    });

    return res.status(201).json({ success: true, data: strategy, message: 'Strategy created successfully.' });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

export const updateStrategy = async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { id } = req.params;
    const tenantId = req.user!.tenantId!;
    const filter: any = { _id: id, tenantId };
    if (req.user!.role === 'RESEARCHER') {
      filter.createdById = req.user!.id;
    }
    const strategy = await Strategy.findOne(filter);
    if (!strategy) return res.status(404).json({ success: false, message: 'Strategy not found or access denied.' });

    const {
      name,
      underlying,
      strategyType,
      tradeDuration,
      riskLevel,
      maxProfit,
      maxLoss,
      requiredMargin,
      accessType,
      includeAllPlans,
      includedPlanIds,
      price,
      validityDays,
      legs,
      rationale,
      reportUrl,
      status
    } = req.body;

    if (legs !== undefined) {
      const { legs: cleanLegs, error } = sanitizeLegs(legs);
      if (error) return res.status(400).json({ success: false, message: error });
      strategy.legs = cleanLegs;
    }

    if (name !== undefined) strategy.name = String(name).trim();
    if (underlying !== undefined) strategy.underlying = String(underlying).trim().toUpperCase();
    if (strategyType !== undefined) strategy.strategyType = String(strategyType).trim();
    if (tradeDuration !== undefined) strategy.tradeDuration = tradeDuration;
    if (riskLevel !== undefined) strategy.riskLevel = riskLevel;
    if (maxProfit !== undefined) strategy.maxProfit = String(maxProfit);
    if (maxLoss !== undefined) strategy.maxLoss = String(maxLoss);
    if (requiredMargin !== undefined) strategy.requiredMargin = Number(requiredMargin || 0);
    if (accessType !== undefined) strategy.accessType = accessType === 'STANDALONE_PAID' ? 'STANDALONE_PAID' : 'INCLUDED_IN_PLAN';
    if (includeAllPlans !== undefined) strategy.includeAllPlans = Boolean(includeAllPlans);
    if (includedPlanIds !== undefined) strategy.includedPlanIds = Array.isArray(includedPlanIds) ? includedPlanIds : [];
    if (price !== undefined) strategy.price = Number(price || 0);
    if (validityDays !== undefined) strategy.validityDays = Number(validityDays || 30);
    if (rationale !== undefined) strategy.rationale = rationale;
    if (reportUrl !== undefined) strategy.reportUrl = reportUrl;
    if (status !== undefined) strategy.status = status;

    const { totalPnl, totalPnlPercent } = computeStrategyPnl(strategy.legs || [], strategy.requiredMargin || 0);
    strategy.totalPnl = totalPnl;
    strategy.totalPnlPercent = totalPnlPercent;
    await strategy.save();

    return res.status(200).json({ success: true, data: strategy, message: 'Strategy updated successfully.' });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

export const closeStrategy = async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { id } = req.params;
    const tenantId = req.user!.tenantId!;
    const {
      closeMode = 'FULLY_CLOSED',
      closeOutcome = 'MAX_PROFIT',
      markClosed = false,
      closeRemark = '',
      customAmount
    } = req.body;

    const filter: any = { _id: id, tenantId };
    if (req.user!.role === 'RESEARCHER') {
      filter.createdById = req.user!.id;
    }
    const strategy = await Strategy.findOne(filter);
    if (!strategy) return res.status(404).json({ success: false, message: 'Strategy not found or access denied.' });

    const margin = Number(strategy.requiredMargin || 0);
    let nextStatus: string = 'CLOSED';
    let totalPnl = 0;

    if (closeMode === 'AVOID_SIGNAL') {
      nextStatus = 'AVOIDED';
      totalPnl = 0;
      strategy.closeOutcome = 'AVOID';
      strategy.closedAt = new Date();
    } else {
      const isProfit = closeOutcome !== 'MAX_LOSS';
      const rawVal =
        closeMode === 'PARTIALLY_CLOSED' && customAmount !== undefined && customAmount !== null && customAmount !== ''
          ? Number(customAmount)
          : isProfit
          ? Number(strategy.maxProfit || 0)
          : Number(strategy.maxLoss || 0);
      const validNum = Number.isFinite(rawVal) ? rawVal : 0;
      totalPnl = isProfit ? Math.abs(validNum) : -Math.abs(validNum);

      if (closeMode === 'PARTIALLY_CLOSED' && !markClosed) {
        nextStatus = 'PARTIALLY_CLOSED';
      } else {
        nextStatus = isProfit ? 'TARGET_HIT' : 'SL_HIT';
        strategy.closedAt = new Date();
      }
      strategy.closeOutcome = isProfit ? 'MAX_PROFIT' : 'MAX_LOSS';
    }

    const totalPnlPercent = margin > 0 ? Math.round((totalPnl / margin) * 10000) / 100 : 0;
    strategy.closeMode = closeMode;
    strategy.closeRemark = String(closeRemark || '');
    strategy.status = nextStatus as any;
    strategy.totalPnl = Math.round(totalPnl * 100) / 100;
    strategy.totalPnlPercent = totalPnlPercent;
    await strategy.save();

    return res.status(200).json({ success: true, data: strategy, message: `Strategy updated (${nextStatus}).` });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

export const deleteStrategy = async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { id } = req.params;
    const tenantId = req.user!.tenantId!;
    const deleted = await Strategy.findOneAndDelete({ _id: id, tenantId });
    if (!deleted) return res.status(404).json({ success: false, message: 'Strategy not found.' });
    return res.status(200).json({ success: true, message: 'Strategy deleted.' });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

export const listClientStrategies = async (req: AuthenticatedRequest, res: Response) => {
  try {
    const tenantId = req.user!.tenantId!;
    const strategies: any[] = await Strategy.find({
      tenantId,
      status: { $in: ['OPEN', 'PARTIALLY_CLOSED', 'CLOSED', 'TARGET_HIT', 'SL_HIT', 'AVOIDED'] }
    })
      .sort({ createdAt: -1 })
      .lean();

    if (strategies.length === 0) return res.status(200).json({ success: true, data: [] });

    const client: any =
      (await dynamicDb.Client.findOne({ userId: req.user!.id }).lean()) ||
      (await dynamicDb.Client.findById(req.user!.id).lean());

    const now = new Date();
    const [clientSubs, strategySubs, spotMap]: [any[], any[], Map<string, number>] = await Promise.all([
      client ? dynamicDb.Subscription.find({ clientId: client._id || client.id, status: 'ACTIVE' }).lean() : Promise.resolve([]),
      client ? StrategySubscription.find({ clientId: client._id || client.id }).lean() : Promise.resolve([]),
      getLiveCmpMap(
        strategies.map((s) => INDEX_YAHOO_MAP[String(s.underlying || '').toUpperCase()] || String(s.underlying || ''))
      )
    ]);

    const result = await Promise.all(
      strategies.map(async (s: any) => {
        const sIdStr = String(s._id);
        const includedIds = (s.includedPlanIds || []).map((p: any) => String(p));

        const matchingSubs = strategySubs
          .filter((ss: any) => String(ss.strategyId) === sIdStr)
          .sort((a: any, b: any) => new Date(b.endDate).getTime() - new Date(a.endDate).getTime());

        let activeSub = matchingSubs.find((ss: any) => new Date(ss.endDate) > now) || null;
        const latestHistSub = matchingSubs[0] || null;

        if (!activeSub && s.accessType === 'INCLUDED_IN_PLAN' && client) {
          const qualifyingPlanSubs = clientSubs
            .filter((cs: any) => {
              if (!cs.endDate || new Date(cs.endDate) <= now) return false;
              return s.includeAllPlans === true || includedIds.includes(String(cs.planId));
            })
            .sort((a: any, b: any) => new Date(b.endDate).getTime() - new Date(a.endDate).getTime());

          const maxPlanSub = qualifyingPlanSubs[0];
          if (maxPlanSub) {
            activeSub = await StrategySubscription.create({
              tenantId,
              clientId: client._id || client.id,
              strategyId: s._id,
              startDate: now,
              endDate: new Date(maxPlanSub.endDate),
              amountPaid: 0,
              status: 'ACTIVE',
              source: 'PLAN',
              planId: maxPlanSub.planId || null
            });
          }
        }

        const accessEndDate: Date | null = activeSub
          ? new Date(activeSub.endDate)
          : latestHistSub
          ? new Date(latestHistSub.endDate)
          : null;

        const hasActiveAccess = Boolean(accessEndDate && accessEndDate > now);
        const daysRemaining =
          hasActiveAccess && accessEndDate
            ? Math.ceil((accessEndDate.getTime() - now.getTime()) / (24 * 60 * 60 * 1000))
            : null;
        const canRenew = !hasActiveAccess || (daysRemaining !== null && daysRemaining <= 7);

        const spotKey = INDEX_YAHOO_MAP[String(s.underlying || '').toUpperCase()] || String(s.underlying || '').toUpperCase();
        const spotPrice = spotMap.get(spotKey) || null;
        const { totalPnl, totalPnlPercent } = computeStrategyPnl(s.legs || [], s.requiredMargin || 0);

        // Show legs if client has active access OR strategy is already closed (transparent track record)
        const canViewDetails = hasActiveAccess || s.status !== 'OPEN';

        return {
          id: sIdStr,
          name: s.name,
          underlying: s.underlying,
          spotPrice,
          strategyType: s.strategyType,
          tradeDuration: s.tradeDuration,
          riskLevel: s.riskLevel,
          maxProfit: s.maxProfit,
          maxLoss: s.maxLoss,
          requiredMargin: s.requiredMargin,
          accessType: s.accessType,
          price: s.price,
          validityDays: s.validityDays,
          status: s.status,
          closeMode: s.closeMode || null,
          closeOutcome: s.closeOutcome || null,
          closeRemark: s.closeRemark || '',
          closedAt: s.closedAt,
          totalPnl: s.status === 'OPEN' ? totalPnl : s.totalPnl ?? totalPnl,
          totalPnlPercent: s.status === 'OPEN' ? totalPnlPercent : s.totalPnlPercent ?? totalPnlPercent,
          hasActiveAccess,
          accessEndDate,
          daysRemaining,
          canRenew,
          isLocked: !hasActiveAccess,
          legs: canViewDetails ? s.legs : [],
          rationale: canViewDetails ? s.rationale : '',
          reportUrl: canViewDetails ? s.reportUrl : null,
          createdAt: s.createdAt
        };
      })
    );

    return res.status(200).json({ success: true, data: result });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

export const subscribeStandaloneStrategy = async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { id } = req.params;
    const { paymentRef } = req.body;
    const tenantId = req.user!.tenantId!;
    const client: any =
      (await dynamicDb.Client.findOne({ userId: req.user!.id }).lean()) ||
      (await dynamicDb.Client.findById(req.user!.id).lean());

    if (!client) return res.status(404).json({ success: false, message: 'Client not found.' });

    const strategy: any = await Strategy.findOne({ _id: id, tenantId, status: { $ne: 'DRAFT' } }).lean();
    if (!strategy) return res.status(404).json({ success: false, message: 'Strategy not found.' });

    const days = Number(strategy.validityDays || 30);
    const windowCheck = await resolveStrategyRenewalWindow(strategy._id, client._id || client.id, days);
    if (!windowCheck.allowed) {
      return res.status(400).json({ success: false, message: windowCheck.message });
    }

    const { startDate, endDate } = windowCheck;
    const txRef = paymentRef || `STR_${Date.now()}`;
    const gstCalc = await computeStrategyGstAmounts(tenantId, Number(strategy.price || 0), 0, false);

    const sub = await StrategySubscription.create({
      tenantId,
      clientId: client._id || client.id,
      strategyId: strategy._id,
      startDate,
      endDate,
      amountPaid: gstCalc.finalAmount,
      status: 'ACTIVE',
      source: 'STANDALONE',
      paymentRef: txRef
    });

    try {
      await dynamicDb.Payment.create({
        tenantId,
        clientId: client._id || client.id,
        planId: null,
        amount: gstCalc.finalAmount,
        baseAmount: gstCalc.baseAmount,
        gstAmount: gstCalc.gstAmount,
        gstRate: gstCalc.gstRate,
        discountApplied: 0,
        paymentMode: 'ONLINE',
        transactionRef: txRef,
        status: 'SUCCESS',
        remarks: `Strategy Subscription: ${strategy.name} (${days} days)`,
        planValidityDays: days,
        paymentDate: new Date(),
        serviceStartDate: startDate,
        approvalStatus: 'DIRECT_APPROVED'
      });
    } catch {}

    return res.status(201).json({ success: true, data: sub, message: 'Strategy unlocked successfully!' });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

export const assignStrategyToClient = async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { id } = req.params;
    const { clientId, isFree, discountAmount, paymentRef } = req.body;
    const tenantId = req.user!.tenantId!;

    if (!clientId) return res.status(400).json({ success: false, message: 'Client is required.' });

    const [strategy, client]: [any, any] = await Promise.all([
      Strategy.findOne({ _id: id, tenantId }).lean(),
      dynamicDb.Client.findById(clientId).select('name fullName email mobile userId isDeleted status').lean()
    ]);

    if (!strategy) return res.status(404).json({ success: false, message: 'Strategy not found.' });
    if (!client || client.isDeleted || client.status === 'DELETED') {
      return res.status(400).json({ success: false, message: 'Cannot assign strategy to a deleted client.' });
    }
    if (strategy.accessType !== 'STANDALONE_PAID') {
      return res.status(400).json({
        success: false,
        message: 'Only Standalone Paid strategies can be assigned directly.'
      });
    }

    const days = Number(strategy.validityDays || 30);
    const windowCheck = await resolveStrategyRenewalWindow(strategy._id, client._id, days);
    if (!windowCheck.allowed) {
      return res.status(400).json({ success: false, message: windowCheck.message });
    }

    const { startDate, endDate } = windowCheck;
    const gstCalc = await computeStrategyGstAmounts(
      tenantId,
      Number(strategy.price || 0),
      Number(discountAmount || 0),
      Boolean(isFree)
    );
    const txRef = paymentRef || `ADMIN_STR_${Date.now()}`;

    const sub = await StrategySubscription.create({
      tenantId,
      clientId: client._id,
      strategyId: strategy._id,
      startDate,
      endDate,
      amountPaid: gstCalc.finalAmount,
      status: 'ACTIVE',
      source: 'STANDALONE',
      paymentRef: txRef
    });

    try {
      await dynamicDb.Payment.create({
        tenantId,
        clientId: client._id,
        planId: null,
        amount: gstCalc.finalAmount,
        baseAmount: gstCalc.baseAmount,
        gstAmount: gstCalc.gstAmount,
        gstRate: gstCalc.gstRate,
        discountApplied: gstCalc.discountApplied,
        couponCode: isFree ? 'FREE_ASSIGN' : gstCalc.discountApplied > 0 ? 'DISCOUNT' : null,
        paymentMode: 'ADMIN_ASSIGNED',
        transactionRef: txRef,
        status: 'SUCCESS',
        remarks: `Strategy Subscription: ${strategy.name} (${days} days)`,
        planValidityDays: days,
        paymentDate: new Date(),
        serviceStartDate: startDate,
        approvalStatus: 'DIRECT_APPROVED'
      });
    } catch {}

    return res.status(201).json({
      success: true,
      data: sub,
      message: `Strategy assigned to ${client.fullName || client.name || 'client'}!`
    });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
};
