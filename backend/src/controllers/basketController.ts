import { Response } from 'express';
import { AuthenticatedRequest } from '../middlewares/auth';
import dynamicDb, { Basket, BasketRebalanceLog, BasketSubscription, ClientBasketPortfolio } from '../config/db';
import { enrichBasketsWithLiveCmp, getLiveCmpMap } from '../services/marketPriceService';

// Helper: allocate capital into whole shares and compute order diffs vs existing holdings
function computeBasketAllocation(
  constituents: any[],
  capital: number,
  existingHoldings: any[] = []
) {
  const oldMap = new Map<string, any>();
  for (const h of existingHoldings) {
    oldMap.set(String(h.symbol).toUpperCase(), h);
  }

  const newHoldings: any[] = [];
  const orders: any[] = [];
  const seenSymbols = new Set<string>();
  let actualInvested = 0;

  for (const c of constituents || []) {
    const symbol = String(c.symbol || '').toUpperCase();
    if (!symbol) continue;
    seenSymbols.add(symbol);
    const price = Number(c.suggestedPrice || c.cmpPrice || 0);
    const weightPercent = Number(c.weightPercent || 0);
    const targetAmt = capital * (weightPercent / 100);
    const newQty = price > 0 ? Math.floor(targetAmt / price) : 0;
    const investedAmount = Math.round(newQty * price * 100) / 100;
    actualInvested += investedAmount;

    if (newQty > 0 || weightPercent > 0) {
      newHoldings.push({
        symbol,
        companyName: c.companyName || '',
        action: String(c.action || 'BUY').toUpperCase(),
        weightPercent,
        qty: newQty,
        avgBuyPrice: price,
        investedAmount
      });
    }

    const oldH = oldMap.get(symbol);
    const oldQty = Number(oldH?.qty || 0);
    const diffQty = newQty - oldQty;
    orders.push({
      symbol,
      action: diffQty > 0 ? 'BUY' : diffQty < 0 ? 'SELL' : 'HOLD',
      oldQty,
      newQty,
      diffQty,
      price,
      value: Math.round(Math.abs(diffQty) * price * 100) / 100
    });
  }

  // Any stock removed in new version -> SELL all oldQty
  for (const [symbol, oldH] of oldMap.entries()) {
    if (!seenSymbols.has(symbol) && Number(oldH.qty || 0) > 0) {
      const price = Number(oldH.avgBuyPrice || 0);
      const oldQty = Number(oldH.qty || 0);
      orders.push({
        symbol,
        action: 'SELL',
        oldQty,
        newQty: 0,
        diffQty: -oldQty,
        price,
        value: Math.round(oldQty * price * 100) / 100
      });
    }
  }

  actualInvested = Math.round(actualInvested * 100) / 100;
  const cashBalance = Math.max(0, Math.round((capital - actualInvested) * 100) / 100);
  return { newHoldings, orders, actualInvested, cashBalance };
}

// Helper: compute live portfolio value & P&L against latest basket CMPs
function computeLivePortfolioStats(portfolio: any, basket: any) {
  if (!portfolio) return null;
  const cmpMap = new Map<string, number>();
  const actionMap = new Map<string, string>();
  for (const c of basket?.constituents || []) {
    const sym = String(c.symbol).toUpperCase();
    const p = Number(c.cmpPrice || c.suggestedPrice || 0);
    if (p > 0) cmpMap.set(sym, p);
    if (c.action) actionMap.set(sym, String(c.action).toUpperCase());
  }

  let currentHoldingsValue = 0;
  const liveHoldings = (portfolio.holdings || []).map((h: any) => {
    const sym = String(h.symbol).toUpperCase();
    const avgPrice = Number(h.avgBuyPrice || 0);
    const currentPrice = cmpMap.get(sym) || avgPrice;
    const qty = Number(h.qty || 0);
    const invested = Number(h.investedAmount || 0);
    const action = actionMap.get(sym) || String(h.action || 'BUY').toUpperCase();
    const dir = action === 'SELL' ? -1 : 1;
    const pnl = Math.round(qty * dir * (currentPrice - avgPrice) * 100) / 100;
    const currentValue = Math.round((invested + pnl) * 100) / 100;
    const pnlPercent = invested > 0 ? Math.round((pnl / invested) * 10000) / 100 : 0;
    currentHoldingsValue += currentValue;
    return {
      ...h,
      action,
      currentPrice,
      currentValue,
      pnl,
      pnlPercent
    };
  });

  currentHoldingsValue = Math.round(currentHoldingsValue * 100) / 100;
  const cashBalance = Number(portfolio.cashBalance || 0);
  const currentTotalValue = Math.round((currentHoldingsValue + cashBalance) * 100) / 100;
  const actualInvested = Number(portfolio.actualInvested || 0);
  const pnlAmount = Math.round((currentHoldingsValue - actualInvested) * 100) / 100;
  const pnlPercent = actualInvested > 0 ? Math.round((pnlAmount / actualInvested) * 10000) / 100 : 0;
  const latestVersion = Number(basket?.currentVersion || 1);

  return {
    ...portfolio,
    holdings: liveHoldings,
    currentHoldingsValue,
    currentTotalValue,
    pnlAmount,
    pnlPercent,
    hasPendingRebalance: Number(portfolio.appliedVersion || 1) < latestVersion
  };
}

