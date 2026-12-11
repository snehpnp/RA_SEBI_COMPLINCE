import { Response } from 'express';
import { AuthenticatedRequest } from '../middlewares/auth';
import { Tenant, dynamicDb, centralModels } from '../config/db';

/**
 * Get the current company's active SaaS Subscription, Plan details, Active Client Quota usage, and Invoices
 */
export const getMyCompanySubscription = async (req: AuthenticatedRequest, res: Response) => {
  try {
    const tenantId = req.user?.tenantId;
    if (!tenantId) {
      return res.status(400).json({ success: false, message: 'Tenant context missing.' });
    }

    let company: any = null;
    try {
      company = await centralModels.AllCompany.findOne({ $or: [{ _id: tenantId }, { tenantId }] }).lean();
    } catch {}

    let tenantDoc: any = null;
    try {
      tenantDoc = (await dynamicDb.Tenant.findById(tenantId).lean()) || (await dynamicDb.Tenant.findOne().lean()) || (await Tenant.findById(tenantId).lean());
    } catch {}

    if (!company && tenantDoc) {
      const orClauses: any[] = [];
      if (tenantDoc._id) orClauses.push({ tenantId: String(tenantDoc._id) }, { _id: tenantDoc._id });
      if (tenantDoc.domainUrl) orClauses.push({ domainUrl: tenantDoc.domainUrl });
      if (tenantDoc.email) orClauses.push({ email: tenantDoc.email });
      if (tenantDoc.companyName) orClauses.push({ companyName: tenantDoc.companyName });
      if (orClauses.length > 0) {
        try {
          company = await centralModels.AllCompany.findOne({ $or: orClauses }).lean();
        } catch {}
      }
    }

    if (!company) {
      company = tenantDoc;
    }

    const candidateIds = Array.from(
      new Set(
        [company?._id, company?.tenantId, tenantDoc?._id, tenantId]
          .filter(Boolean)
          .map((id) => String(id))
      )
    );
    const companyId = company?._id || tenantId;

    // 1. Find active or latest TenantSubscription
    let activeSub: any = null;
    try {
      const subQuery = { tenantId: { $in: candidateIds } };
      activeSub =
        (await centralModels.TenantSubscription.findOne({ ...subQuery, status: 'ACTIVE' })
          .populate('planId')
          .populate('invoiceId')
          .sort({ createdAt: -1 })
          .lean()) ||
        (await centralModels.TenantSubscription.findOne(subQuery)
          .populate('planId')
          .populate('invoiceId')
          .sort({ createdAt: -1 })
          .lean());
    } catch {}

    // 2. Count Active Advisory Clients (Option A: Client status ACTIVE and has active advisory subscription)
    let activeClientsCount = 0;
    try {
      const now = new Date();
      const activeAdvisorySubs = await dynamicDb.Subscription.find({
        status: 'ACTIVE',
        endDate: { $gte: now }
      }).select('clientId').lean();

      const activeClientIds = new Set(activeAdvisorySubs.map((s: any) => String(s.clientId)));
      activeClientsCount = activeClientIds.size;
    } catch {}

    // 3. Check legacy unassigned status
    const isLegacyUnassigned = !activeSub;

    // 4. Fetch all available platform plans for upgrade preview
    let availablePlans: any[] = [];
    try {
      availablePlans = await centralModels.PlatformPlan.find({ isActive: true }).sort({ price: 1 }).lean();
    } catch {}

    // 5. Fetch past invoices for this tenant
    let invoices: any[] = [];
    try {
      invoices = await centralModels.PlatformInvoice.find({
        tenantId: { $in: candidateIds }
      }).sort({ createdAt: -1 }).lean();
    } catch {}

    // 6. Fetch plan upgrade requests for this tenant
    let planRequests: any[] = [];
    try {
      planRequests = await centralModels.PlatformPlanRequest.find({
        $or: [
          { tenantId: { $in: candidateIds } },
          ...(company?.email ? [{ companyEmail: company.email }] : [])
        ]
      }).sort({ createdAt: -1 }).limit(20).lean();
    } catch {}

    return res.status(200).json({
      success: true,
      data: {
        isLegacyUnassigned,
        company: {
          id: companyId,
          companyName: company?.companyName || 'My Organization',
          state: company?.state || '',
          email: company?.email || '',
          mobile: company?.mobile || ''
        },
        subscription: activeSub || null,
        activeClientsCount,
        maxActiveClients: activeSub?.maxActiveClients ?? null,
        availablePlans,
        invoices,
        planRequests
      }
    });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
};
