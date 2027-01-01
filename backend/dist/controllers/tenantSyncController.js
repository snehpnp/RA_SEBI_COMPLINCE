"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.getTenantSyncConfig = exports.syncTenantDelete = exports.syncTenantStatus = exports.receivePlanRequestFromTenant = exports.syncTenantUpdate = exports.bootstrapTenant = void 0;
const db_1 = __importStar(require("../config/db"));
const tenantProvisionService_1 = require("../services/tenantProvisionService");
/**
 * Universal Endpoint on any deployed instance / client build to bootstrap its tenant database.
 * POST /api/v1/sync/bootstrap
 * POST /api/v1/sync/tenant
 */
const bootstrapTenant = async (req, res) => {
    try {
        const apiKey = req.headers['x-tenant-api-key'] || req.body.apiKey;
        const { tenant, adminUser, permissions, action, emailTemplates, customPages, plans, planCategories, complianceRequirements, complianceAudits, systemSettings, resources } = req.body;
        if (!tenant || !adminUser) {
            return res.status(400).json({
                success: false,
                message: 'Invalid payload. "tenant" and "adminUser" objects are required.'
            });
        }
        if (!adminUser.email) {
            return res.status(400).json({
                success: false,
                message: 'Admin user email is required.'
            });
        }
        const tenantData = {
            ...tenant,
            customPages: customPages || tenant.customPages || [],
            emailTemplates: emailTemplates || tenant.emailTemplates || [],
            plans: plans || tenant.plans || [],
            planCategories: planCategories || tenant.planCategories || [],
            complianceRequirements: complianceRequirements || tenant.complianceRequirements || [],
            complianceAudits: complianceAudits || tenant.complianceAudits || [],
            systemSettings: systemSettings || tenant.systemSettings || [],
            resources: resources || tenant.resources || [],
            tenantApiKey: apiKey || tenant.tenantApiKey || null
        };
        // Execute comprehensive provisioning of all collections on the local DB
        const result = await (0, tenantProvisionService_1.provisionAllTenantCollections)(db_1.default, tenantData, adminUser, permissions);
        return res.status(200).json({
            success: true,
            action: action || 'BOOTSTRAP',
            message: `Tenant "${result.tenant.companyName}" successfully initialized on domain database. All collections updated and Admin user "${result.adminUser.email}" is ready.`,
            data: {
                tenantId: String(result.tenant._id || result.tenant.id),
                companyName: result.tenant.companyName,
                status: result.tenant.status,
                domainUrl: result.tenant.domainUrl,
                adminEmail: result.adminUser.email,
                adminUserId: String(result.adminUser._id || result.adminUser.id),
                tempPassword: result.adminUser.tempPassword
            }
        });
    }
    catch (error) {
        console.error('Error in bootstrapTenant API:', error);
        return res.status(500).json({
            success: false,
            message: `Failed to bootstrap tenant on domain database: ${error.message}`,
            error: error.message
        });
    }
};
exports.bootstrapTenant = bootstrapTenant;
/**
 * Universal Endpoint on any deployed instance to update tenant information,
 * branding, admin user, or permissions.
 * POST /api/v1/sync/update
 */