// Helper to validate constituents weightage (never > 100%, and must equal 100% when published)
function validateWeights(constituents: any[], requireExact100 = true): string | null {
  if (!Array.isArray(constituents) || constituents.length === 0) {
    return requireExact100 ? 'At least one stock constituent is required.' : null;
  }
  const seenSymbols = new Set<string>();
  for (const c of constituents) {
    const sym = String(c.symbol || '').trim().toUpperCase();
    if (sym) {
      if (seenSymbols.has(sym)) {
        return `Duplicate stock "${sym}" is not allowed. Each stock can only be added once.`;
      }
      seenSymbols.add(sym);
    }
    const w = Number(c.weightPercent ?? 0);
    if (Number.isNaN(w) || w < 0) {
      return 'Stock weightage cannot be negative.';
    }
    if (w > 100) {
      return `Stock ${c.symbol || ''} weightage cannot exceed 100% (currently ${w}%).`;
    }
    if (requireExact100 && w <= 0) {
      return `Stock ${c.symbol || ''} weightage must be greater than 0% when publishing.`;
    }
  }
  const total = constituents.reduce((sum, c) => sum + Number(c.weightPercent || 0), 0);
  const roundedTotal = Math.round(total * 100) / 100;
  if (roundedTotal > 100) {
    return `Total stock weightage cannot exceed 100% (currently ${roundedTotal}%).`;
  }
  if (requireExact100 && roundedTotal !== 100) {
    return `Total stock weightage must equal 100% to publish (currently ${roundedTotal}%).`;
  }
  return null;
}