const syncTenantUpdate = async (req, res) => {
    try {
        const apiKey = req.headers['x-tenant-api-key'] || req.body.apiKey;
        const { tenant, adminUser, permissions, platformPlans, tenantSubscriptions, platformInvoices, platformPlanRequests, masterApiUrl, action, status } = req.body;
        // Check if tenant already exists in local DB
        let localTenant = await db_1.default.Tenant.findOne({}).lean();
        if (!localTenant && tenant) {
            // If not yet present, run bootstrap
            return (0, exports.bootstrapTenant)(req, res);
        }
        const tenantUpdates = {};
        if (tenant) {
            const allowedFields = [
                'companyName', 'panelName', 'domainUrl', 'website', 'ownerName',
                'sebiRegistration', 'bseEnrollment', 'email', 'mobile', 'address',
                'state', 'pan', 'gst', 'certificateUrl', 'certificateValidity',
                'nismCertificateUrl', 'nismValidity', 'depositAmount', 'status',
                'logoUrl', 'faviconUrl', 'activePaymentGateway', 'paymentGatewayEnabled',
                'razorpayKeyId', 'razorpayKeySecret', 'cashfreeAppId', 'cashfreeSecretKey',
                'ccavenueMerchantId', 'ccavenueAccessCode', 'ccavenueWorkingKey',
                'stripePublishableKey', 'stripeSecretKey',
                'upiQrEnabled', 'upiId', 'upiPayeeName', 'upiQrImageUrl', 'upiInstructions'
            ];
            allowedFields.forEach(f => {
                if (tenant[f] !== undefined)
                    tenantUpdates[f] = tenant[f];
            });
            if (apiKey)
                tenantUpdates.tenantApiKey = apiKey;
        }
        if (status) {
            tenantUpdates.status = status;
        }
        // Update local Tenant document
        if (Object.keys(tenantUpdates).length > 0) {
            localTenant = await db_1.default.Tenant.findOneAndUpdate({}, { $set: tenantUpdates }, { returnDocument: 'after', upsert: true }).lean();
        }
        // Update Admin User if provided
        if (adminUser) {
            const adminUpdates = {};
            if (adminUser.firstName)
                adminUpdates.firstName = adminUser.firstName;
            if (adminUser.lastName)
                adminUpdates.lastName = adminUser.lastName;
            if (adminUser.mobile)
                adminUpdates.mobile = adminUser.mobile;
            if (adminUser.status)
                adminUpdates.status = adminUser.status;
            if (adminUser.tempPassword)
                adminUpdates.tempPassword = adminUser.tempPassword;
            if (adminUser.passwordHash)
                adminUpdates.passwordHash = adminUser.passwordHash;
            const adminRole = await db_1.default.Role.findOne({ name: 'ADMIN' }).lean();
            if (adminRole) {
                await db_1.default.User.findOneAndUpdate({ roleId: adminRole._id || adminRole.id }, { $set: adminUpdates }, { returnDocument: 'after' });
            }
        }
        // Update permissions if provided
        if (Array.isArray(permissions) && permissions.length > 0 && localTenant) {
            const tenantIdStr = String(localTenant._id || localTenant.id);
            for (const p of permissions) {
                if (p.permissionKey) {
                    await db_1.default.AdminPermission.findOneAndUpdate({ tenantId: tenantIdStr, permissionKey: p.permissionKey }, { $set: { isEnabled: p.isEnabled !== false } }, { upsert: true });
                }
            }
        }
        // Sync SaaS PlatformPlans, TenantSubscriptions & PlatformInvoices into remote central DB
        if (Array.isArray(platformPlans) && platformPlans.length > 0) {
            for (const pp of platformPlans) {
                if (pp?._id) {
                    await db_1.centralModels.PlatformPlan.updateOne({ _id: pp._id }, { $set: pp }, { upsert: true });
                }
            }
        }
        if (Array.isArray(tenantSubscriptions) && tenantSubscriptions.length > 0) {
            const hasActive = tenantSubscriptions.some((s) => s?.status === 'ACTIVE');
            if (hasActive) {
                const activeIds = tenantSubscriptions.filter((s) => s?.status === 'ACTIVE' && s?._id).map((s) => s._id);
                await db_1.centralModels.TenantSubscription.updateMany({ _id: { $nin: activeIds }, status: 'ACTIVE' }, { $set: { status: 'EXPIRED' } });
            }
            for (const sub of tenantSubscriptions) {
                if (sub?._id) {
                    await db_1.centralModels.TenantSubscription.updateOne({ _id: sub._id }, { $set: sub }, { upsert: true });
                }
            }
        }
        if (Array.isArray(platformInvoices) && platformInvoices.length > 0) {
            for (const inv of platformInvoices) {
                if (inv?._id) {
                    await db_1.centralModels.PlatformInvoice.updateOne({ _id: inv._id }, { $set: inv }, { upsert: true });
                }
            }
        }
        if (Array.isArray(platformPlanRequests) && platformPlanRequests.length > 0) {
            for (const pr of platformPlanRequests) {
                if (pr?._id) {
                    await db_1.centralModels.PlatformPlanRequest.updateOne({ _id: pr._id }, { $set: pr }, { upsert: true });
                }
            }
        }
        if (masterApiUrl && typeof masterApiUrl === 'string' && masterApiUrl.trim()) {
            await db_1.centralModels.SystemSetting.updateOne({ key: 'MASTER_API_URL' }, { $set: { key: 'MASTER_API_URL', value: masterApiUrl.trim() } }, { upsert: true }).catch(() => { });
        }
        return res.status(200).json({
            success: true,
            action: action || 'UPDATE',
            message: `Tenant "${localTenant?.companyName || 'Company'}" updated successfully on domain database.`,
            data: localTenant
        });
    }
    catch (error) {
        console.error('Error in syncTenantUpdate API:', error);
        return res.status(500).json({
            success: false,
            message: `Failed to update tenant on domain database: ${error.message}`,
            error: error.message
        });
    }
};
exports.syncTenantUpdate = syncTenantUpdate;
/**
 * Receive a Plan Upgrade Request pushed from a remote company server.
 * POST /api/v1/sync/plan-request
 */
const receivePlanRequestFromTenant = async (req, res) => {
    try {
        const apiKey = req.headers['x-tenant-api-key'] || req.body?.apiKey;
        const incoming = req.body?.request || req.body;
        if (!incoming || !incoming.planId) {
            return res.status(400).json({ success: false, message: 'Invalid plan request payload.' });
        }
        const orClauses = [];
        if (apiKey)
            orClauses.push({ tenantApiKey: apiKey });
        if (incoming.tenantId)
            orClauses.push({ _id: incoming.tenantId }, { tenantId: String(incoming.tenantId) });
        if (incoming.companyDomain)
            orClauses.push({ domainUrl: incoming.companyDomain });
        if (incoming.companyEmail)
            orClauses.push({ email: incoming.companyEmail });
        const company = orClauses.length > 0
            ? await db_1.centralModels.AllCompany.findOne({ $or: orClauses }).lean()
            : null;
        const payloadToSave = {
            ...incoming,
            tenantId: company?._id || incoming.tenantId || null,
            companyName: company?.companyName || incoming.companyName || 'Advisory Firm',
            companyEmail: company?.email || incoming.companyEmail || '',
            companyDomain: company?.domainUrl || incoming.companyDomain || '',
            status: incoming.status || 'PENDING'
        };
        let saved;
        if (incoming._id) {
            saved = await db_1.centralModels.PlatformPlanRequest.findOneAndUpdate({ _id: incoming._id }, { $set: payloadToSave }, { upsert: true, new: true });
        }
        else {
            saved = await db_1.centralModels.PlatformPlanRequest.create(payloadToSave);
        }
        return res.status(200).json({ success: true, data: saved });
    }
    catch (error) {
        console.error('Error receiving plan request from tenant:', error);
        return res.status(500).json({ success: false, message: error.message });
    }
};
exports.receivePlanRequestFromTenant = receivePlanRequestFromTenant;
/**
 * Universal Endpoint to change status (Stop/Start/Suspend/Activate) on the deployed instance.
 * POST /api/v1/sync/status
 */
const syncTenantStatus = async (req, res) => {
    try {
        const { status, action } = req.body;
        const effectiveStatus = (status || (action === 'SUSPEND' ? 'SUSPENDED' : (action === 'ACTIVATE' ? 'ACTIVE' : null)))?.toUpperCase();
        if (!effectiveStatus || !['ACTIVE', 'SUSPENDED', 'DELETED', 'INACTIVE'].includes(effectiveStatus)) {
            return res.status(400).json({
                success: false,
                message: 'Valid status ("ACTIVE", "SUSPENDED", "DELETED") is required.'
            });
        }
        const updatedTenant = await db_1.default.Tenant.findOneAndUpdate({}, { $set: { status: effectiveStatus } }, { returnDocument: 'after' }).lean();
        // Toggle user login access on this instance
        const userStatus = effectiveStatus === 'ACTIVE' ? 'ACTIVE' : 'INACTIVE';
        await db_1.default.User.updateMany({}, { $set: { status: userStatus } });
        return res.status(200).json({
            success: true,
            status: effectiveStatus,
            message: `Tenant status successfully updated to "${effectiveStatus}" on domain database. User access ${effectiveStatus === 'ACTIVE' ? 'restored' : 'restricted'}.`,
            data: updatedTenant
        });
    }
    catch (error) {
        console.error('Error in syncTenantStatus API:', error);
        return res.status(500).json({
            success: false,
            message: `Failed to update tenant status: ${error.message}`,
            error: error.message
        });
    }
};
exports.syncTenantStatus = syncTenantStatus;
/**
 * Universal Endpoint to soft-delete / deactivate the deployed instance.
 * POST /api/v1/sync/delete
 */