export const getAdminBasketLiveQuotes = async (req: AuthenticatedRequest, res: Response) => {
  try {
    const raw = String(req.query.symbols || '');
    const symbols = raw
      .split(',')
      .map((s) => s.trim().toUpperCase())
      .filter(Boolean);
    if (symbols.length === 0) {
      return res.status(200).json({ success: true, data: {} });
    }
    const cmpMap = await getLiveCmpMap(symbols);
    const data: Record<string, number> = {};
    for (const [sym, price] of cmpMap.entries()) {
      data[sym] = price;
    }
    return res.status(200).json({ success: true, data });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

export const listAdminBaskets = async (req: AuthenticatedRequest, res: Response) => {
  try {
    const tenantId = req.user!.tenantId;
    const rawBaskets: any[] = await Basket.find({ tenantId })
      .populate('includedPlanIds', 'name amount durationMonths')
      .sort({ createdAt: -1 })
      .lean();
    const baskets = await enrichBasketsWithLiveCmp(rawBaskets);

    const now = new Date();
    const basketIds = baskets.map((b) => b._id);
    const [allLogs, allSubs, allPortfolios, activePlanSubs]: [any[], any[], any[], any[]] = await Promise.all([
      basketIds.length > 0
        ? BasketRebalanceLog.find({ basketId: { $in: basketIds } })
            .sort({ rebalanceDate: 1, createdAt: 1 })
            .lean()
        : Promise.resolve([]),
      basketIds.length > 0
        ? BasketSubscription.find({ basketId: { $in: basketIds }, status: 'ACTIVE', endDate: { $gt: now } }).lean()
        : Promise.resolve([]),
      basketIds.length > 0
        ? ClientBasketPortfolio.find({ basketId: { $in: basketIds } }).select('basketId mode').lean()
        : Promise.resolve([]),
      dynamicDb.Subscription.find({ status: 'ACTIVE', endDate: { $gt: now } }).select('clientId planId').lean()
    ]);

    const logsByBasket = new Map<string, any[]>();
    for (const log of allLogs) {
      const key = String(log.basketId);
      if (!logsByBasket.has(key)) logsByBasket.set(key, []);
      logsByBasket.get(key)!.push(log);
    }

    const enriched = baskets.map((b) => {
      const bKey = String(b._id);
      const logs = logsByBasket.get(bKey) || [];
      const versionedLogs = logs
        .map((log, idx) => ({
          ...log,
          version: log.version || idx + 1
        }))
        .reverse(); // newest version first

      const subClientIds = new Set(
        allSubs.filter((s) => String(s.basketId) === bKey).map((s) => String(s.clientId))
      );
      if (b.status === 'PUBLISHED' && b.accessType === 'INCLUDED_IN_PLAN') {
        const includedIds = (b.includedPlanIds || []).map((p: any) => String(p._id || p.id || p));
        for (const ps of activePlanSubs) {
          if (b.includeAllPlans || includedIds.includes(String(ps.planId))) {
            subClientIds.add(String(ps.clientId));
          }
        }
      }
      const subsCount = subClientIds.size;
      const paperCount = allPortfolios.filter((p) => String(p.basketId) === bKey && p.mode === 'PAPER').length;
      const dematCount = allPortfolios.filter((p) => String(p.basketId) === bKey && p.mode === 'DEMAT').length;
      return {
        ...b,
        currentVersion: b.currentVersion || (versionedLogs[0]?.version || 1),
        rebalanceHistory: versionedLogs,
        stats: {
          subscriberCount: subsCount,
          paperTradeCount: paperCount,
          dematTradeCount: dematCount
        }
      };
    });

    return res.status(200).json({ success: true, data: enriched });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

export const createBasket = async (req: AuthenticatedRequest, res: Response) => {
  try {
    const tenantId = req.user!.tenantId!;
    const {
      name,
      description,
      riskLevel,
      rebalanceFrequency,
      minInvestment,
      accessType,
      includeAllPlans,
      includedPlanIds,
      price,
      validityDays,
      constituents,
      rationale,
      status
    } = req.body;

    if (!name || !name.trim()) {
      return res.status(400).json({ success: false, message: 'Basket name is required.' });
    }

    const weightErr = validateWeights(constituents, status === 'PUBLISHED');
    if (weightErr) return res.status(400).json({ success: false, message: weightErr });

    const rawConstituents = Array.isArray(constituents) ? constituents : [];
    const liveMap = await getLiveCmpMap(rawConstituents.map((c: any) => String(c.symbol || '')));
    const hydratedConstituents = rawConstituents.map((c: any) => {
      const sym = String(c.symbol || '').trim().toUpperCase();
      const live = liveMap.get(sym);
      return { ...c, cmpPrice: live && live > 0 ? live : (c.cmpPrice ?? null) };
    });

    const basket = await Basket.create({
      tenantId,
      createdById: req.user!.id,
      name: name.trim(),
      description: description || '',
      riskLevel: riskLevel || 'MEDIUM',
      rebalanceFrequency: rebalanceFrequency || 'MONTHLY',
      minInvestment: Number(minInvestment || 10000),
      accessType: accessType === 'STANDALONE_PAID' ? 'STANDALONE_PAID' : 'INCLUDED_IN_PLAN',
      includeAllPlans: Boolean(includeAllPlans),
      includedPlanIds: Array.isArray(includedPlanIds) ? includedPlanIds : [],
      price: Number(price || 0),
      validityDays: Number(validityDays || 30),
      constituents: hydratedConstituents,
      rationale: rationale || '',
      status: status || 'DRAFT',
      currentVersion: status === 'PUBLISHED' ? 1 : 0,
      lastRebalancedAt: status === 'PUBLISHED' ? new Date() : null
    });

    if (status === 'PUBLISHED' && hydratedConstituents.length > 0) {
      await BasketRebalanceLog.create({
        tenantId,
        basketId: basket._id,
        version: 1,
        rebalanceDate: new Date(),
        constituents: hydratedConstituents,
        rationale: rationale || 'Initial basket launch',
        updatedById: req.user!.id
      });
    }

    return res.status(201).json({ success: true, data: basket, message: 'Basket created successfully.' });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

export const updateBasket = async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { id } = req.params;
    const tenantId = req.user!.tenantId!;
    const existing = await Basket.findOne({ _id: id, tenantId });
    if (!existing) return res.status(404).json({ success: false, message: 'Basket not found.' });

    const updates = req.body;
    const nextStatus = updates.status || existing.status;
    if (nextStatus === 'PUBLISHED' || updates.constituents) {
      const err = validateWeights(updates.constituents || existing.constituents, nextStatus === 'PUBLISHED');
      if (err) return res.status(400).json({ success: false, message: err });
    }

    // Grandfather existing active plan subscribers when switching from INCLUDED_IN_PLAN -> STANDALONE_PAID
    // or when archiving a PUBLISHED plan-included basket (old subscribers keep access & receive rebalances)
    const isSwitchingToPaid = existing.accessType === 'INCLUDED_IN_PLAN' && updates.accessType === 'STANDALONE_PAID';
    const isArchivingPlanBasket = existing.status === 'PUBLISHED' && updates.status === 'ARCHIVED' && existing.accessType === 'INCLUDED_IN_PLAN';
    if (isSwitchingToPaid || isArchivingPlanBasket) {
      try {
        const now = new Date();
        const planFilter: any = { status: 'ACTIVE', endDate: { $gt: now } };
        if (!existing.includeAllPlans) {
          planFilter.planId = { $in: existing.includedPlanIds || [] };
        }
        const activeSubs: any[] = await dynamicDb.Subscription.find(planFilter).lean();
        const maxSubByClient = new Map<string, any>();
        for (const s of activeSubs) {
          const cid = String(s.clientId);
          const prev = maxSubByClient.get(cid);
          if (!prev || new Date(s.endDate) > new Date(prev.endDate)) {
            maxSubByClient.set(cid, s);
          }
        }
        for (const [cid, maxSub] of maxSubByClient.entries()) {
          const alreadyActive = await BasketSubscription.findOne({
            basketId: existing._id,
            clientId: cid,
            endDate: { $gt: now }
          }).lean();
          if (!alreadyActive) {
            await BasketSubscription.create({
              tenantId,
              clientId: cid,
              basketId: existing._id,
              startDate: now,
              endDate: new Date(maxSub.endDate),
              amountPaid: 0,
              status: 'ACTIVE',
              source: 'PLAN',
              planId: maxSub.planId || null,
              subscriptionId: maxSub._id || null
            });
          }
        }
      } catch (gfErr) {
        console.error('[Basket] Grandfathering error:', gfErr);
      }
    }

    Object.assign(existing, updates);
    if (updates.includeAllPlans !== undefined) {
      existing.includeAllPlans = Boolean(updates.includeAllPlans);
    }
    if (updates.status === 'PUBLISHED' && !existing.lastRebalancedAt) {
      existing.lastRebalancedAt = new Date();
    }
    await existing.save();

    if (existing.status === 'PUBLISHED' && Array.isArray(existing.constituents) && existing.constituents.length > 0) {
      const existingLogsCount = await BasketRebalanceLog.countDocuments({ basketId: existing._id });
      if (existingLogsCount === 0) {
        existing.currentVersion = 1;
        await existing.save();
        await BasketRebalanceLog.create({
          tenantId,
          basketId: existing._id,
          version: 1,
          rebalanceDate: existing.lastRebalancedAt || new Date(),
          constituents: existing.constituents,
          rationale: existing.rationale || 'Initial basket launch',
          updatedById: req.user!.id
        });
      }
    }

    return res.status(200).json({ success: true, data: existing, message: 'Basket updated successfully.' });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

export const rebalanceBasket = async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { id } = req.params;
    const tenantId = req.user!.tenantId!;
    const { constituents, rationale } = req.body;

    const basket = await Basket.findOne({ _id: id, tenantId });
    if (!basket) return res.status(404).json({ success: false, message: 'Basket not found.' });

    const err = validateWeights(constituents);
    if (err) return res.status(400).json({ success: false, message: err });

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

    if (JSON.stringify(normalizeList(basket.constituents || [])) === JSON.stringify(normalizeList(constituents))) {
      return res.status(400).json({
        success: false,
        message: 'No changes detected. Please add/remove a stock or update weightage/action/price before rebalancing.'
      });
    }

    const existingLogs = await BasketRebalanceLog.find({ basketId: basket._id })
      .sort({ version: -1, rebalanceDate: -1 })
      .lean();
    const maxVersion = existingLogs.reduce(
      (max: number, l: any, idx: number) => Math.max(max, Number(l.version || existingLogs.length - idx)),
      Number(basket.currentVersion || 0)
    );
    const nextVersion = maxVersion + 1;

    const liveRebalanceMap = await getLiveCmpMap((constituents || []).map((c: any) => String(c.symbol || '')));
    const hydratedConstituents = (constituents || []).map((c: any) => {
      const sym = String(c.symbol || '').trim().toUpperCase();
      const live = liveRebalanceMap.get(sym);
      return { ...c, cmpPrice: live && live > 0 ? live : (c.cmpPrice ?? null) };
    });

    const now = new Date();
    basket.constituents = hydratedConstituents;
    if (rationale !== undefined) basket.rationale = rationale;
    basket.lastRebalancedAt = now;
    basket.currentVersion = nextVersion;
    if (basket.status === 'DRAFT') {
      basket.status = 'PUBLISHED';
    }
    await basket.save();

    const log = await BasketRebalanceLog.create({
      tenantId,
      basketId: basket._id,
      version: nextVersion,
      rebalanceDate: now,
      constituents,
      rationale: rationale || `Rebalance v${nextVersion}`,
      updatedById: req.user!.id
    });

    // Notify active subscribers in-app
    try {
      const activeBasketSubs = await BasketSubscription.find({
        basketId: basket._id,
        status: 'ACTIVE',
        endDate: { $gt: now }
      }).lean();

      const planSubs =
        basket.status === 'PUBLISHED' &&
        basket.accessType === 'INCLUDED_IN_PLAN' &&
        (basket.includeAllPlans || (basket.includedPlanIds && basket.includedPlanIds.length > 0))
          ? await dynamicDb.Subscription.find({
              ...(basket.includeAllPlans ? {} : { planId: { $in: basket.includedPlanIds } }),
              status: 'ACTIVE',
              endDate: { $gt: now }
            }).lean()
          : [];

      const clientIds = Array.from(
        new Set([
          ...activeBasketSubs.map((s: any) => String(s.clientId)),
          ...planSubs.map((s: any) => String(s.clientId))
        ])
      );

      if (clientIds.length > 0) {
        const clients: any[] = await dynamicDb.Client.find({ _id: { $in: clientIds } })
          .select('email userId name fullName')
          .lean();
        for (const c of clients) {
          const recipient = c.email || (c.userId ? String(c.userId) : String(c._id));
          await dynamicDb.NotificationLog.create({
            tenantId,
            recipient,
            channel: 'INAPP',
            title: `Basket Rebalanced (v${nextVersion}): ${basket.name}`,
            message: `Your basket "${basket.name}" has been rebalanced to v${nextVersion}. Please check the latest stock allocation.`,
            type: 'BASKET_REBALANCE',
            isRead: false,
            status: 'SENT',
            data: {
              basketId: String(basket._id),
              basketName: basket.name,
              version: nextVersion,
              clientId: String(c._id),
              userId: c.userId ? String(c.userId) : undefined,
              email: c.email || undefined
            }
          });
        }
      }
    } catch {}

    return res.status(200).json({ success: true, data: { basket, log }, message: 'Basket rebalanced successfully.' });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

export const listClientBaskets = async (req: AuthenticatedRequest, res: Response) => {
  try {
    const tenantId = req.user!.tenantId!;
    const rawBaskets: any[] = await Basket.find({ tenantId, status: { $in: ['PUBLISHED', 'ARCHIVED'] } })
      .sort({ createdAt: -1 })
      .lean();

    if (rawBaskets.length === 0) {
      return res.status(200).json({ success: true, data: [] });
    }

    const baskets = await enrichBasketsWithLiveCmp(rawBaskets);

    const client: any =
      (await dynamicDb.Client.findOne({ userId: req.user!.id }).lean()) ||
      (await dynamicDb.Client.findById(req.user!.id).lean());

    const now = new Date();
    const clientSubs: any[] = client
      ? await dynamicDb.Subscription.find({
          clientId: client._id || client.id,
          status: 'ACTIVE'
        }).lean()
      : [];

    const basketSubs: any[] = client
      ? await BasketSubscription.find({
          clientId: client._id || client.id
        }).lean()
      : [];

    const clientPortfolios: any[] = client
      ? await ClientBasketPortfolio.find({
          clientId: client._id || client.id
        }).lean()
      : [];

    const result = await Promise.all(
      baskets.map(async (b: any) => {
        const bIdStr = String(b._id);
        const includedIds = (b.includedPlanIds || []).map((p: any) => String(p));

        const matchingBasketSubs = basketSubs
          .filter((bs: any) => String(bs.basketId) === bIdStr)
          .sort((a: any, c: any) => new Date(c.endDate).getTime() - new Date(a.endDate).getTime());

        let activeBasketSub = matchingBasketSubs.find((bs: any) => new Date(bs.endDate) > now) || null;
        const latestHistoricalSub = matchingBasketSubs[0] || null;

        // Grant plan-based basket access ONLY if:
        // 1. Basket is PUBLISHED and currently INCLUDED_IN_PLAN (ARCHIVED baskets do not grant access to new clients)
        // 2. Client does NOT already have an active BasketSubscription (prevents extending validity on subsequent plan purchase before expiry)
        // 3. Client has at least one active qualifying plan (picks max validity among all qualifying plans)
        if (!activeBasketSub && b.status === 'PUBLISHED' && b.accessType === 'INCLUDED_IN_PLAN' && client) {
          const qualifyingPlanSubs = clientSubs
            .filter((cs: any) => {
              const isValidDate = cs.endDate && new Date(cs.endDate) > now;
              if (!isValidDate) return false;
              return b.includeAllPlans === true || includedIds.includes(String(cs.planId));
            })
            .sort((a: any, c: any) => new Date(c.endDate).getTime() - new Date(a.endDate).getTime());

          const maxPlanSub = qualifyingPlanSubs[0];
          if (maxPlanSub) {
            activeBasketSub = await BasketSubscription.create({
              tenantId,
              clientId: client._id || client.id,
              basketId: b._id,
              startDate: now,
              endDate: new Date(maxPlanSub.endDate),
              amountPaid: 0,
              status: 'ACTIVE',
              source: 'PLAN',
              planId: maxPlanSub.planId || null,
              subscriptionId: maxPlanSub._id || null
            });
          }
        }

        const accessEndDate: Date | null = activeBasketSub
          ? new Date(activeBasketSub.endDate)
          : latestHistoricalSub
          ? new Date(latestHistoricalSub.endDate)
          : null;

        const hasActiveAccess = Boolean(accessEndDate && accessEndDate > now);
        const daysRemaining =
          hasActiveAccess && accessEndDate
            ? Math.ceil((accessEndDate.getTime() - now.getTime()) / (24 * 60 * 60 * 1000))
            : null;
        const canRenew = !hasActiveAccess || (daysRemaining !== null && daysRemaining <= 7);

        // Time-gated rebalance history: only show rebalances up to accessEndDate
        let visibleRebalances: any[] = [];
        if (accessEndDate) {
          const rawLogs = await BasketRebalanceLog.find({
            basketId: b._id,
            rebalanceDate: { $lte: accessEndDate }
          })
            .sort({ rebalanceDate: 1, createdAt: 1 })
            .lean();
          visibleRebalances = rawLogs
            .map((log: any, idx: number) => ({
              ...log,
              version: log.version || idx + 1
            }))
            .reverse();
        }

        const latestVisibleSnapshot = visibleRebalances[0] || null;
        const rawPortfolio = clientPortfolios.find((p: any) => String(p.basketId) === bIdStr) || null;
        const effectiveBasketForStats = hasActiveAccess
          ? b
          : {
              ...b,
              currentVersion: latestVisibleSnapshot?.version || b.currentVersion || 1,
              constituents: latestVisibleSnapshot?.constituents || []
            };
        const portfolio = rawPortfolio ? computeLivePortfolioStats(rawPortfolio, effectiveBasketForStats) : null;

        return {
          id: bIdStr,
          name: b.name,
          description: b.description,
          riskLevel: b.riskLevel,
          rebalanceFrequency: b.rebalanceFrequency,
          minInvestment: b.minInvestment,
          accessType: b.accessType,
          price: b.price,
          validityDays: b.validityDays,
          currentVersion: latestVisibleSnapshot?.version || b.currentVersion || 1,
          launchDate: b.createdAt,
          hasActiveAccess,
          accessEndDate,
          daysRemaining,
          canRenew,
          constituents: hasActiveAccess
            ? b.constituents
            : latestVisibleSnapshot
            ? latestVisibleSnapshot.constituents
            : [],
          rationale: hasActiveAccess ? b.rationale : latestVisibleSnapshot?.rationale || '',
          rebalanceHistory: visibleRebalances,
          portfolio,
          isLocked: !hasActiveAccess
        };
      })
    );

    return res.status(200).json({
      success: true,
      data: result.filter((item: any, idx: number) => baskets[idx].status === 'PUBLISHED' || item.accessEndDate !== null)
    });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

// Helper: compute GST & discount amounts using tenant's plan GST settings
async function computeBasketGstAmounts(tenantId: any, basketPrice: number, discountInput = 0, isFree = false) {
  const tenantObj: any = await dynamicDb.Tenant.findById(tenantId).lean();
  const isGstActive = tenantObj?.gstEnabled !== false;
  const isExclusive = tenantObj?.gstCalculationType === 'EXCLUSIVE';
  const preTaxBase = (isGstActive && !isExclusive)
    ? parseFloat((basketPrice / 1.18).toFixed(2))
    : basketPrice;
  const rawDiscount = isFree ? basketPrice : Math.min(basketPrice, Math.max(0, Number(discountInput || 0)));
  const baseDiscount = (isGstActive && !isExclusive)
    ? parseFloat((rawDiscount / 1.18).toFixed(2))
    : rawDiscount;
  const taxableBase = Math.max(0, parseFloat((preTaxBase - baseDiscount).toFixed(2)));
  const gstAmount = isGstActive ? parseFloat((taxableBase * 0.18).toFixed(2)) : 0;
  const finalAmount = parseFloat((taxableBase + gstAmount).toFixed(2));
  return {
    isGstActive,
    gstRate: isGstActive ? 18 : 0,
    baseAmount: taxableBase,
    gstAmount,
    discountApplied: rawDiscount,
    finalAmount
  };
}

// Helper: enforce 1 active subscription per basket and allow renewal/re-assign only within 7 days before expiry
async function resolveSubscriptionRenewalWindow(basketId: any, clientId: any, validityDays: number) {
  const now = new Date();
  const existingActive: any = await BasketSubscription.findOne({
    basketId,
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
    // Within 7 days of expiry -> stack new validity onto existing endDate
    const startDate = existingEnd;
    const endDate = new Date(startDate.getTime() + validityDays * 24 * 60 * 60 * 1000);
    return { allowed: true as const, isRenewal: true, startDate, endDate };
  }

  const startDate = now;
  const endDate = new Date(now.getTime() + validityDays * 24 * 60 * 60 * 1000);
  return { allowed: true as const, isRenewal: false, startDate, endDate };
}

export const subscribeStandaloneBasket = async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { id } = req.params;
    const { paymentRef } = req.body;
    const tenantId = req.user!.tenantId!;
    const client: any =
      (await dynamicDb.Client.findOne({ userId: req.user!.id }).lean()) ||
      (await dynamicDb.Client.findById(req.user!.id).lean());

    if (!client) return res.status(404).json({ success: false, message: 'Client not found.' });

    const basket = await Basket.findOne({ _id: id, tenantId, status: 'PUBLISHED' }).lean();
    if (!basket) return res.status(404).json({ success: false, message: 'Basket not found.' });

    const days = Number(basket.validityDays || 30);
    const windowCheck = await resolveSubscriptionRenewalWindow(basket._id, client._id || client.id, days);
    if (!windowCheck.allowed) {
      return res.status(400).json({ success: false, message: windowCheck.message });
    }
    const { startDate, endDate } = windowCheck;
    const txRef = paymentRef || `BSK_${Date.now()}`;
    const gstCalc = await computeBasketGstAmounts(tenantId, Number(basket.price || 0), 0, false);

    const sub = await BasketSubscription.create({
      tenantId,
      clientId: client._id || client.id,
      basketId: basket._id,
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
        paymentMode: 'ONLINE',
        transactionRef: txRef,
        status: 'SUCCESS',
        remarks: `Basket Subscription: ${basket.name} (${days} days)`,
        planValidityDays: days,
        paymentDate: startDate,
        serviceStartDate: startDate,
        approvalStatus: 'DIRECT_APPROVED'
      });
    } catch {}

    return res.status(201).json({ success: true, data: sub, message: 'Basket subscription activated.' });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

export const startClientBasketPortfolio = async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { id } = req.params;
    const { mode = 'PAPER', capital, dematBroker } = req.body;
    const tenantId = req.user!.tenantId!;
    const client: any =
      (await dynamicDb.Client.findOne({ userId: req.user!.id }).lean()) ||
      (await dynamicDb.Client.findById(req.user!.id).lean());

    if (!client) return res.status(404).json({ success: false, message: 'Client not found.' });

    const clientId = client._id || client.id;
    const now = new Date();
    const activeSub = await BasketSubscription.findOne({
      basketId: id,
      clientId,
      endDate: { $gt: now }
    }).lean();
    if (!activeSub) {
      return res.status(403).json({ success: false, message: 'Active basket subscription required.' });
    }

    const rawBasket: any = await Basket.findOne({ _id: id, tenantId }).lean();
    if (!rawBasket) return res.status(404).json({ success: false, message: 'Basket not found.' });
    const [basket] = await enrichBasketsWithLiveCmp([rawBasket]);

    const minInv = Number(basket.minInvestment || 15000);
    const parsedCapital = capital !== undefined && capital !== null && capital !== '' ? Number(capital) : minInv;
    if (!Number.isFinite(parsedCapital) || parsedCapital < minInv) {
      return res.status(400).json({
        success: false,
        message: `Minimum investment for this basket is ₹${minInv.toLocaleString('en-IN')}.`
      });
    }
    const investCapital = parsedCapital;
    const { newHoldings, orders, actualInvested, cashBalance } = computeBasketAllocation(
      basket.constituents || [],
      investCapital,
      []
    );

    const appliedVersion = Number(basket.currentVersion || 1);
    const snapshot = {
      version: appliedVersion,
      appliedAt: now,
      investedAmount: actualInvested,
      portfolioValueAtApply: actualInvested + cashBalance,
      cashBalance,
      pnlAmount: 0,
      pnlPercent: 0,
      orders
    };

    const existing = await ClientBasketPortfolio.findOne({ basketId: id, clientId });
    let portfolio: any;
    if (existing) {
      existing.mode = mode === 'DEMAT' ? 'DEMAT' : 'PAPER';
      existing.dematBroker = mode === 'DEMAT' ? (dematBroker || 'MANUAL') : null;
      existing.initialCapital = investCapital;
      existing.actualInvested = actualInvested;
      existing.cashBalance = cashBalance;
      existing.appliedVersion = appliedVersion;
      existing.holdings = newHoldings;
      existing.versionSnapshots = [snapshot];
      await existing.save();
      portfolio = existing.toObject();
    } else {
      const created = await ClientBasketPortfolio.create({
        tenantId,
        clientId,
        basketId: basket._id,
        mode: mode === 'DEMAT' ? 'DEMAT' : 'PAPER',
        dematBroker: mode === 'DEMAT' ? (dematBroker || 'MANUAL') : null,
        initialCapital: investCapital,
        actualInvested,
        cashBalance,
        appliedVersion,
        holdings: newHoldings,
        versionSnapshots: [snapshot]
      });
      portfolio = created.toObject();
    }

    return res.status(200).json({
      success: true,
      data: computeLivePortfolioStats(portfolio, basket),
      message: mode === 'DEMAT' ? 'Demat trade portfolio recorded.' : 'Paper trade started!'
    });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

export const previewClientRebalance = async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { id } = req.params;
    const tenantId = req.user!.tenantId!;
    const client: any =
      (await dynamicDb.Client.findOne({ userId: req.user!.id }).lean()) ||
      (await dynamicDb.Client.findById(req.user!.id).lean());
    if (!client) return res.status(404).json({ success: false, message: 'Client not found.' });

    const clientId = client._id || client.id;
    const [rawBasket, portfolio]: [any, any] = await Promise.all([
      Basket.findOne({ _id: id, tenantId }).lean(),
      ClientBasketPortfolio.findOne({ basketId: id, clientId }).lean()
    ]);

    if (!rawBasket) return res.status(404).json({ success: false, message: 'Basket not found.' });
    if (!portfolio) return res.status(404).json({ success: false, message: 'Start Paper Trade or Demat portfolio first.' });

    const [basket] = await enrichBasketsWithLiveCmp([rawBasket]);

    const live = computeLivePortfolioStats(portfolio, basket)!;
    const rebalanceCapital = live.currentTotalValue > 0 ? live.currentTotalValue : portfolio.initialCapital;
    const { newHoldings, orders, actualInvested, cashBalance } = computeBasketAllocation(
      basket.constituents || [],
      rebalanceCapital,
      portfolio.holdings || []
    );

    return res.status(200).json({
      success: true,
      data: {
        fromVersion: portfolio.appliedVersion,
        toVersion: basket.currentVersion || 1,
        currentPortfolioValue: live.currentTotalValue,
        currentPnlAmount: live.pnlAmount,
        currentPnlPercent: live.pnlPercent,
        newActualInvested: actualInvested,
        newCashBalance: cashBalance,
        orders,
        newHoldings
      }
    });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

export const applyClientRebalance = async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { id } = req.params;
    const tenantId = req.user!.tenantId!;
    const client: any =
      (await dynamicDb.Client.findOne({ userId: req.user!.id }).lean()) ||
      (await dynamicDb.Client.findById(req.user!.id).lean());
    if (!client) return res.status(404).json({ success: false, message: 'Client not found.' });

    const clientId = client._id || client.id;
    const now = new Date();
    const activeSub = await BasketSubscription.findOne({
      basketId: id,
      clientId,
      endDate: { $gt: now }
    }).lean();
    if (!activeSub) {
      return res.status(403).json({ success: false, message: 'Active basket subscription required to apply rebalance.' });
    }

    const [rawBasket, portfolio]: [any, any] = await Promise.all([
      Basket.findOne({ _id: id, tenantId }).lean(),
      ClientBasketPortfolio.findOne({ basketId: id, clientId })
    ]);

    if (!rawBasket) return res.status(404).json({ success: false, message: 'Basket not found.' });
    if (!portfolio) return res.status(404).json({ success: false, message: 'Portfolio not found.' });

    const [basket] = await enrichBasketsWithLiveCmp([rawBasket]);

    const live = computeLivePortfolioStats(portfolio.toObject(), basket)!;
    const rebalanceCapital = live.currentTotalValue > 0 ? live.currentTotalValue : portfolio.initialCapital;
    const { newHoldings, orders, actualInvested, cashBalance } = computeBasketAllocation(
      basket.constituents || [],
      rebalanceCapital,
      portfolio.holdings || []
    );

    const nextVersion = Number(basket.currentVersion || 1);
    const snapshot = {
      version: nextVersion,
      appliedAt: now,
      investedAmount: actualInvested,
      portfolioValueAtApply: live.currentTotalValue,
      cashBalance,
      pnlAmount: live.pnlAmount,
      pnlPercent: live.pnlPercent,
      orders
    };

    portfolio.holdings = newHoldings;
    portfolio.actualInvested = actualInvested;
    portfolio.cashBalance = cashBalance;
    portfolio.appliedVersion = nextVersion;
    portfolio.versionSnapshots.push(snapshot);
    await portfolio.save();

    return res.status(200).json({
      success: true,
      data: computeLivePortfolioStats(portfolio.toObject(), basket),
      message: `Rebalanced to v${nextVersion} successfully!`
    });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

export const resetClientBasketPortfolio = async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { id } = req.params;
    const client: any =
      (await dynamicDb.Client.findOne({ userId: req.user!.id }).lean()) ||
      (await dynamicDb.Client.findById(req.user!.id).lean());
    if (!client) return res.status(404).json({ success: false, message: 'Client not found.' });

    await ClientBasketPortfolio.deleteOne({ basketId: id, clientId: client._id || client.id });
    return res.status(200).json({ success: true, message: 'Portfolio reset.' });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

export const getAdminBasketSubscribers = async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { id } = req.params;
    const tenantId = req.user!.tenantId!;
    const now = new Date();

    const rawBasket: any = await Basket.findOne({ _id: id, tenantId }).lean();
    if (!rawBasket) return res.status(404).json({ success: false, message: 'Basket not found.' });
    const [basket] = await enrichBasketsWithLiveCmp([rawBasket]);

    const [basketSubs, portfolios]: [any[], any[]] = await Promise.all([
      BasketSubscription.find({ basketId: id }).sort({ endDate: -1, createdAt: -1 }).lean(),
      ClientBasketPortfolio.find({ basketId: id }).lean()
    ]);

    const portfolioByClient = new Map<string, any>();
    for (const p of portfolios) {
      portfolioByClient.set(String(p.clientId), p);
    }

    // Merge active qualifying plan subscribers who haven't opened Baskets tab yet
    const subByClient = new Map<string, any>();
    for (const bs of basketSubs) {
      const cid = String(bs.clientId);
      if (!subByClient.has(cid)) subByClient.set(cid, bs);
    }

    if (basket.status === 'PUBLISHED' && basket.accessType === 'INCLUDED_IN_PLAN') {
      const planFilter: any = { status: 'ACTIVE', endDate: { $gt: now } };
      if (!basket.includeAllPlans) {
        planFilter.planId = { $in: basket.includedPlanIds || [] };
      }
      const activePlanSubs: any[] = await dynamicDb.Subscription.find(planFilter).lean();
      for (const ps of activePlanSubs) {
        const cid = String(ps.clientId);
        const existing = subByClient.get(cid);
        if (!existing) {
          subByClient.set(cid, {
            _id: ps._id,
            clientId: ps.clientId,
            startDate: ps.startDate || ps.createdAt,
            endDate: ps.endDate,
            amountPaid: 0,
            source: 'PLAN',
            planId: ps.planId,
            status: 'ACTIVE'
          });
        }
      }
    }

    const allEntries = Array.from(subByClient.values());
    const clientIds = allEntries.map((e) => e.clientId).filter(Boolean);
    const planIds = Array.from(new Set(allEntries.map((e) => e.planId).filter(Boolean).map(String)));

    const [clients, plans]: [any[], any[]] = await Promise.all([
      clientIds.length > 0
        ? dynamicDb.Client.find({ _id: { $in: clientIds } }).select('name fullName email mobile').lean()
        : Promise.resolve([]),
      planIds.length > 0
        ? dynamicDb.Plan.find({ _id: { $in: planIds } }).select('name').lean()
        : Promise.resolve([])
    ]);

    const clientMap = new Map<string, any>(clients.map((c) => [String(c._id), c]));
    const planMap = new Map<string, string>(plans.map((p) => [String(p._id), p.name]));

    const subscribers = allEntries
      .map((entry) => {
        const cid = String(entry.clientId);
        const client = clientMap.get(cid);
        const port = portfolioByClient.get(cid);
        const isActive = Boolean(entry.endDate && new Date(entry.endDate) > now);
        const source = entry.source || (Number(entry.amountPaid || 0) > 0 ? 'STANDALONE' : 'PLAN');
        return {
          clientId: cid,
          clientName: client?.fullName || client?.name || 'Client',
          email: client?.email || '-',
          mobile: client?.mobile || '-',
          source,
          planName: entry.planId ? planMap.get(String(entry.planId)) || 'Plan' : null,
          amountPaid: Number(entry.amountPaid || 0),
          startDate: entry.startDate,
          endDate: entry.endDate,
          isActive,
          portfolioMode: port?.mode || null,
          dematBroker: port?.dematBroker || null,
          appliedVersion: port?.appliedVersion || null
        };
      })
      .sort((a, b) => new Date(b.endDate || 0).getTime() - new Date(a.endDate || 0).getTime());

    const summary = {
      total: subscribers.length,
      active: subscribers.filter((s) => s.isActive).length,
      expired: subscribers.filter((s) => !s.isActive).length,
      freePlanCount: subscribers.filter((s) => s.source === 'PLAN').length,
      paidCount: subscribers.filter((s) => s.source === 'STANDALONE').length
    };

    return res.status(200).json({
      success: true,
      data: { basketName: basket.name, summary, subscribers }
    });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

export const assignBasketToClient = async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { id } = req.params;
    const { clientId, isFree, discountAmount, paymentRef } = req.body;
    const tenantId = req.user!.tenantId!;

    if (!clientId) {
      return res.status(400).json({ success: false, message: 'Client is required.' });
    }

    const [basket, client]: [any, any] = await Promise.all([
      Basket.findOne({ _id: id, tenantId }).lean(),
      dynamicDb.Client.findById(clientId).select('name fullName email mobile userId isDeleted status').lean()
    ]);

    if (!basket) return res.status(404).json({ success: false, message: 'Basket not found.' });
    if (!client || client.isDeleted || client.status === 'DELETED' || String(client.mobile || '').includes('_deleted_') || String(client.email || '').includes('_deleted_')) {
      return res.status(400).json({ success: false, message: 'Cannot assign basket to a deleted client.' });
    }

    if (basket.accessType !== 'STANDALONE_PAID') {
      return res.status(400).json({
        success: false,
        message: 'Only Standalone Paid baskets can be assigned directly. Plan-included baskets unlock automatically via the client’s plan.'
      });
    }

    const days = Number(basket.validityDays || 30);
    const windowCheck = await resolveSubscriptionRenewalWindow(basket._id, client._id, days);
    if (!windowCheck.allowed) {
      return res.status(400).json({ success: false, message: windowCheck.message });
    }
    const { startDate, endDate, isRenewal } = windowCheck;
    const gstCalc = await computeBasketGstAmounts(
      tenantId,
      Number(basket.price || 0),
      Number(discountAmount || 0),
      Boolean(isFree)
    );

    const txRef = paymentRef || `ADMIN_ASSIGN_${Date.now()}`;
    const sub = await BasketSubscription.create({
      tenantId,
      clientId: client._id,
      basketId: basket._id,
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
        remarks: `Basket Subscription: ${basket.name} (${days} days)`,
        planValidityDays: days,
        paymentDate: startDate,
        serviceStartDate: startDate,
        approvalStatus: 'DIRECT_APPROVED'
      });
    } catch {}

    try {
      const recipient = client.email || (client.userId ? String(client.userId) : String(client._id));
      await dynamicDb.NotificationLog.create({
        tenantId,
        recipient,
        channel: 'INAPP',
        title: `Basket Assigned: ${basket.name}`,
        message: `"${basket.name}" has been assigned to your account (valid till ${endDate.toLocaleDateString('en-IN')}).`,
        type: 'BASKET_ASSIGNED',
        isRead: false,
        status: 'SENT',
        data: {
          basketId: String(basket._id),
          basketName: basket.name,
          clientId: String(client._id),
          userId: client.userId ? String(client.userId) : undefined,
          email: client.email || undefined
        }
      });
    } catch {}

    return res.status(201).json({
      success: true,
      data: sub,
      message: `Basket assigned to ${client.fullName || client.name || 'client'} successfully.`
    });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
};