const syncTenantDelete = async (req, res) => {
    try {
        const updatedTenant = await db_1.default.Tenant.findOneAndUpdate({}, { $set: { status: 'DELETED', deletedAt: new Date() } }, { returnDocument: 'after' }).lean();
        // Deactivate all users on this instance
        await db_1.default.User.updateMany({}, { $set: { status: 'INACTIVE', deletedAt: new Date() } });
        return res.status(200).json({
            success: true,
            message: 'Tenant successfully marked as DELETED on domain database.',
            data: updatedTenant
        });
    }
    catch (error) {
        console.error('Error in syncTenantDelete API:', error);
        return res.status(500).json({
            success: false,
            message: `Failed to delete tenant: ${error.message}`,
            error: error.message
        });
    }
};
exports.syncTenantDelete = syncTenantDelete;
/**
 * Endpoint to retrieve tenant sync configuration
 * GET /api/v1/sync/config
 */
const getTenantSyncConfig = async (req, res) => {
    try {
        const domainHeader = req.headers['x-tenant-domain'] || req.query.domain;
        const apiKey = req.headers['x-tenant-api-key'] || req.query.apiKey;
        const tenantIdQuery = req.query.tenantId;
        if (!domainHeader && !apiKey && !tenantIdQuery) {
            return res.status(400).json({
                success: false,
                message: 'Domain, API Key, or Tenant ID is required to sync configuration.'
            });
        }
        let tenant = null;
        if (apiKey) {
            tenant = await db_1.default.Tenant.findOne({ tenantApiKey: apiKey }).lean();
        }
        else if (domainHeader) {
            tenant = await db_1.default.Tenant.findOne({
                $or: [
                    { domainUrl: { $regex: domainHeader, $options: 'i' } },
                    { website: { $regex: domainHeader, $options: 'i' } }
                ]
            }).lean();
        }
        else if (tenantIdQuery) {
            tenant = await db_1.default.Tenant.findById(tenantIdQuery).lean();
        }
        if (!tenant) {
            return res.status(404).json({
                success: false,
                message: 'No tenant configuration found for given domain/credentials.'
            });
        }
        const tenantIdStr = String(tenant._id || tenant.id);
        const adminRole = await db_1.default.Role.findOne({ name: 'ADMIN' }).lean();
        let adminUser = null;
        if (adminRole) {
            adminUser = await db_1.default.User.findOne({
                tenantId: tenantIdStr,
                roleId: adminRole._id || adminRole.id
            }).lean();
        }
        const adminPermissions = await db_1.default.AdminPermission.find({
            tenantId: tenantIdStr
        }).lean();
        return res.status(200).json({
            success: true,
            data: {
                tenantId: tenantIdStr,
                companyName: tenant.companyName,
                panelName: tenant.panelName || `${tenant.companyName} Portal`,
                domainUrl: tenant.domainUrl,
                mongoDbUrl: tenant.mongoDbUrl,
                dbName: tenant.dbName,
                status: tenant.status,
                sebiRegistration: tenant.sebiRegistration,
                logoUrl: tenant.logoUrl,
                faviconUrl: tenant.faviconUrl,
                activePaymentGateway: tenant.activePaymentGateway,
                permissions: adminPermissions,
                adminUser: adminUser ? {
                    id: String(adminUser._id || adminUser.id),
                    email: adminUser.email,
                    firstName: adminUser.firstName,
                    lastName: adminUser.lastName,
                    mobile: adminUser.mobile,
                    passwordHash: adminUser.passwordHash,
                    tempPassword: adminUser.tempPassword
                } : null,
                syncedAt: new Date().toISOString()
            }
        });
    }
    catch (error) {
        return res.status(500).json({
            success: false,
            message: 'Failed to sync tenant configuration.',
            error: error.message
        });
    }
};
exports.getTenantSyncConfig = getTenantSyncConfig;
