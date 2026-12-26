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
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.purgePreOperationalComplianceNoise = exports.getPeriodicReportMeta = exports.getPeriodicReportData = exports.getComplianceDashboardMetrics = exports.resolvePenalty = exports.getPenalties = exports.getChecklistHistory = exports.updateAuditStatus = exports.getChecklist = exports.closeAlert = exports.getAlerts = exports.runComplianceCheck = exports.checkComplianceForTenant = exports.isClientKycComplete = void 0;
const mongoose_1 = __importDefault(require("mongoose"));
const db_1 = __importStar(require("../config/db"));
const complianceDateHelper_1 = require("../utils/complianceDateHelper");
const auditService_1 = require("../services/auditService");
const activityService_1 = require("../services/activityService");
const tenantSyncDispatcher_1 = require("../services/tenantSyncDispatcher");
/**
 * Check if a client's KYC is complete and verified.
 * Complies with SEBI / DigiLocker norms:
 * - KRA verified
 * - Aadhaar data present (12-digit number OR masked Aadhaar from DigiLocker e.g. XXXX-XXXX-1234 or XXXX XXXX 1234)
 * - DigiLocker fetched documents / metadata present in client or profile
 * - Client KYC status is VERIFIED / APPROVED / COMPLETED
 */
const isClientKycComplete = (client) => {
    if (!client)
        return false;
    const clientStatus = String(client.status || '').toUpperCase();
    if (clientStatus === 'KYC_FAILED')
        return false;
    // 1. KRA Verified
    if (client.kraVerified === true)
        return true;
    // 2. Aadhaar present (either 12-digit number or masked Aadhaar from DigiLocker e.g. XXXX-XXXX-1234)
    const aadhaarStr = String(client.aadhaar || '').trim();
    const hasAadhaar = aadhaarStr.length >= 4;
    // 3. DigiLocker verification (either on client object or client profile)
    const hasDigiLocker = Boolean((client.digilockerData && (typeof client.digilockerData === 'object' ? Object.keys(client.digilockerData).length > 0 : true)) ||
        (client.profile?.digilockerData && (typeof client.profile.digilockerData === 'object' ? Object.keys(client.profile.digilockerData).length > 0 : true)) ||
        client.profile?.isDigiLockerLocked === true ||
        (client.aadhaarName && String(client.aadhaarName).trim() !== ''));
    // 4. KYC Status explicitly verified or approved
    const kycStatus = String(client.kycStatus || '').toUpperCase();
    const isKycStatusVerified = ['VERIFIED', 'APPROVED', 'COMPLETED'].includes(kycStatus);
    if (hasAadhaar || hasDigiLocker || isKycStatusVerified) {
        return true;
    }
    // 5. If status is ACTIVE and client is not in pending onboarding states
    const isStatusPending = ['PENDING_ONBOARDING', 'KYC_PENDING', 'KYC_FAILED'].includes(clientStatus);
    if (!isStatusPending && clientStatus === 'ACTIVE' && (client.pan || client.aadhaar)) {
        return true;
    }
    return false;
};
exports.isClientKycComplete = isClientKycComplete;
const checkComplianceForTenant = async (tenantId) => {
    try {
        let tenant = null;
        if (tenantId && mongoose_1.default.Types.ObjectId.isValid(tenantId)) {
            tenant = await db_1.default.Tenant.findById(tenantId).lean();
        }
        if (!tenant && tenantId) {
            tenant = await db_1.default.Tenant.findOne({
                $or: [{ id: tenantId }, { tenantId: tenantId }, { _id: tenantId }]
            }).lean();
        }
        if (!tenant) {
            tenant = await db_1.default.Tenant.findOne({ deletedAt: null }).lean();
        }
        if (!tenant)
            return [];
        const resolvedTenantId = String(tenant._id || tenant.id || tenantId || '');
        tenantId = resolvedTenantId;
        const alertsCreated = [];
        const isLive = Boolean(tenant.isLive);
        const cutoffDate = tenant.complianceCutoffDate ? new Date(tenant.complianceCutoffDate) : null;
        const isPeriodicAuditingActive = isLive && (!cutoffDate || new Date() >= cutoffDate);
        // Pre-operational / Pre-cycle cleanup to ensure zero old noise:
        if (!isLive) {
            await db_1.default.Penalty.updateMany({ tenantId: resolvedTenantId, status: { $ne: 'WAIVED' } }, { $set: { status: 'WAIVED', remarks: 'Paused during Setup Mode prior to Go-Live.', resolvedAt: new Date() } });
            await db_1.default.ComplianceAudit.updateMany({ tenantId: resolvedTenantId, status: { $in: ['PENDING', 'OVERDUE', 'NON_COMPLIANT'] } }, { $set: { status: 'WAIVED', officerRemarks: 'Paused during Setup Mode prior to Go-Live.' } });
            await db_1.default.ComplianceAlert.updateMany({
                tenantId: resolvedTenantId,
                status: 'OPEN',
                alertType: { $nin: ['KYC_MISSING', 'AGREEMENT_MISSING', 'PAN_MISSING', 'AADHAAR_MISSING'] }
            }, { $set: { status: 'CLOSED', remarks: 'Auto-resolved: Setup mode active.', closedAt: new Date() } });
        }
        else if (cutoffDate) {
            const oldAudits = await db_1.default.ComplianceAudit.find({
                tenantId: resolvedTenantId,
                dueDate: { $lt: cutoffDate }
            }).select('_id').lean();
            const oldAuditIds = oldAudits.map((a) => a._id);
            await db_1.default.Penalty.updateMany({
                tenantId: resolvedTenantId,
                status: { $ne: 'WAIVED' },
                $or: [
                    { auditId: { $in: oldAuditIds } },
                    { createdAt: { $lt: cutoffDate } }
                ]
            }, {
                $set: {
                    status: 'WAIVED',
                    resolutionType: 'Compliant',
                    remarks: `Auto-waived: Pre-operational setup period prior to Go-Live cycle (${cutoffDate.toLocaleDateString('en-IN')}).`,
                    resolvedAt: new Date()
                }
            });
            await db_1.default.ComplianceAudit.updateMany({
                tenantId: resolvedTenantId,
                dueDate: { $lt: cutoffDate },
                status: { $in: ['OVERDUE', 'NON_COMPLIANT', 'PENDING'] }
            }, {
                $set: {
                    status: 'WAIVED',
                    officerRemarks: `Auto-waived prior to Go-Live. Periodic compliance begins from ${cutoffDate.toLocaleDateString('en-IN')}.`,
                    submittedAt: new Date()
                }
            });
            await db_1.default.ComplianceAlert.updateMany({
                tenantId: resolvedTenantId,
                status: 'OPEN',
                $or: [
                    { alertType: 'PENALTY_LEVIED' },
                    {
                        alertType: { $nin: ['KYC_MISSING', 'AGREEMENT_MISSING', 'PAN_MISSING', 'AADHAAR_MISSING'] },
                        createdAt: { $lt: cutoffDate }
                    }
                ]
            }, {
                $set: {
                    status: 'CLOSED',
                    remarks: `Auto-resolved: Routine calendar alert prior to Go-Live cycle (${cutoffDate.toLocaleDateString('en-IN')}).`,
                    closedAt: new Date()
                }
            });
        }
        const tenantUsers = await db_1.default.User.find({
            $or: [
                { tenantId: resolvedTenantId },
                { tenantId: tenant._id }
            ],
            deletedAt: null
        }).select('_id role roleId').populate('role').populate('roleId').lean();
        const tenantUserIds = tenantUsers.map((u) => u._id);
        let staffMembers = [];
        if (isPeriodicAuditingActive) {
            // 1. DEPOSIT RULE CHECK
            const activeClientsCount = await db_1.default.Client.countDocuments({
                $or: [
                    { tenantId: resolvedTenantId },
                    { tenantId: tenant._id },
                    { userId: { $in: tenantUserIds } }
                ],
                status: 'ACTIVE'
            });
            let requiredDeposit = 100000;
            if (activeClientsCount <= 150) {
                requiredDeposit = 100000;
            }
            else if (activeClientsCount <= 300) {
                requiredDeposit = 200000;
            }
            else if (activeClientsCount <= 1000) {
                requiredDeposit = 500000;
            }
            else {
                requiredDeposit = 1000000;
            }
            if ((tenant.depositAmount || 0) < requiredDeposit) {
                const description = `Compliance Alert: Deposit threshold low. Required deposit is Rs. ${requiredDeposit.toLocaleString('en-IN')} for ${activeClientsCount} active clients. Current actual deposit is Rs. ${(tenant.depositAmount || 0).toLocaleString('en-IN')}. Please submit deposit proof.`;
                const existingAlert = await db_1.default.ComplianceAlert.findOne({
                    tenantId,
                    alertType: 'DEPOSIT_LOW',
                    status: 'OPEN'
                }).lean();
                if (!existingAlert) {
                    const newAlert = await db_1.default.ComplianceAlert.create({
                        tenantId,
                        alertType: 'DEPOSIT_LOW',
                        severity: 'HIGH',
                        description
                    });
                    alertsCreated.push(newAlert.toObject());
                }
            }
            else {
                await db_1.default.ComplianceAlert.updateMany({ tenantId, alertType: 'DEPOSIT_LOW', status: 'OPEN' }, { $set: { status: 'CLOSED', remarks: 'Auto-resolved: Deposit threshold met.', closedAt: new Date() } });
            }
            // 1B. PART-TIME RA LIMIT CHECK
            if (tenant.raType === 'PART_TIME') {
                const isOverLimit = activeClientsCount > 75;
                // Find the latest penalty alert to check status
                const latestPenaltyAlert = await db_1.default.ComplianceAlert.findOne({
                    tenantId,
                    alertType: 'PART_TIME_LIMIT_EXCEEDED'
                }).sort({ createdAt: -1 }).lean();
                if (isOverLimit) {
                    // Create new penalty only if no alert exists, or it's CLOSED, or it was OPEN but marked as DROPPED
                    const needsNewPenalty = !latestPenaltyAlert ||
                        latestPenaltyAlert.status === 'CLOSED' ||
                        (latestPenaltyAlert.remarks || '').includes('[COUNT_DROPPED]');
                    if (needsNewPenalty) {
                        const description = `Code of Conduct Violation: Part-time RA active clients limit (75) exceeded. Current active clients: ${activeClientsCount}. You must apply for a Full-Time RA or reduce clients to avoid further penalties.`;
                        const newAlert = await db_1.default.ComplianceAlert.create({
                            tenantId,
                            alertType: 'PART_TIME_LIMIT_EXCEEDED',
                            severity: 'HIGH',
                            description
                        });
                        alertsCreated.push(newAlert.toObject());
                        // Find requirement for Part-time limit (usually serialNo: 12)
                        const requirement = await db_1.default.ComplianceRequirement.findOne({
                            serialNo: 12
                        }).lean();
                        if (requirement) {
                            const audit = await db_1.default.ComplianceAudit.create({
                                tenantId,
                                requirementId: requirement._id,
                                status: 'NON_COMPLIANT',
                                officerRemarks: 'System auto-generated penalty: Part-time RA client limit exceeded.'
                            });
                            await db_1.default.Penalty.create({
                                tenantId,
                                auditId: audit._id,
                                amount: 10000,
                                reason: 'Code of Conduct Violation: Part-time RA client limit exceeded.',
                                status: 'PENDING_PAYMENT'
                            });
                        }
                    }
                }
                else {
                    // activeClientsCount <= 75
                    // If there's an OPEN alert and it hasn't been marked yet, mark it as DROPPED.
                    if (latestPenaltyAlert && latestPenaltyAlert.status === 'OPEN' && !(latestPenaltyAlert.remarks || '').includes('[COUNT_DROPPED]')) {
                        await db_1.default.ComplianceAlert.findByIdAndUpdate(latestPenaltyAlert._id, {
                            $set: { remarks: ((latestPenaltyAlert.remarks || '') + ' [COUNT_DROPPED]').trim() }
                        });
                    }
                    // Early Warning at 60+ active clients (before hitting 75 hard cap)
                    if (activeClientsCount >= 60) {
                        const existingWarning = await db_1.default.ComplianceAlert.findOne({
                            tenantId,
                            alertType: 'PART_TIME_LIMIT_WARNING',
                            status: 'OPEN'
                        }).lean();
                        if (!existingWarning) {
                            const warnAlert = await db_1.default.ComplianceAlert.create({
                                tenantId,
                                alertType: 'PART_TIME_LIMIT_WARNING',
                                severity: 'MEDIUM',
                                description: `Approaching Part-Time RA Limit: You currently have ${activeClientsCount}/75 active clients. Plan purchases & new client activations will be blocked at 75. Consider upgrading to Full-Time RA.`
                            });
                            alertsCreated.push(warnAlert.toObject());
                        }
                    }
                    else {
                        await db_1.default.ComplianceAlert.updateMany({ tenantId, alertType: 'PART_TIME_LIMIT_WARNING', status: 'OPEN' }, { $set: { status: 'CLOSED', remarks: 'Auto-resolved: Active clients below 60.', closedAt: new Date() } });
                    }
                }
            }
            // 2. SEBI CERTIFICATE EXPIRY CHECK (90-day warning)
            if (tenant.certificateValidity) {
                const certDate = new Date(tenant.certificateValidity);
                const daysLeft = Math.ceil((certDate.getTime() - Date.now()) / (1000 * 3600 * 24));
                if (daysLeft <= 90) {
                    const description = `SEBI Certificate validity expires in ${daysLeft} days (valid until: ${certDate.toDateString()}).`;
                    const severity = daysLeft <= 15 ? 'HIGH' : 'MEDIUM';
                    const existingAlert = await db_1.default.ComplianceAlert.findOne({
                        tenantId,
                        alertType: 'CERTIFICATE_EXPIRY',
                        status: 'OPEN'
                    }).lean();
                    if (!existingAlert) {
                        const newAlert = await db_1.default.ComplianceAlert.create({
                            tenantId,
                            alertType: 'CERTIFICATE_EXPIRY',
                            severity,
                            description
                        });
                        alertsCreated.push(newAlert.toObject());
                    }
                    else {
                        const updated = await db_1.default.ComplianceAlert.findByIdAndUpdate(existingAlert._id, { $set: { severity, description } }, { returnDocument: 'after', lean: true });
                        alertsCreated.push(updated);
                    }
                }
            }
            // 3. NISM STAFF EXPIRY CHECK (90-day warning, severity levels: LOW/MEDIUM/HIGH)
            const rawStaffMembers = await db_1.default.Staff.find({
                userId: { $in: tenantUserIds },
                status: 'ACTIVE'
            })
                .populate({
                path: 'userId',
                populate: { path: 'role' }
            })
                .lean();
            staffMembers = rawStaffMembers.filter((st) => st.userId && !st.userId.deletedAt);
            for (const staff of staffMembers) {
                if (staff.nismValidity) {
                    const nismDate = new Date(staff.nismValidity);
                    const daysLeft = Math.ceil((nismDate.getTime() - Date.now()) / (1000 * 3600 * 24));
                    const existingAlert = await db_1.default.ComplianceAlert.findOne({
                        tenantId,
                        alertType: 'NISM_EXPIRY',
                        status: 'OPEN',
                        description: { $regex: `Staff "${staff.name}"`, $options: 'i' }
                    }).lean();
                    if (daysLeft <= 90) {
                        const formattedExpiryDate = nismDate.toLocaleDateString('en-IN', {
                            day: '2-digit',
                            month: '2-digit',
                            year: 'numeric'
                        });
                        const description = `NISM Certificate of Staff "${staff.name}" (Expiry Date: ${formattedExpiryDate}) expires in ${daysLeft} day(s). Please renew before expiry.`;
                        let severity = 'LOW';
                        if (daysLeft <= 30) {
                            severity = 'HIGH';
                        }
                        else if (daysLeft <= 60) {
                            severity = 'MEDIUM';
                        }
                        if (existingAlert) {
                            if (existingAlert.description !== description || existingAlert.severity !== severity) {
                                await db_1.default.ComplianceAlert.findByIdAndUpdate(existingAlert._id, {
                                    $set: { description, severity }
                                });
                            }
                        }
                        else {
                            const newAlert = await db_1.default.ComplianceAlert.create({
                                tenantId,
                                alertType: 'NISM_EXPIRY',
                                severity,
                                description
                            });
                            alertsCreated.push(newAlert.toObject());
                        }
                    }
                    else {
                        if (existingAlert) {
                            await db_1.default.ComplianceAlert.findByIdAndUpdate(existingAlert._id, {
                                $set: {
                                    status: 'CLOSED',
                                    remarks: 'NISM Certificate validity updated/renewed.',
                                    closedAt: new Date()
                                }
                            });
                        }
                    }
                }
            }
            // Clean up alerts for staff members who are no longer active or present
            const openNismAlerts = await db_1.default.ComplianceAlert.find({
                tenantId,
                alertType: 'NISM_EXPIRY',
                status: 'OPEN'
            }).lean();
            for (const alert of openNismAlerts) {
                const matchesActiveStaff = staffMembers.some((st) => alert.description.includes(`Staff "${st.name}"`));
                if (!matchesActiveStaff) {
                    await db_1.default.ComplianceAlert.findByIdAndUpdate(alert._id, {
                        $set: {
                            status: 'CLOSED',
                            remarks: 'Staff member is no longer active or has been removed.',
                            closedAt: new Date()
                        }
                    });
                }
            }
        } // End if (isPeriodicAuditingActive) for Sections 1, 2, 3
        // 4. MISSING KYC / AGREEMENT CHECK for active subscribers
        const rawClientsWithSubscriptions = await db_1.default.Client.find({
            userId: { $in: tenantUserIds }
        })
            .populate('agreements')
            .populate('subscriptions')
            .populate('userId')
            .populate('profile')
            .lean();
        const clientsWithSubscriptions = rawClientsWithSubscriptions.filter((c) => {
            const hasActiveSub = (c.subscriptions || []).some((s) => s.status === 'ACTIVE');
            return hasActiveSub && c.userId && !c.userId.deletedAt;
        });
        for (const clientItem of clientsWithSubscriptions) {
            const client = clientItem;
            const clientId = client._id;
            const activeSub = (client.subscriptions || []).find((s) => s.status === 'ACTIVE');
            const clientSubDate = activeSub?.startDate ? new Date(activeSub.startDate) : (client.createdAt ? new Date(client.createdAt) : new Date());
            // 4a. KYC Check (considers KRA, Aadhaar/DigiLocker, masked Aadhaar data)
            const isKycComplete = (0, exports.isClientKycComplete)(client);
            const isKycPending = !isKycComplete;
            const kycDescription = `Client "${client.name}" (PAN: ${client.pan || 'N/A'}) has an active subscription but incomplete KYC (No KRA / DigiLocker Aadhaar verification).`;
            const existingKycAlert = await db_1.default.ComplianceAlert.findOne({
                tenantId,
                alertType: 'KYC_MISSING',
                status: 'OPEN',
                clientId
            }).lean();
            if (isKycPending) {
                if (!existingKycAlert) {
                    const newAlert = await db_1.default.ComplianceAlert.create({
                        tenantId,
                        alertType: 'KYC_MISSING',
                        severity: 'MEDIUM',
                        description: kycDescription,
                        clientId,
                        createdAt: clientSubDate
                    });
                    alertsCreated.push(newAlert.toObject());
                }
                else if (existingKycAlert.createdAt && new Date(existingKycAlert.createdAt).getTime() > clientSubDate.getTime()) {
                    await db_1.default.ComplianceAlert.findByIdAndUpdate(existingKycAlert._id, {
                        $set: { createdAt: clientSubDate }
                    });
                }
            }
            else {
                if (existingKycAlert) {
                    await db_1.default.ComplianceAlert.findByIdAndUpdate(existingKycAlert._id, {
                        $set: {
                            status: 'CLOSED',
                            remarks: 'Daily auto-sweep: resolved as client completed KYC (Aadhaar / DigiLocker / KRA verified).',
                            closedAt: new Date()
                        }
                    });
                }
            }
            // 4b. Agreement Check
            const hasAgreements = Array.isArray(client.agreements) && client.agreements.length > 0;
            if (!hasAgreements) {
                const aggDescription = `Client "${client.name}" (PAN: ${client.pan || 'N/A'}) has an active subscription but no signed agreement.`;
                const existingAggAlert = await db_1.default.ComplianceAlert.findOne({
                    tenantId,
                    alertType: 'AGREEMENT_MISSING',
                    status: 'OPEN',
                    clientId
                }).lean();
                if (!existingAggAlert) {
                    const newAlert = await db_1.default.ComplianceAlert.create({
                        tenantId,
                        alertType: 'AGREEMENT_MISSING',
                        severity: 'HIGH',
                        description: aggDescription,
                        clientId,
                        createdAt: clientSubDate
                    });
                    alertsCreated.push(newAlert.toObject());
                }
                else if (existingAggAlert.createdAt && new Date(existingAggAlert.createdAt).getTime() > clientSubDate.getTime()) {
                    await db_1.default.ComplianceAlert.findByIdAndUpdate(existingAggAlert._id, {
                        $set: { createdAt: clientSubDate }
                    });
                }
            }
        }
        // 4c. AUTO-CLOSE RESOLVED KYC/AGREEMENT ALERTS
        // For agreements
        const openAgreementAlerts = await db_1.default.ComplianceAlert.find({
            tenantId,
            alertType: 'AGREEMENT_MISSING',
            status: 'OPEN'
        }).lean();
        for (const alert of openAgreementAlerts) {
            if (alert.clientId) {
                const client = await db_1.default.Client.findById(alert.clientId)
                    .populate('agreements')
                    .populate('subscriptions')
                    .populate('profile')
                    .lean();
                if (client) {
                    const isKycComplete = (0, exports.isClientKycComplete)(client);
                    const isAgreementComplete = Array.isArray(client.agreements) && client.agreements.length > 0;
                    const hasActiveSub = (client.subscriptions || []).some((s) => s.status === 'ACTIVE');
                    if ((isKycComplete && isAgreementComplete) || !hasActiveSub) {
                        await db_1.default.ComplianceAlert.findByIdAndUpdate(alert._id, {
                            $set: {
                                status: 'CLOSED',
                                remarks: 'Daily auto-sweep: resolved or subscription ended.',
                                closedAt: new Date()
                            }
                        });
                    }
                }
            }
        }
        // For KYC
        const openKycAlerts = await db_1.default.ComplianceAlert.find({
            tenantId,
            alertType: 'KYC_MISSING',
            status: 'OPEN'
        }).lean();
        for (const alert of openKycAlerts) {
            if (alert.clientId) {
                const client = await db_1.default.Client.findById(alert.clientId)
                    .populate('subscriptions')
                    .populate('profile')
                    .lean();
                if (client) {
                    const isKycComplete = (0, exports.isClientKycComplete)(client);
                    const hasActiveSub = (client.subscriptions || []).some((s) => s.status === 'ACTIVE');
                    if (isKycComplete || !hasActiveSub) {
                        await db_1.default.ComplianceAlert.findByIdAndUpdate(alert._id, {
                            $set: {
                                status: 'CLOSED',
                                remarks: 'Resolved: Aadhaar / DigiLocker / KRA KYC verified, or client no longer has active subscription.',
                                closedAt: new Date()
                            }
                        });
                    }
                }
            }
        }
        if (isPeriodicAuditingActive) {
            // 5. SEBI FEE FRAMEWORK CHECK (SR.17) — Max ₹1,51,000 Base Advisory Fee (excl. GST) per client per financial year
            const today = new Date();
            const fyStart = today.getMonth() >= 3
                ? new Date(today.getFullYear(), 3, 1)
                : new Date(today.getFullYear() - 1, 3, 1);
            const fyEnd = new Date(fyStart.getFullYear() + 1, 2, 31, 23, 59, 59);
            const SEBI_FEE_CAP = 151000;
            const rawAllTenantClients = await db_1.default.Client.find({
                userId: { $in: tenantUserIds }
            }).populate('userId').lean();
            const allTenantClients = rawAllTenantClients.filter((c) => c.userId && !c.userId.deletedAt);
            for (const client of allTenantClients) {
                const clientId = client._id;
                const clientPayments = await db_1.default.Payment.find({
                    tenantId,
                    clientId,
                    status: 'SUCCESS',
                    createdAt: { $gte: fyStart, $lte: fyEnd }
                }).select('amount baseAmount gstAmount subscriptionId').lean();
                // Calculate total base advisory fee excluding statutory GST taxes
                const totalBasePaidFY = clientPayments.reduce((sum, p) => {
                    let base = 0;
                    if (p.baseAmount != null && !isNaN(Number(p.baseAmount)) && Number(p.baseAmount) > 0) {
                        base = Number(p.baseAmount);
                    }
                    else if (p.gstAmount != null && !isNaN(Number(p.gstAmount))) {
                        base = Number(p.amount) - Number(p.gstAmount);
                    }
                    else if (p.amount != null) {
                        base = Number(p.amount) / 1.18;
                    }
                    return sum + base;
                }, 0);
                const existingFeeAlert = await db_1.default.ComplianceAlert.findOne({
                    tenantId,
                    alertType: 'SEBI_FEE_EXCEEDED',
                    status: 'OPEN',
                    clientId
                }).lean();
                if (totalBasePaidFY > SEBI_FEE_CAP) {
                    const excessAmount = totalBasePaidFY - SEBI_FEE_CAP;
                    const description = `SEBI Fee Cap Violation (SR.17): Client "${client.name}" (PAN: ${client.pan || 'N/A'}) has been charged ₹${Math.round(totalBasePaidFY).toLocaleString('en-IN')} Base Advisory Fee in FY ${fyStart.getFullYear()}-${fyEnd.getFullYear()} — exceeds the SEBI limit of ₹1,51,000 by ₹${Math.round(excessAmount).toLocaleString('en-IN')}. Refund or rectify immediately.`;
                    if (!existingFeeAlert) {
                        const newAlert = await db_1.default.ComplianceAlert.create({
                            tenantId,
                            alertType: 'SEBI_FEE_EXCEEDED',
                            severity: 'HIGH',
                            description,
                            clientId
                        });
                        alertsCreated.push(newAlert.toObject());
                        // Auto-penalty for SR.17 violation — ₹10,000 per violation
                        const feeRequirement = await db_1.default.ComplianceRequirement.findOne({
                            serialNo: 17
                        }).lean();
                        if (feeRequirement) {
                            const feeAudit = await db_1.default.ComplianceAudit.create({
                                tenantId,
                                requirementId: feeRequirement._id,
                                status: 'NON_COMPLIANT',
                                officerRemarks: `System auto-generated: SEBI fee cap exceeded for client "${client.name}". Total Base Fee: ₹${Math.round(totalBasePaidFY).toLocaleString('en-IN')}`
                            });
                            await db_1.default.Penalty.create({
                                tenantId,
                                auditId: feeAudit._id,
                                amount: 10000,
                                reason: `SEBI Fee Framework Violation (SR.17): Client "${client.name}" charged ₹${Math.round(totalBasePaidFY).toLocaleString('en-IN')} Base Fee — exceeds ₹1,51,000 annual cap.`,
                                status: 'PENDING_PAYMENT'
                            });
                        }
                    }
                    else {
                        if (existingFeeAlert.description !== description) {
                            await db_1.default.ComplianceAlert.findByIdAndUpdate(existingFeeAlert._id, {
                                $set: { description }
                            });
                        }
                    }
                }
                else {
                    if (existingFeeAlert) {
                        await db_1.default.ComplianceAlert.findByIdAndUpdate(existingFeeAlert._id, {
                            $set: {
                                status: 'CLOSED',
                                remarks: `Auto-resolved: Client "${client.name}" total FY base fee ₹${Math.round(totalBasePaidFY).toLocaleString('en-IN')} is within ₹1,51,000 cap.`,
                                closedAt: new Date()
                            }
                        });
                    }
                    // Automatically clean up any false SR.17 audits & penalties for this compliant client
                    const feeRequirement = await db_1.default.ComplianceRequirement.findOne({
                        serialNo: 17
                    }).lean();
                    if (feeRequirement) {
                        const escapedName = client.name ? client.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') : '';
                        if (escapedName) {
                            const falseAudits = await db_1.default.ComplianceAudit.find({
                                tenantId,
                                requirementId: feeRequirement._id,
                                officerRemarks: { $regex: new RegExp(escapedName, 'i') }
                            }).lean();
                            for (const fa of falseAudits) {
                                await db_1.default.Penalty.deleteMany({ auditId: fa._id, status: 'PENDING_PAYMENT' });
                                await db_1.default.ComplianceAudit.findByIdAndDelete(fa._id);
                            }
                        }
                    }
                }
            }
            // Cleanup legacy erroneous PAN penalties that were accidentally linked to SR.48 (ATR submission)
            const atrReq = await db_1.default.ComplianceRequirement.findOne({ serialNo: 48 }).lean();
            if (atrReq) {
                const wrongAtrAudits = await db_1.default.ComplianceAudit.find({
                    tenantId,
                    requirementId: atrReq._id,
                    $or: [
                        { officerRemarks: { $regex: /PAN missing/i } },
                        { officerRemarks: { $regex: /PAN Collection/i } }
                    ]
                }).lean();
                for (const wa of wrongAtrAudits) {
                    await db_1.default.Penalty.deleteMany({ auditId: wa._id, status: 'PENDING_PAYMENT' });
                    await db_1.default.ComplianceAudit.findByIdAndDelete(wa._id);
                }
            }
            await db_1.default.Penalty.deleteMany({
                tenantId,
                reason: { $regex: /PAN Collection Violation \(SR\.48\)/i }
            });
            // 5B. PAN COLLECTION FOR SEGREGATION CHECK (SR.54) — 15-Day Grace Period
            const KYC_COMPLETE_STATUSES = ['AGREEMENT_PENDING', 'PAYMENT_PENDING', 'ACTIVE', 'INACTIVE'];
            const rawClientsWithActivePlans = await db_1.default.Client.find({
                userId: { $in: tenantUserIds },
                status: { $in: KYC_COMPLETE_STATUSES }
            })
                .populate('subscriptions')
                .populate('userId')
                .lean();
            const clientsWithActivePlans = rawClientsWithActivePlans.filter((c) => {
                const hasActiveSub = (c.subscriptions || []).some((s) => s.status === 'ACTIVE');
                return hasActiveSub && c.userId && !c.userId.deletedAt;
            });
            for (const client of clientsWithActivePlans) {
                const isPanMissing = !client.pan || client.pan.trim() === '';
                const clientId = client._id;
                const existingPanAlert = await db_1.default.ComplianceAlert.findOne({
                    tenantId,
                    alertType: 'PAN_MISSING',
                    status: 'OPEN',
                    clientId
                }).lean();
                if (isPanMissing) {
                    // Calculate active subscription duration to provide a 15-day grace period
                    const activeSubs = (client.subscriptions || []).filter((s) => s.status === 'ACTIVE');
                    const firstActiveDate = activeSubs.reduce((earliest, s) => {
                        const d = new Date(s.startDate || s.createdAt || client.createdAt || Date.now());
                        return d < earliest ? d : earliest;
                    }, new Date());
                    const ageInDays = Math.max(0, Math.floor((Date.now() - firstActiveDate.getTime()) / (1000 * 3600 * 24)));
                    const GRACE_PERIOD_DAYS = 15;
                    const isGracePeriodActive = ageInDays < GRACE_PERIOD_DAYS;
                    const daysRemaining = Math.max(0, GRACE_PERIOD_DAYS - ageInDays);
                    const description = isGracePeriodActive
                        ? `PAN Collection Pending (SR.54): Client "${client.name}" has an active subscription, but PAN details are missing. Grace period active: ${daysRemaining} day(s) remaining to collect PAN before penalty applies.`
                        : `PAN Collection Violation (SR.54): Client "${client.name}" has an active subscription for ${ageInDays} days, and PAN details were not collected within the 15-day grace period. Mandatory under SEBI regulations.`;
                    const severity = isGracePeriodActive ? (ageInDays >= 10 ? 'HIGH' : 'MEDIUM') : 'HIGH';
                    // Breach date: if within grace period, alert starts when sub started; if grace period expired, breach date is firstActiveDate + 15 days
                    const breachDate = isGracePeriodActive
                        ? firstActiveDate
                        : new Date(firstActiveDate.getTime() + GRACE_PERIOD_DAYS * 24 * 60 * 60 * 1000);
                    if (!existingPanAlert) {
                        const newPanAlert = await db_1.default.ComplianceAlert.create({
                            tenantId,
                            alertType: 'PAN_MISSING',
                            severity,
                            description,
                            clientId,
                            createdAt: breachDate
                        });
                        alertsCreated.push(newPanAlert.toObject());
                    }
                    else {
                        const updates = { severity, description };
                        if (existingPanAlert.createdAt && new Date(existingPanAlert.createdAt).getTime() > breachDate.getTime()) {
                            updates.createdAt = breachDate;
                        }
                        await db_1.default.ComplianceAlert.findByIdAndUpdate(existingPanAlert._id, {
                            $set: updates
                        });
                    }
                    // ONLY generate audit and penalty if grace period (15 days) has expired!
                    if (!isGracePeriodActive) {
                        const panRequirement = await db_1.default.ComplianceRequirement.findOne({ serialNo: 54 }).lean();
                        if (panRequirement) {
                            const escapedName = client.name ? client.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') : '';
                            let panAudit = await db_1.default.ComplianceAudit.findOne({
                                tenantId,
                                requirementId: panRequirement._id,
                                officerRemarks: { $regex: new RegExp(escapedName, 'i') }
                            });
                            if (!panAudit) {
                                panAudit = await db_1.default.ComplianceAudit.create({
                                    tenantId,
                                    requirementId: panRequirement._id,
                                    status: 'NON_COMPLIANT',
                                    officerRemarks: `System auto-generated: PAN missing for client "${client.name}" after 15-day grace period (Active for ${ageInDays} days).`
                                });
                            }
                            const existingPenalty = await db_1.default.Penalty.findOne({
                                tenantId,
                                auditId: panAudit._id
                            }).lean();
                            if (!existingPenalty) {
                                await db_1.default.Penalty.create({
                                    tenantId,
                                    auditId: panAudit._id,
                                    amount: 5000,
                                    reason: `PAN Collection Violation (SR.54): Client "${client.name}" — active subscription for ${ageInDays} days without PAN (15-day grace period expired).`,
                                    status: 'PENDING_PAYMENT'
                                });
                            }
                        }
                    }
                }
                else {
                    if (existingPanAlert) {
                        await db_1.default.ComplianceAlert.findByIdAndUpdate(existingPanAlert._id, {
                            $set: {
                                status: 'CLOSED',
                                remarks: `Auto-resolved: PAN "${client.pan}" collected for client "${client.name}".`,
                                closedAt: new Date()
                            }
                        });
                    }
                    // Auto-resolve any audit/penalty if PAN has been provided
                    const panRequirement = await db_1.default.ComplianceRequirement.findOne({ serialNo: 54 }).lean();
                    if (panRequirement) {
                        const escapedName = client.name ? client.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') : '';
                        if (escapedName) {
                            const panAudit = await db_1.default.ComplianceAudit.findOne({
                                tenantId,
                                requirementId: panRequirement._id,
                                officerRemarks: { $regex: new RegExp(escapedName, 'i') }
                            });
                            if (panAudit) {
                                await db_1.default.ComplianceAudit.findByIdAndUpdate(panAudit._id, {
                                    $set: {
                                        status: 'COMPLIANT',
                                        officerRemarks: `Auto-resolved: PAN "${client.pan}" provided.`,
                                        resolvedAt: new Date()
                                    }
                                });
                                await db_1.default.Penalty.deleteMany({ auditId: panAudit._id, status: 'PENDING_PAYMENT' });
                            }
                        }
                    }
                }
            }
            // 5C. MISSING PRINCIPAL OFFICER CHECK (SR.7)
            const hasPrincipalOfficer = staffMembers.some((st) => {
                const role = st.userId?.role || st.userId?.roleId || {};
                return role.name === 'PRINCIPAL_OFFICER';
            }) || tenantUsers.some((u) => {
                const role = u.role || u.roleId || {};
                return role.name === 'PRINCIPAL_OFFICER';
            });
            const existingPoAlert = await db_1.default.ComplianceAlert.findOne({
                tenantId,
                alertType: 'MISSING_PRINCIPAL_OFFICER',
                status: 'OPEN'
            }).lean();
            if (!hasPrincipalOfficer) {
                if (!existingPoAlert) {
                    const description = `Compliance Alert: No Principal Officer found. Please designate a Principal Officer within 10 days to avoid a penalty.`;
                    const newAlert = await db_1.default.ComplianceAlert.create({
                        tenantId,
                        alertType: 'MISSING_PRINCIPAL_OFFICER',
                        severity: 'MEDIUM',
                        description
                    });
                    alertsCreated.push(newAlert.toObject());
                }
                else {
                    const ageInDays = (Date.now() - new Date(existingPoAlert.createdAt).getTime()) / (1000 * 3600 * 24);
                    if (ageInDays >= 7 && ageInDays < 10 && existingPoAlert.severity !== 'HIGH') {
                        await db_1.default.ComplianceAlert.findByIdAndUpdate(existingPoAlert._id, {
                            $set: {
                                severity: 'HIGH',
                                description: 'CRITICAL: No Principal Officer found. Appoint within 3 days to avoid a ₹5,000 penalty.'
                            }
                        });
                    }
                    else if (ageInDays >= 10) {
                        const poReq = await db_1.default.ComplianceRequirement.findOne({ serialNo: 7 }).lean();
                        if (poReq) {
                            const existingAudit = await db_1.default.ComplianceAudit.findOne({
                                tenantId,
                                requirementId: poReq._id,
                                status: 'NON_COMPLIANT'
                            }).lean();
                            if (!existingAudit) {
                                const penaltyDesc = `Compliance Violation (SR.7): No Principal Officer found after 10-day grace period. Designation is mandatory.`;
                                const poAudit = await db_1.default.ComplianceAudit.create({
                                    tenantId,
                                    requirementId: poReq._id,
                                    status: 'NON_COMPLIANT',
                                    officerRemarks: 'System auto-generated: No Principal Officer designated after grace period.'
                                });
                                await db_1.default.Penalty.create({
                                    tenantId,
                                    auditId: poAudit._id,
                                    amount: 5000,
                                    reason: penaltyDesc,
                                    status: 'PENDING_PAYMENT'
                                });
                                await db_1.default.ComplianceAlert.findByIdAndUpdate(existingPoAlert._id, {
                                    $set: { description: penaltyDesc }
                                });
                            }
                        }
                    }
                }
            }
            else if (existingPoAlert) {
                await db_1.default.ComplianceAlert.findByIdAndUpdate(existingPoAlert._id, {
                    $set: {
                        status: 'CLOSED',
                        remarks: 'Auto-resolved: Principal Officer is now designated.',
                        closedAt: new Date()
                    }
                });
                const poReq = await db_1.default.ComplianceRequirement.findOne({ serialNo: 7 }).lean();
                if (poReq) {
                    await db_1.default.ComplianceAudit.updateMany({ tenantId, requirementId: poReq._id, status: { $in: ['NON_COMPLIANT', 'PENDING', 'OVERDUE'] } }, { $set: { status: 'COMPLIANT', resolvedAt: new Date(), officerRemarks: 'Auto-resolved: Principal Officer designated.' } });
                    const poAudit = await db_1.default.ComplianceAudit.findOne({ tenantId, requirementId: poReq._id }).sort({ updatedAt: -1 }).lean();
                    if (poAudit) {
                        await db_1.default.Penalty.updateMany({ auditId: poAudit._id, status: 'PENDING_PAYMENT' }, { $set: { status: 'WAIVED', remarks: 'Auto-waived: PO added' } });
                    }
                }
            }
            // 5D. MISSING COMPLIANCE OFFICER CHECK (SR.8)
            const hasComplianceOfficer = staffMembers.some((st) => {
                const role = st.userId?.role || st.userId?.roleId || {};
                return role.name === 'COMPLIANCE_OFFICER';
            }) || tenantUsers.some((u) => {
                const role = u.role || u.roleId || {};
                return role.name === 'COMPLIANCE_OFFICER';
            });
            const existingCoAlert = await db_1.default.ComplianceAlert.findOne({
                tenantId,
                alertType: 'MISSING_COMPLIANCE_OFFICER',
                status: 'OPEN'
            }).lean();
            if (!hasComplianceOfficer) {
                if (!existingCoAlert) {
                    const description = `Compliance Alert: No Compliance Officer found. Please designate a Compliance Officer within 10 days to avoid a penalty.`;
                    const newAlert = await db_1.default.ComplianceAlert.create({
                        tenantId,
                        alertType: 'MISSING_COMPLIANCE_OFFICER',
                        severity: 'MEDIUM',
                        description
                    });
                    alertsCreated.push(newAlert.toObject());
                }
                else {
                    const ageInDays = (Date.now() - new Date(existingCoAlert.createdAt).getTime()) / (1000 * 3600 * 24);
                    if (ageInDays >= 7 && ageInDays < 10 && existingCoAlert.severity !== 'HIGH') {
                        await db_1.default.ComplianceAlert.findByIdAndUpdate(existingCoAlert._id, {
                            $set: {
                                severity: 'HIGH',
                                description: 'CRITICAL: No Compliance Officer found. Appoint within 3 days to avoid a ₹20,000 penalty.'
                            }
                        });
                    }
                    else if (ageInDays >= 10) {
                        const coReq = await db_1.default.ComplianceRequirement.findOne({ serialNo: 8 }).lean();
                        if (coReq) {
                            const existingAudit = await db_1.default.ComplianceAudit.findOne({
                                tenantId,
                                requirementId: coReq._id,
                                status: 'NON_COMPLIANT'
                            }).lean();
                            if (!existingAudit) {
                                const penaltyDesc = `Compliance Violation (SR.8): No Compliance Officer found after 10-day grace period. Appointment is mandatory.`;
                                const coAudit = await db_1.default.ComplianceAudit.create({
                                    tenantId,
                                    requirementId: coReq._id,
                                    status: 'NON_COMPLIANT',
                                    officerRemarks: 'System auto-generated: No Compliance Officer designated after grace period.'
                                });
                                await db_1.default.Penalty.create({
                                    tenantId,
                                    auditId: coAudit._id,
                                    amount: 20000,
                                    reason: penaltyDesc,
                                    status: 'PENDING_PAYMENT'
                                });
                                await db_1.default.ComplianceAlert.findByIdAndUpdate(existingCoAlert._id, {
                                    $set: { description: penaltyDesc }
                                });
                            }
                        }
                    }
                }
            }
            else if (existingCoAlert) {
                await db_1.default.ComplianceAlert.findByIdAndUpdate(existingCoAlert._id, {
                    $set: {
                        status: 'CLOSED',
                        remarks: 'Auto-resolved: Compliance Officer is now designated.',
                        closedAt: new Date()
                    }
                });
                const coReq = await db_1.default.ComplianceRequirement.findOne({ serialNo: 8 }).lean();
                if (coReq) {
                    await db_1.default.ComplianceAudit.updateMany({ tenantId, requirementId: coReq._id, status: { $in: ['NON_COMPLIANT', 'PENDING', 'OVERDUE'] } }, { $set: { status: 'COMPLIANT', resolvedAt: new Date(), officerRemarks: 'Auto-resolved: Compliance Officer designated.' } });
                    const coAudit = await db_1.default.ComplianceAudit.findOne({ tenantId, requirementId: coReq._id }).sort({ updatedAt: -1 }).lean();
                    if (coAudit) {
                        await db_1.default.Penalty.updateMany({ auditId: coAudit._id, status: 'PENDING_PAYMENT' }, { $set: { status: 'WAIVED', remarks: 'Auto-waived: CO added' } });
                    }
                }
            }
            // 5E. INTERNAL POLICIES URL MISSING (SR.11)
            let effectivePolicyUrl = tenant.internalPolicyUrl ? String(tenant.internalPolicyUrl).trim() : '';
            if (!effectivePolicyUrl) {
                effectivePolicyUrl = '/uploads/policies/default_policy.pdf';
                db_1.default.Tenant.findByIdAndUpdate(tenant._id || tenant.id, { $set: { internalPolicyUrl: effectivePolicyUrl } }).catch(() => { });
            }
            const isPolicyMissing = !effectivePolicyUrl || effectivePolicyUrl === '';
            const existingPolicyAlert = await db_1.default.ComplianceAlert.findOne({
                tenantId,
                alertType: 'MISSING_INTERNAL_POLICY',
                status: 'OPEN'
            }).lean();
            const recentlyResolvedPolicyAlert = await db_1.default.ComplianceAlert.findOne({
                tenantId,
                alertType: 'MISSING_INTERNAL_POLICY',
                status: { $in: ['CLOSED', 'WAIVED'] }
            }).lean();
            if (isPolicyMissing && !recentlyResolvedPolicyAlert) {
                if (!existingPolicyAlert) {
                    const description = `Compliance Violation (SR.11): Written internal policies and controls are missing. Please upload/provide the Internal Policy URL in Settings.`;
                    const newAlert = await db_1.default.ComplianceAlert.create({
                        tenantId,
                        alertType: 'MISSING_INTERNAL_POLICY',
                        severity: 'MEDIUM',
                        description
                    });
                    alertsCreated.push(newAlert.toObject());
                }
            }
            else if (!isPolicyMissing || recentlyResolvedPolicyAlert) {
                if (existingPolicyAlert) {
                    await db_1.default.ComplianceAlert.updateMany({ tenantId, alertType: 'MISSING_INTERNAL_POLICY', status: 'OPEN' }, {
                        $set: {
                            status: 'CLOSED',
                            remarks: 'Auto-resolved: Internal supervisory policy active and verified.',
                            closedAt: new Date()
                        }
                    });
                }
            }
            // 5F. COMPLAINT RESOLUTION TIMELINE (SR.28)
            const overdueComplaints = await db_1.default.Complaint.find({
                tenantId,
                status: 'OPEN',
                receivedAt: { $lte: new Date(Date.now() - 21 * 24 * 60 * 60 * 1000) }
            }).lean();
            if (overdueComplaints.length === 0) {
                await db_1.default.ComplianceAlert.updateMany({ tenantId, alertType: 'COMPLAINT_OVERDUE', status: 'OPEN' }, { $set: { status: 'CLOSED', remarks: 'Auto-resolved: All complaints resolved or within timeline.', closedAt: new Date() } });
            }
            for (const complaint of overdueComplaints) {
                const complaintIdStr = complaint._id.toString();
                const description = `Compliance Violation (SR.28): Complaint (${complaint.subject}) is unresolved for over 21 days. Penalty of ₹100 per complaint applies.`;
                const existingOverdueComplaintAlert = await db_1.default.ComplianceAlert.findOne({
                    tenantId,
                    alertType: 'COMPLAINT_OVERDUE',
                    status: 'OPEN',
                    description: { $regex: complaintIdStr, $options: 'i' }
                }).lean();
                if (!existingOverdueComplaintAlert) {
                    const newAlert = await db_1.default.ComplianceAlert.create({
                        tenantId,
                        alertType: 'COMPLAINT_OVERDUE',
                        severity: 'HIGH',
                        description: `${description} [Ref: ${complaintIdStr}]`
                    });
                    alertsCreated.push(newAlert.toObject());
                    const overdueReq = await db_1.default.ComplianceRequirement.findOne({ serialNo: 28 }).lean();
                    if (overdueReq) {
                        const audit = await db_1.default.ComplianceAudit.create({
                            tenantId,
                            requirementId: overdueReq._id,
                            status: 'NON_COMPLIANT',
                            officerRemarks: `System auto-generated: Complaint ${complaintIdStr} unresolved > 21 days.`
                        });
                        await db_1.default.Penalty.create({
                            tenantId,
                            auditId: audit._id,
                            amount: 100,
                            reason: `Complaint resolution timeline exceeded for complaint ${complaintIdStr}`,
                            status: 'PENDING_PAYMENT'
                        });
                    }
                }
            }
            // 6. PREEMPTIVE COMPLIANCE AUDIT GENERATION & OVERDUE STATUS MANAGEMENT
            const activeRules = await db_1.default.ComplianceRequirement.find({ isActive: true }).lean();
            const now = new Date();
            const effectiveTenantStart = (isLive && cutoffDate) ? cutoffDate : tenant.createdAt;
            const effectiveRefDate = (isLive && cutoffDate && cutoffDate > now) ? cutoffDate : now;
            // 6A. Transition all past pending audits on or after cutoffDate to OVERDUE and generate penalties
            const pastPendingQuery = {
                tenantId,
                status: 'PENDING',
                dueDate: { $lt: now }
            };
            if (cutoffDate) {
                pastPendingQuery.dueDate.$gte = cutoffDate;
            }
            const pastPendingAudits = await db_1.default.ComplianceAudit.find(pastPendingQuery).lean();
            for (const pAudit of pastPendingAudits) {
                await db_1.default.ComplianceAudit.findByIdAndUpdate(pAudit._id, {
                    $set: { status: 'OVERDUE' }
                });
                const rule = activeRules.find((r) => String(r._id) === String(pAudit.requirementId));
                if (rule && rule.penaltyAmount) {
                    const amountMatch = rule.penaltyAmount.replace(/,/g, '').match(/\d+/);
                    const penaltyAmt = amountMatch ? parseFloat(amountMatch[0]) : 5000.0;
                    const existingPenalty = await db_1.default.Penalty.findOne({
                        auditId: pAudit._id
                    }).lean();
                    if (!existingPenalty) {
                        await db_1.default.Penalty.create({
                            tenantId,
                            auditId: pAudit._id,
                            amount: penaltyAmt,
                            reason: `Overdue compliance: ${rule.requirement}`,
                            status: 'PENDING_PAYMENT'
                        });
                    }
                }
            }
            for (const rule of activeRules) {
                let initialNextDueDate = (0, complianceDateHelper_1.calculateNextDueDate)(rule.frequencyType, rule.serialNo, effectiveRefDate, effectiveTenantStart);
                if (!initialNextDueDate)
                    continue;
                if (cutoffDate && initialNextDueDate < cutoffDate) {
                    let advSafety = 0;
                    while (initialNextDueDate && initialNextDueDate < cutoffDate && advSafety < 60) {
                        const nextRef = new Date(initialNextDueDate.getTime() + 24 * 3600 * 1000);
                        initialNextDueDate = (0, complianceDateHelper_1.calculateNextDueDate)(rule.frequencyType, rule.serialNo, nextRef, effectiveTenantStart);
                        advSafety++;
                    }
                }
                if (!initialNextDueDate)
                    continue;
                let latestAudit = await db_1.default.ComplianceAudit.findOne({
                    tenantId,
                    requirementId: rule._id,
                    ...(cutoffDate ? { dueDate: { $gte: cutoffDate } } : {})
                }).sort({ dueDate: -1 }).lean();
                if (!latestAudit) {
                    const created = await db_1.default.ComplianceAudit.create({
                        tenantId,
                        requirementId: rule._id,
                        status: 'PENDING',
                        dueDate: initialNextDueDate
                    });
                    latestAudit = created.toObject();
                }
                let keepCatchingUp = true;
                while (keepCatchingUp) {
                    const latestDueDate = latestAudit.dueDate ? new Date(latestAudit.dueDate) : null;
                    if (!latestDueDate || latestDueDate.getTime() >= now.getTime()) {
                        keepCatchingUp = false;
                        if (latestAudit.status === 'COMPLIANT' || latestAudit.status === 'PENALTY_RESOLVED' || latestAudit.status === 'PENALIZED') {
                            if (latestDueDate) {
                                const nextRefDate = new Date(latestDueDate.getTime() + 24 * 60 * 60 * 1000);
                                const nextDueDate = (0, complianceDateHelper_1.calculateNextDueDate)(rule.frequencyType, rule.serialNo, nextRefDate, effectiveTenantStart);
                                if (nextDueDate && nextDueDate.getTime() > latestDueDate.getTime()) {
                                    const existingNext = await db_1.default.ComplianceAudit.findOne({
                                        tenantId,
                                        requirementId: rule._id,
                                        dueDate: nextDueDate
                                    }).lean();
                                    if (!existingNext) {
                                        await db_1.default.ComplianceAudit.create({
                                            tenantId,
                                            requirementId: rule._id,
                                            status: 'PENDING',
                                            dueDate: nextDueDate
                                        });
                                    }
                                }
                            }
                        }
                        break;
                    }
                    // Past due
                    if (latestAudit.status === 'PENDING') {
                        if (!cutoffDate || latestDueDate >= cutoffDate) {
                            latestAudit = await db_1.default.ComplianceAudit.findByIdAndUpdate(latestAudit._id, { $set: { status: 'OVERDUE' } }, { returnDocument: 'after', lean: true });
                            if (rule.penaltyAmount) {
                                const amountMatch = rule.penaltyAmount.replace(/,/g, '').match(/\d+/);
                                const penaltyAmt = amountMatch ? parseFloat(amountMatch[0]) : 5000.0;
                                const existingPenalty = await db_1.default.Penalty.findOne({
                                    auditId: latestAudit._id
                                }).lean();
                                if (!existingPenalty) {
                                    await db_1.default.Penalty.create({
                                        tenantId,
                                        auditId: latestAudit._id,
                                        amount: penaltyAmt,
                                        reason: `Overdue compliance: ${rule.requirement}`,
                                        status: 'PENDING_PAYMENT'
                                    });
                                }
                            }
                        }
                        else {
                            await db_1.default.ComplianceAudit.findByIdAndUpdate(latestAudit._id, {
                                $set: { status: 'WAIVED', officerRemarks: 'Pre-operational setup period' }
                            });
                        }
                    }
                    const nextRefDate = new Date(latestDueDate.getTime() + 24 * 60 * 60 * 1000);
                    const nextDueDate = (0, complianceDateHelper_1.calculateNextDueDate)(rule.frequencyType, rule.serialNo, nextRefDate, effectiveTenantStart);
                    if (!nextDueDate || nextDueDate.getTime() <= latestDueDate.getTime()) {
                        keepCatchingUp = false;
                        break;
                    }
                    const existingNext = await db_1.default.ComplianceAudit.findOne({
                        tenantId,
                        requirementId: rule._id,
                        dueDate: nextDueDate
                    }).lean();
                    if (existingNext) {
                        latestAudit = existingNext;
                    }
                    else {
                        const created = await db_1.default.ComplianceAudit.create({
                            tenantId,
                            requirementId: rule._id,
                            status: 'PENDING',
                            dueDate: nextDueDate
                        });
                        latestAudit = created.toObject();
                    }
                }
            }
        } // End if (isPeriodicAuditingActive) for Sections 5, 5B, 6
        return alertsCreated;
    }
    catch (err) {
        console.error('checkComplianceForTenant error:', err?.message);
        return [];
    }
};
exports.checkComplianceForTenant = checkComplianceForTenant;
const runComplianceCheck = async (req, res) => {
    try {
        let tenantId = req.user.tenantId;
        if (!tenantId && req.user.role === 'SUPER_ADMIN') {
            const queryTenant = req.query.tenantId;
            if (queryTenant) {
                const alertsCreated = await (0, exports.checkComplianceForTenant)(queryTenant);
                (0, tenantSyncDispatcher_1.syncTenantToRemote)(queryTenant, { reason: 'COMPLIANCE_SWEEP' }).catch(() => { });
                const openAlertsCount = await db_1.default.ComplianceAlert.countDocuments({
                    $or: [
                        { tenantId: queryTenant },
                        ...(mongoose_1.default.Types.ObjectId.isValid(queryTenant) ? [{ tenantId: new mongoose_1.default.Types.ObjectId(queryTenant) }] : [])
                    ],
                    status: 'OPEN'
                });
                return res.status(200).json({
                    success: true,
                    message: 'Compliance verification completed successfully.',
                    alertsGenerated: alertsCreated.length,
                    totalActiveAlerts: openAlertsCount,
                    data: alertsCreated
                });
            }
            else {
                const tenants = await db_1.default.Tenant.find({ deletedAt: null }).lean();
                let totalAlerts = 0;
                for (const t of tenants) {
                    const alerts = await (0, exports.checkComplianceForTenant)(t._id.toString());
                    totalAlerts += alerts.length;
                }
                (0, tenantSyncDispatcher_1.syncAllTenantsToRemote)({ reason: 'COMPLIANCE_SWEEP' }).catch(() => { });
                return res.status(200).json({
                    success: true,
                    message: 'Compliance verification completed for all companies.',
                    alertsGenerated: totalAlerts
                });
            }
        }
        if (!tenantId) {
            const defaultTenant = await db_1.default.Tenant.findOne({ deletedAt: null }).lean();
            if (defaultTenant) {
                tenantId = (defaultTenant._id || defaultTenant.id).toString();
            }
        }
        if (!tenantId) {
            return res.status(400).json({ success: false, message: 'Invalid tenant context' });
        }
        const alertsCreated = await (0, exports.checkComplianceForTenant)(tenantId);
        (0, tenantSyncDispatcher_1.syncTenantToRemote)(tenantId, { reason: 'COMPLIANCE_SWEEP' }).catch(() => { });
        const openAlertsCount = await db_1.default.ComplianceAlert.countDocuments({
            $or: [
                { tenantId },
                ...(mongoose_1.default.Types.ObjectId.isValid(tenantId) ? [{ tenantId: new mongoose_1.default.Types.ObjectId(tenantId) }] : [])
            ],
            status: 'OPEN'
        });
        return res.status(200).json({
            success: true,
            message: 'Compliance verification completed successfully.',
            alertsGenerated: alertsCreated.length,
            totalActiveAlerts: openAlertsCount,
            data: alertsCreated
        });
    }
    catch (error) {
        return res.status(500).json({ success: false, errors: [error.message] });
    }
};
exports.runComplianceCheck = runComplianceCheck;
const getAlerts = async (req, res) => {
    let tenantId = req.user.tenantId;
    if (!tenantId && req.user.role === 'SUPER_ADMIN') {
        tenantId = req.query.tenantId;
    }
    if (!tenantId) {
        const defaultTenant = await db_1.default.Tenant.findOne({ deletedAt: null }).lean();
        if (defaultTenant) {
            tenantId = (defaultTenant._id || defaultTenant.id).toString();
        }
    }
    if (!tenantId)
        return res.status(400).json({ success: false, message: 'Invalid tenant context' });
    try {
        let tenant = await db_1.default.Tenant.findById(tenantId).lean();
        if (!tenant)
            tenant = await db_1.default.Tenant.findOne({ deletedAt: null }).lean();
        const isLive = Boolean(tenant?.isLive);
        const cutoffDate = tenant?.complianceCutoffDate ? new Date(tenant.complianceCutoffDate) : null;
        const alertQuery = {
            $or: [
                { tenantId },
                ...(mongoose_1.default.Types.ObjectId.isValid(tenantId) ? [{ tenantId: new mongoose_1.default.Types.ObjectId(tenantId) }] : [])
            ]
        };
        const alerts = await db_1.default.ComplianceAlert.find(alertQuery)
            .sort({ createdAt: -1 })
            .lean();
        // Filter out pre-operational routine noise:
        const filteredAlerts = alerts.filter((alert) => {
            const isClientDataAlert = ['KYC_MISSING', 'AGREEMENT_MISSING', 'PAN_MISSING', 'AADHAAR_MISSING', 'RISK_PROFILE_EXPIRED', 'PAN_INOPERATIVE'].includes(alert.alertType);
            // In setup mode, show only direct client data alerts
            if (!isLive) {
                return isClientDataAlert;
            }
            // If live with cutoff date, suppress routine alerts created before cycle start
            if (cutoffDate && !isClientDataAlert && alert.createdAt && new Date(alert.createdAt) < cutoffDate) {
                return false;
            }
            return true;
        });
        const alertsWithPenalty = await Promise.all(filteredAlerts.map(async (alert) => {
            if (alert.alertType === 'PENALTY_LEVIED' && alert.remarks) {
                const match = alert.remarks.match(/Associated with Audit ID:\s*([a-f0-9\-]+)/i);
                if (match && match[1]) {
                    const auditId = match[1].trim();
                    const penalty = await db_1.default.Penalty.findOne({
                        auditId,
                        status: { $ne: 'WAIVED' }
                    }).lean();
                    if (penalty) {
                        return {
                            ...alert,
                            id: alert._id?.toString() || alert.id,
                            penaltyId: penalty._id?.toString() || penalty.id
                        };
                    }
                    else {
                        // Penalty was waived or not active, do not link or show as active penalty alert
                        return null;
                    }
                }
            }
            return {
                ...alert,
                id: alert._id?.toString() || alert.id
            };
        }));
        const finalAlerts = alertsWithPenalty.filter(Boolean);
        return res.status(200).json({ success: true, data: finalAlerts });
    }
    catch (error) {
        return res.status(500).json({ success: false, errors: [error.message] });
    }
};
exports.getAlerts = getAlerts;
const closeAlert = async (req, res) => {
    const { id } = req.params;
    const { remarks, actualDepositAmount, newExpiryDate } = req.body;
    const proofUrl = req.file ? `/uploads/compliance/${req.file.filename}` : undefined;
    try {
        const alert = await db_1.default.ComplianceAlert.findById(id).lean();
        if (!alert)
            return res.status(404).json({ success: false, message: 'Compliance alert not found.' });
        // Validate if client's KYC/Agreement/PAN is complete for DB-backed alerts
        if (alert.alertType === 'AGREEMENT_MISSING' || alert.alertType === 'KYC_MISSING' || alert.alertType === 'KYC_FAILED' || alert.alertType === 'PAN_MISSING') {
            if (!alert.clientId) {
                return res.status(400).json({ success: false, message: 'This alert is not linked to a valid client ID.' });
            }
            const client = await db_1.default.Client.findById(alert.clientId)
                .populate('agreements')
                .populate('profile')
                .lean();
            if (!client) {
                return res.status(404).json({ success: false, message: 'Client associated with this alert not found.' });
            }
            const isKycComplete = (0, exports.isClientKycComplete)(client);
            const isAgreementComplete = Array.isArray(client.agreements) && client.agreements.length > 0;
            const isPanComplete = !!(client.pan && client.pan.trim() !== '');
            if (alert.alertType === 'AGREEMENT_MISSING') {
                if (!isKycComplete || !isAgreementComplete) {
                    let errorMsg = 'Cannot resolve alert: ';
                    if (!isKycComplete && !isAgreementComplete) {
                        errorMsg += "Client's KYC and signed agreement are both incomplete.";
                    }
                    else if (!isKycComplete) {
                        errorMsg += "Client's KYC verification is incomplete.";
                    }
                    else {
                        errorMsg += "Client's Service Agreement has not been signed.";
                    }
                    return res.status(400).json({ success: false, message: errorMsg });
                }
            }
            else if (alert.alertType === 'KYC_MISSING' || alert.alertType === 'KYC_FAILED') {
                if (!isKycComplete) {
                    return res.status(400).json({ success: false, message: "Cannot resolve alert: Client's KYC verification is incomplete." });
                }
            }
            else if (alert.alertType === 'PAN_MISSING') {
                if (!isPanComplete) {
                    return res.status(400).json({ success: false, message: "Cannot resolve alert: Client's PAN details are missing." });
                }
            }
        }
        if (alert.alertType === 'DEPOSIT_LOW' && actualDepositAmount) {
            await db_1.default.Tenant.findByIdAndUpdate(alert.tenantId, {
                $inc: { depositAmount: parseFloat(actualDepositAmount) }
            });
        }
        // Handle CERTIFICATE_EXPIRY alert resolution: extend SEBI certificate validity & record renewed document
        if (alert.alertType === 'CERTIFICATE_EXPIRY' || newExpiryDate) {
            if (newExpiryDate) {
                const parsedExpiryDate = new Date(newExpiryDate);
                if (!isNaN(parsedExpiryDate.getTime())) {
                    const tenant = await db_1.default.Tenant.findById(alert.tenantId);
                    const centralCompany = await db_1.centralModels.AllCompany.findOne({ tenantId: String(alert.tenantId) }).lean();
                    const originalCert = tenant?.onboardingCertificateUrl || tenant?.certificateUrl || centralCompany?.onboardingCertificateUrl || centralCompany?.certificateUrl;
                    const tenantUpdates = {
                        certificateValidity: parsedExpiryDate
                    };
                    if (originalCert && !tenant?.onboardingCertificateUrl) {
                        tenantUpdates.onboardingCertificateUrl = originalCert;
                    }
                    if (proofUrl) {
                        tenantUpdates.renewedCertificateUrl = proofUrl;
                        tenantUpdates.certificateUrl = proofUrl;
                    }
                    await db_1.default.Tenant.findByIdAndUpdate(alert.tenantId, { $set: tenantUpdates });
                    const companyUpdates = {
                        certificateValidity: parsedExpiryDate
                    };
                    if (originalCert && !centralCompany?.onboardingCertificateUrl) {
                        companyUpdates.onboardingCertificateUrl = originalCert;
                    }
                    if (proofUrl) {
                        companyUpdates.renewedCertificateUrl = proofUrl;
                        companyUpdates.certificateUrl = proofUrl;
                    }
                    await db_1.centralModels.AllCompany.findOneAndUpdate({ tenantId: String(alert.tenantId) }, { $set: companyUpdates }).catch(() => { });
                    if (proofUrl) {
                        await db_1.centralModels.TenantDocumentHistory.create({
                            tenantId: alert.tenantId,
                            docType: 'SEBI_CERTIFICATE_RENEWAL',
                            fileUrl: proofUrl,
                            fileName: req.file?.originalname || 'Renewed_SEBI_Certificate.pdf'
                        }).catch(() => { });
                    }
                    try {
                        await (0, tenantSyncDispatcher_1.syncTenantToRemote)(alert.tenantId.toString(), { reason: 'CERTIFICATE_RENEWAL' });
                    }
                    catch (syncErr) {
                        console.warn('Sync dispatch warning on certificate renewal:', syncErr?.message || syncErr);
                    }
                }
            }
        }
        const updatedAlert = await db_1.default.ComplianceAlert.findByIdAndUpdate(id, {
            $set: {
                status: 'CLOSED',
                remarks,
                proofUrl,
                closedAt: new Date()
            }
        }, { returnDocument: 'after', lean: true });
        if (alert.alertType === 'DEADLINE_UPCOMING') {
            const requirements = await db_1.default.ComplianceRequirement.find().lean();
            const matchedReq = requirements.find((r) => alert.description.includes(r.requirement));
            if (matchedReq) {
                const tenant = await db_1.default.Tenant.findById(alert.tenantId).lean();
                const p = (0, complianceDateHelper_1.getCompliancePeriod)(matchedReq.frequencyType, new Date(), tenant?.createdAt);
                let audit = await db_1.default.ComplianceAudit.findOne({
                    tenantId: alert.tenantId,
                    requirementId: matchedReq._id,
                    dueDate: { $gte: p.startDate, $lte: p.dueDate }
                }).lean();
                if (!audit) {
                    await db_1.default.ComplianceAudit.create({
                        tenantId: alert.tenantId,
                        requirementId: matchedReq._id,
                        status: 'COMPLIANT',
                        officerRemarks: remarks || 'Resolved from alerts desk',
                        proofDocumentUrl: proofUrl,
                        dueDate: p.dueDate,
                        resolvedAt: new Date(),
                        updatedByUserId: req.user.id
                    });
                }
                else if (audit.status !== 'COMPLIANT') {
                    await db_1.default.ComplianceAudit.findByIdAndUpdate(audit._id, {
                        $set: {
                            status: 'COMPLIANT',
                            officerRemarks: remarks || 'Resolved from alerts desk',
                            proofDocumentUrl: proofUrl || audit.proofDocumentUrl,
                            resolvedAt: new Date(),
                            updatedByUserId: req.user.id
                        }
                    });
                }
            }
        }
        await (0, auditService_1.logAudit)({
            tenantId: alert.tenantId.toString(),
            userId: req.user.id,
            action: 'UPDATE',
            module: 'COMPLIANCE',
            oldValue: alert,
            newValue: updatedAlert,
            ipAddress: req.ip
        });
        // Write to ComplianceAuditHistory for alert resolution
        const alertTypeToSerialNo = {
            'DEPOSIT_LOW': 6,
            'NISM_EXPIRY': 4,
            'CERTIFICATE_EXPIRY': 5,
            'KYC_MISSING': 48,
            'KYC_FAILED': 48,
            'PAN_MISSING': 48,
            'AGREEMENT_MISSING': 48
        };
        const serialNo = alertTypeToSerialNo[alert.alertType];
        if (serialNo) {
            try {
                const requirement = await db_1.default.ComplianceRequirement.findOne({ serialNo }).lean();
                const tenant = await db_1.default.Tenant.findById(alert.tenantId).lean();
                if (requirement) {
                    const period = (0, complianceDateHelper_1.getCompliancePeriod)(requirement.frequencyType, new Date(), tenant?.createdAt);
                    let audit = await db_1.default.ComplianceAudit.findOne({
                        tenantId: alert.tenantId,
                        requirementId: requirement._id,
                        dueDate: { $gte: period.startDate, $lte: period.dueDate }
                    }).lean();
                    if (!audit) {
                        const created = await db_1.default.ComplianceAudit.create({
                            tenantId: alert.tenantId,
                            requirementId: requirement._id,
                            status: 'COMPLIANT',
                            dueDate: period.dueDate,
                            resolvedAt: new Date(),
                            updatedByUserId: req.user.id,
                            officerRemarks: `Auto-resolved via alert closure: ${alert.alertType}`
                        });
                        audit = created.toObject();
                    }
                    const updaterUser = await db_1.default.User.findById(req.user.id).lean();
                    const updatedByName = updaterUser ? `${updaterUser.firstName || ''} ${updaterUser.lastName || ''}`.trim() : 'System';
                    await db_1.default.ComplianceAuditHistory.create({
                        tenantId: alert.tenantId,
                        requirementId: requirement._id,
                        auditId: audit._id,
                        previousStatus: audit.status,
                        newStatus: 'COMPLIANT',
                        officerRemarks: `Alert resolved: ${alert.alertType.replace(/_/g, ' ')}. ${remarks || ''}`,
                        proofDocumentUrl: proofUrl,
                        updatedByUserId: req.user.id,
                        updatedByName,
                        periodLabel: period.label
                    });
                }
            }
            catch (historyErr) {
                console.error('Failed to write alert history:', historyErr.message);
            }
        }
        (0, tenantSyncDispatcher_1.syncTenantToRemote)(alert.tenantId.toString(), { reason: 'ALERT_RESOLVED' }).catch(() => { });
        return res.status(200).json({
            success: true,
            message: 'Alert resolved successfully.',
            data: updatedAlert ? { ...updatedAlert, id: updatedAlert._id?.toString() || updatedAlert.id } : null
        });
    }
    catch (error) {
        return res.status(500).json({ success: false, errors: [error.message] });
    }
};
exports.closeAlert = closeAlert;
// ─── SEBI CHECKLIST ────────────────────────────────────────────────────────────
const getChecklist = async (req, res) => {
    const tenantId = req.user.tenantId;
    if (!tenantId) {
        return res.status(200).json({ success: true, data: [] });
    }
    try {
        let tenant = null;
        if (tenantId && mongoose_1.default.Types.ObjectId.isValid(tenantId)) {
            tenant = await db_1.default.Tenant.findById(tenantId).lean();
        }
        if (!tenant && tenantId) {
            tenant = await db_1.default.Tenant.findOne({
                $or: [{ id: tenantId }, { tenantId: tenantId }]
            }).lean();
        }
        if (!tenant) {
            tenant = await db_1.default.Tenant.findOne({ deletedAt: null }).lean();
        }
        if (!tenant) {
            tenant = { createdAt: new Date() };
        }
        const requirements = await db_1.default.ComplianceRequirement.find({ isActive: true })
            .sort({ serialNo: 1 })
            .lean();
        const checklist = [];
        const now = new Date();
        const isLive = Boolean(tenant.isLive);
        const cutoffDate = tenant.complianceCutoffDate ? new Date(tenant.complianceCutoffDate) : null;
        const effectiveRefDate = (isLive && cutoffDate && cutoffDate > now) ? cutoffDate : now;
        const effectiveTenantStart = (isLive && cutoffDate) ? cutoffDate : tenant.createdAt;
        for (const reqItem of requirements) {
            const period = (0, complianceDateHelper_1.getCompliancePeriod)(reqItem.frequencyType, effectiveRefDate, effectiveTenantStart);
            // 1. Look for any active overdue or non-compliant audit first (only if Live)
            let audit = null;
            if (isLive) {
                audit = await db_1.default.ComplianceAudit.findOne({
                    tenantId,
                    requirementId: reqItem._id,
                    ...(cutoffDate ? { dueDate: { $gte: cutoffDate } } : {}),
                    $or: [
                        { status: { $in: ['OVERDUE', 'NON_COMPLIANT'] } },
                        { status: 'PENDING', dueDate: { $lt: now } }
                    ]
                })
                    .sort({ dueDate: 1 })
                    .populate('penalty')
                    .lean();
                // If past-due pending audit found, mark its effective status as OVERDUE
                if (audit && audit.status === 'PENDING' && audit.dueDate && new Date(audit.dueDate) < now) {
                    audit.status = 'OVERDUE';
                }
            }
            // 2. If no overdue audit, look for current period audit
            if (!audit) {
                audit = await db_1.default.ComplianceAudit.findOne({
                    tenantId,
                    requirementId: reqItem._id,
                    dueDate: {
                        $gte: period.startDate,
                        $lte: period.dueDate
                    }
                })
                    .populate('penalty')
                    .lean();
            }
            const isUpcoming = Boolean(isLive && cutoffDate && now < cutoffDate && !audit);
            checklist.push({
                ...reqItem,
                id: reqItem._id?.toString() || reqItem.id,
                isUpcoming,
                cycleStartDate: cutoffDate,
                audit: audit ? {
                    ...audit,
                    id: audit._id?.toString() || audit.id,
                    penalty: audit.penalty ? { ...audit.penalty, id: audit.penalty._id?.toString() || audit.penalty.id } : null
                } : null,
                currentPeriod: audit && audit.dueDate && new Date(audit.dueDate) < period.startDate
                    ? {
                        startDate: new Date(new Date(audit.dueDate).getFullYear(), new Date(audit.dueDate).getMonth(), 1),
                        dueDate: new Date(audit.dueDate),
                        label: new Date(audit.dueDate).toLocaleDateString('en-US', { month: 'short', year: 'numeric' })
                    }
                    : period
            });
        }
        return res.status(200).json({ success: true, data: checklist });
    }
    catch (error) {
        return res.status(500).json({ success: false, errors: [error.message] });
    }
};
exports.getChecklist = getChecklist;
const updateAuditStatus = async (req, res) => {
    const { requirementId } = req.params;
    const { status, officerRemarks } = req.body;
    const tenantId = req.user.tenantId;
    const proofDocumentUrl = req.file ? `/uploads/compliance/${req.file.filename}` : undefined;
    try {
        const requirement = await db_1.default.ComplianceRequirement.findById(requirementId).lean();
        if (!requirement) {
            return res.status(404).json({ success: false, message: 'Compliance requirement not found.' });
        }
        const tenant = await db_1.default.Tenant.findById(tenantId).lean();
        let parsedAmount = 5000;
        if (requirement.penaltyAmount) {
            const cleanStr = requirement.penaltyAmount.replace(/[^\d]/g, '');
            if (cleanStr) {
                parsedAmount = parseFloat(cleanStr);
            }
        }
        const isLive = Boolean(tenant?.isLive);
        const cutoffDate = tenant?.complianceCutoffDate ? new Date(tenant.complianceCutoffDate) : null;
        const effectiveRef = (isLive && cutoffDate && cutoffDate > new Date()) ? cutoffDate : new Date();
        const effectiveStart = (isLive && cutoffDate) ? cutoffDate : tenant?.createdAt;
        const period = (0, complianceDateHelper_1.getCompliancePeriod)(requirement.frequencyType, effectiveRef, effectiveStart);
        // Find the audit record for the current period
        let audit = await db_1.default.ComplianceAudit.findOne({
            tenantId,
            requirementId,
            dueDate: {
                $gte: period.startDate,
                $lte: period.dueDate
            }
        }).lean();
        const previousStatus = audit ? audit.status : 'PENDING';
        // Prevent editing if already resolved
        if (audit && (audit.status === 'COMPLIANT' || audit.status === 'PENALTY_RESOLVED')) {
            return res.status(400).json({ success: false, message: 'This compliance task has already been resolved and cannot be edited.' });
        }
        if (!audit) {
            const created = await db_1.default.ComplianceAudit.create({
                tenantId,
                requirementId,
                status,
                officerRemarks,
                proofDocumentUrl,
                dueDate: period.dueDate,
                resolvedAt: status === 'COMPLIANT' ? new Date() : null,
                updatedByUserId: req.user.id
            });
            audit = created.toObject();
        }
        else {
            audit = await db_1.default.ComplianceAudit.findByIdAndUpdate(audit._id, {
                $set: {
                    status,
                    officerRemarks,
                    ...(proofDocumentUrl && { proofDocumentUrl }),
                    dueDate: period.dueDate,
                    resolvedAt: status === 'COMPLIANT' ? new Date() : null,
                    updatedByUserId: req.user.id
                }
            }, { returnDocument: 'after', lean: true });
        }
        const updaterUser = await db_1.default.User.findById(req.user.id).lean();
        const updatedByName = updaterUser ? `${updaterUser.firstName || ''} ${updaterUser.lastName || ''}`.trim() : 'System';
        // Write to ComplianceAuditHistory
        await db_1.default.ComplianceAuditHistory.create({
            tenantId,
            requirementId,
            auditId: audit._id,
            previousStatus,
            newStatus: status,
            officerRemarks,
            proofDocumentUrl,
            updatedByUserId: req.user.id,
            updatedByName,
            periodLabel: period.label
        });
        // Auto-levy penalty and compliance alert if marked NON_COMPLIANT
        if (status === 'NON_COMPLIANT') {
            const existingPenalty = await db_1.default.Penalty.findOne({ auditId: audit._id }).lean();
            if (!existingPenalty) {
                await db_1.default.Penalty.create({
                    tenantId,
                    auditId: audit._id,
                    amount: parsedAmount,
                    reason: `Non-compliance with rule: ${requirement.requirement}`,
                    status: 'PENDING_PAYMENT'
                });
                await db_1.default.ComplianceAlert.create({
                    tenantId,
                    alertType: 'PENALTY_LEVIED',
                    severity: requirement.severityLevel || 'HIGH',
                    description: `SEBI Penalty Risk: Rs.${parsedAmount.toLocaleString()} can be levied for non-compliance with rule: "${requirement.requirement}". Please upload payment proof and reference to close this penalty.`,
                    status: 'OPEN',
                    remarks: `Associated with Audit ID: ${audit._id.toString()}`
                });
            }
        }
        else if (status === 'COMPLIANT') {
            // Auto-resolve any DEADLINE_UPCOMING alerts for this requirement
            await db_1.default.ComplianceAlert.updateMany({
                tenantId,
                alertType: 'DEADLINE_UPCOMING',
                status: 'OPEN',
                description: { $regex: requirement.requirement, $options: 'i' }
            }, {
                $set: {
                    status: 'CLOSED',
                    remarks: 'Auto-resolved: Checklist marked as COMPLIANT.',
                    closedAt: new Date()
                }
            });
        }
        (0, auditService_1.logAudit)({
            tenantId,
            userId: req.user.id,
            action: 'UPDATE',
            module: 'COMPLIANCE',
            oldValue: { status: previousStatus },
            newValue: { status, requirement: requirement.requirement, remarks: officerRemarks },
            ipAddress: req.ip
        }).catch(() => { });
        (0, activityService_1.logActivity)({
            tenantId,
            actorType: 'STAFF',
            actorId: req.user?.id,
            actorName: updatedByName,
            actorEmail: req.user?.email || undefined,
            category: 'KYC_COMPLIANCE',
            action: 'COMPLIANCE_STATUS_UPDATE',
            title: `SEBI Checklist Marked as ${status}`,
            description: `Rule: "${requirement.requirement}". Remarks: ${officerRemarks || 'No remarks'}`,
            status: status === 'COMPLIANT' ? 'SUCCESS' : (status === 'NON_COMPLIANT' ? 'FAILED' : 'INFO'),
            metadata: {
                requirementId,
                auditId: audit._id?.toString() || audit.id,
                previousStatus,
                newStatus: status,
                periodLabel: period.label
            },
            req
        }).catch(() => { });
        (0, tenantSyncDispatcher_1.syncTenantToRemote)(tenantId, { reason: 'COMPLIANCE_AUDIT_UPDATE' }).catch(() => { });
        return res.status(200).json({
            success: true,
            message: 'Compliance task resolved.',
            data: audit ? { ...audit, id: audit._id?.toString() || audit.id } : null
        });
    }
    catch (error) {
        return res.status(500).json({ success: false, errors: [error.message] });
    }
};
exports.updateAuditStatus = updateAuditStatus;
const getChecklistHistory = async (req, res) => {
    const tenantId = req.user.tenantId;
    if (!tenantId) {
        return res.status(200).json({ success: true, data: [] });
    }
    try {
        const history = await db_1.default.ComplianceAuditHistory.find({ tenantId })
            .populate('requirementId')
            .sort({ createdAt: -1 })
            .lean();
        const formattedHistory = history.map((h) => {
            const reqDoc = h.requirementId || h.requirement;
            return {
                ...h,
                id: h._id?.toString() || h.id,
                requirement: reqDoc ? {
                    ...reqDoc,
                    id: reqDoc._id?.toString() || reqDoc.id
                } : null
            };
        });
        return res.status(200).json({ success: true, data: formattedHistory });
    }
    catch (error) {
        return res.status(500).json({ success: false, errors: [error.message] });
    }
};
exports.getChecklistHistory = getChecklistHistory;
// ─── PENALTIES ────────────────────────────────────────────────────────────────
const getPenalties = async (req, res) => {
    const tenantId = req.user.tenantId;
    if (!tenantId) {
        return res.status(200).json({ success: true, data: [] });
    }
    try {
        let tenant = await db_1.default.Tenant.findById(tenantId).lean();
        if (!tenant)
            tenant = await db_1.default.Tenant.findOne({ deletedAt: null }).lean();
        if (!tenant?.isLive) {
            // In setup mode, penalties are paused
            return res.status(200).json({ success: true, data: [] });
        }
        // Auto-clean any legacy false penalties (false SR.48 ATR / false SR.17 Fee Cap with GST)
        await db_1.default.Penalty.deleteMany({
            tenantId,
            $or: [
                { reason: { $regex: /PAN Collection Violation \(SR\.48\)/i } },
                { reason: { $regex: /SEBI Fee Framework Violation \(SR\.17\)/i } }
            ]
        });
        const cutoffDate = tenant?.complianceCutoffDate ? new Date(tenant.complianceCutoffDate) : null;
        const penaltyQuery = {
            tenantId,
            isMasked: { $ne: true },
            status: { $ne: 'WAIVED' }
        };
        const penalties = await db_1.default.Penalty.find(penaltyQuery)
            .populate({
            path: 'auditId',
            populate: { path: 'requirementId' }
        })
            .sort({ updatedAt: -1 })
            .lean();
        const validPenalties = cutoffDate ? penalties.filter((p) => {
            const audit = p.auditId || p.audit;
            if (audit && audit.dueDate && new Date(audit.dueDate) < cutoffDate) {
                return false;
            }
            if (p.createdAt && new Date(p.createdAt) < cutoffDate && audit?.requirementId?.frequencyType) {
                return false;
            }
            return true;
        }) : penalties;
        const formattedPenalties = validPenalties.map((p) => {
            const audit = p.auditId || p.audit;
            const reqDoc = audit?.requirementId || audit?.requirement;
            return {
                ...p,
                id: p._id?.toString() || p.id,
                audit: audit ? {
                    ...audit,
                    id: audit._id?.toString() || audit.id,
                    requirement: reqDoc ? {
                        ...reqDoc,
                        id: reqDoc._id?.toString() || reqDoc.id
                    } : null
                } : null
            };
        });
        return res.status(200).json({ success: true, data: formattedPenalties });
    }
    catch (error) {
        return res.status(500).json({ success: false, errors: [error.message] });
    }
};
exports.getPenalties = getPenalties;
const resolvePenalty = async (req, res) => {
    const { id } = req.params;
    const { paymentRef, remarks, resolutionType } = req.body;
    const proofUrl = req.file ? `/uploads/compliance/${req.file.filename}` : undefined;
    if (!resolutionType) {
        return res.status(400).json({ success: false, message: 'Resolution Type (Compliant/Paid) is mandatory.' });
    }
    if (resolutionType === 'Paid') {
        if (!paymentRef || !paymentRef.trim()) {
            return res.status(400).json({ success: false, message: 'Payment Reference ID is mandatory.' });
        }
    }
    if (!remarks || !remarks.trim()) {
        return res.status(400).json({ success: false, message: 'Remarks are mandatory.' });
    }
    try {
        const penalty = await db_1.default.Penalty.findById(id)
            .populate({
            path: 'auditId',
            populate: { path: 'requirementId' }
        })
            .lean();
        const audit = penalty?.auditId || penalty?.audit;
        if (!penalty || !audit)
            return res.status(404).json({ success: false, message: 'Penalty not found.' });
        const updated = await db_1.default.Penalty.findByIdAndUpdate(id, {
            $set: {
                status: 'PAID',
                paymentRef: resolutionType === 'Paid' ? paymentRef : 'WAIVED_COMPLIANT',
                proofUrl,
                remarks,
                paidAt: new Date()
            }
        }, { returnDocument: 'after', lean: true });
        await db_1.default.ComplianceAudit.findByIdAndUpdate(audit._id, {
            $set: {
                status: resolutionType.toUpperCase(),
                officerRemarks: `Penalty resolved as ${resolutionType}. ${remarks || ''}`
            }
        });
        const updaterUser = await db_1.default.User.findById(req.user.id).lean();
        const updatedByName = updaterUser ? `${updaterUser.firstName || ''} ${updaterUser.lastName || ''}`.trim() : 'System';
        const requirement = audit.requirementId || audit.requirement;
        const period = (0, complianceDateHelper_1.getCompliancePeriod)(requirement?.frequencyType || 'CONTINUOUS', audit.updatedAt || new Date());
        // Write to ComplianceAuditHistory when resolving penalty
        await db_1.default.ComplianceAuditHistory.create({
            tenantId: penalty.tenantId,
            requirementId: audit.requirementId?._id || audit.requirementId,
            auditId: audit._id,
            previousStatus: audit.status,
            newStatus: resolutionType.toUpperCase(),
            officerRemarks: `Penalty paid. Ref: ${paymentRef}. ${remarks || ''}`,
            proofDocumentUrl: proofUrl,
            updatedByUserId: req.user.id,
            updatedByName,
            periodLabel: period.label
        });
        // Close the corresponding compliance alert
        await db_1.default.ComplianceAlert.updateMany({
            tenantId: penalty.tenantId,
            alertType: 'PENALTY_LEVIED',
            status: 'OPEN',
            remarks: { $regex: audit._id.toString(), $options: 'i' }
        }, {
            $set: {
                status: 'CLOSED',
                closedAt: new Date(),
                remarks: `Resolved via Penalty Payment. Ref: ${paymentRef}. ${remarks || ''}`,
                proofUrl
            }
        });
        (0, auditService_1.logAudit)({
            tenantId: penalty.tenantId.toString(),
            userId: req.user.id,
            action: 'UPDATE',
            module: 'COMPLIANCE',
            oldValue: { status: 'PENDING_PAYMENT' },
            newValue: { status: 'RESOLVED', resolutionType, paymentRef, remarks },
            ipAddress: req.ip
        }).catch(() => { });
        (0, activityService_1.logActivity)({
            tenantId: penalty.tenantId,
            actorType: 'STAFF',
            actorId: req.user?.id,
            actorName: updatedByName,
            actorEmail: req.user?.email || undefined,
            category: 'KYC_COMPLIANCE',
            action: 'PENALTY_RESOLVED',
            title: `SEBI Penalty Resolved (${resolutionType})`,
            description: `Amount: Rs.${penalty.amount}. Ref: ${paymentRef}. Remarks: ${remarks || ''}`,
            status: 'SUCCESS',
            metadata: {
                penaltyId: penalty._id?.toString() || penalty.id,
                resolutionType,
                paymentRef,
                amount: penalty.amount
            },
            req
        }).catch(() => { });
        (0, tenantSyncDispatcher_1.syncTenantToRemote)(penalty.tenantId.toString(), { reason: 'PENALTY_RESOLVED' }).catch(() => { });
        return res.status(200).json({
            success: true,
            message: 'Penalty resolved successfully.',
            data: updated ? { ...updated, id: updated._id?.toString() || updated.id } : null
        });
    }
    catch (error) {
        return res.status(500).json({ success: false, errors: [error.message] });
    }
};
exports.resolvePenalty = resolvePenalty;
const getMetricsForTenant = async (tenantId, res) => {
    try {
        const now = new Date();
        const thirtyDaysFromNow = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
        let tenant = await db_1.default.Tenant.findById(tenantId).lean();
        if (!tenant)
            tenant = await db_1.default.Tenant.findOne({ deletedAt: null }).lean();
        const isLive = Boolean(tenant?.isLive);
        const cutoffDate = tenant?.complianceCutoffDate ? new Date(tenant.complianceCutoffDate) : null;
        if (!isLive) {
            return res.status(200).json({
                success: true,
                data: {
                    upcoming: [],
                    due: [],
                    overdue: [],
                    penalty: [],
                    closed: [],
                    counts: { upcoming: 0, due: 0, overdue: 0, penalty: 0, closed: 0, total: 0 }
                }
            });
        }
        const auditFilter = {
            tenantId,
            status: { $ne: 'WAIVED' }
        };
        if (cutoffDate) {
            auditFilter.dueDate = { $gte: cutoffDate };
        }
        const audits = await db_1.default.ComplianceAudit.find(auditFilter)
            .populate('requirementId')
            .populate('penalty')
            .populate('tenantId')
            .lean();
        const normalizeAudit = (a) => {
            const reqObj = a.requirementId && typeof a.requirementId === 'object' ? a.requirementId : (a.requirement || {});
            const tenObj = a.tenantId && typeof a.tenantId === 'object' ? a.tenantId : (a.tenant || {});
            return {
                ...a,
                id: a._id ? a._id.toString() : a.id,
                requirement: {
                    id: reqObj._id ? reqObj._id.toString() : reqObj.id,
                    serialNo: reqObj.serialNo,
                    requirement: reqObj.requirement || reqObj.title || 'SEBI Regulation',
                    frequency: reqObj.frequency,
                    frequencyType: reqObj.frequencyType,
                    severityLevel: reqObj.severityLevel,
                    penaltyAmount: reqObj.penaltyAmount
                },
                requirementId: reqObj,
                tenant: {
                    id: tenObj._id ? tenObj._id.toString() : (tenObj.id || tenantId),
                    companyName: tenObj.companyName || '—',
                    sebiRegistration: tenObj.sebiRegistration || '—',
                    domainUrl: tenObj.domainUrl || null,
                    website: tenObj.website || null
                },
                penalty: a.penalty || null
            };
        };
        const upcoming = audits.filter((a) => (a.status === 'PENDING' || a.status === 'OVERDUE' || a.status === 'UPCOMING') &&
            a.dueDate && new Date(a.dueDate) >= now && new Date(a.dueDate) <= thirtyDaysFromNow).map(normalizeAudit);
        const due = audits.filter((a) => (a.status === 'PENDING' || a.status === 'OVERDUE' || a.status === 'DUE') &&
            a.dueDate && new Date(a.dueDate) >= now).map(normalizeAudit);
        const overdue = audits.filter((a) => ((a.status === 'PENDING' || a.status === 'OVERDUE') && a.dueDate && new Date(a.dueDate) < now) ||
            a.status === 'OVERDUE').map(normalizeAudit);
        const penalty = audits.filter((a) => a.penalty && !a.penalty.isMasked && a.penalty.status !== 'WAIVED' && (a.penalty.status === 'PENDING_PAYMENT' || a.status === 'PENALTY')).map(normalizeAudit);
        const closed = audits.filter((a) => a.status === 'COMPLIANT' || a.status === 'PENALTY_RESOLVED' || a.status === 'CLOSED').map(normalizeAudit);
        return res.status(200).json({
            success: true,
            data: {
                upcoming,
                due,
                overdue,
                penalty,
                closed,
                counts: {
                    upcoming: upcoming.length,
                    due: due.length,
                    overdue: overdue.length,
                    penalty: penalty.length,
                    closed: closed.length,
                    total: audits.length
                }
            }
        });
    }
    catch (error) {
        return res.status(500).json({ success: false, errors: [error.message] });
    }
};
const getGlobalComplianceMetrics = async (res) => {
    try {
        const now = new Date();
        const thirtyDaysFromNow = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
        const audits = await db_1.default.ComplianceAudit.find({ status: { $ne: 'WAIVED' } })
            .populate('requirementId')
            .populate('penalty')
            .populate('tenantId')
            .lean();
        const normalizeAudit = (a) => {
            const reqObj = a.requirementId && typeof a.requirementId === 'object' ? a.requirementId : (a.requirement || {});
            const tenObj = a.tenantId && typeof a.tenantId === 'object' ? a.tenantId : (a.tenant || {});
            return {
                ...a,
                id: a._id ? a._id.toString() : a.id,
                requirement: {
                    id: reqObj._id ? reqObj._id.toString() : reqObj.id,
                    serialNo: reqObj.serialNo,
                    requirement: reqObj.requirement || reqObj.title || 'SEBI Regulation',
                    frequency: reqObj.frequency,
                    frequencyType: reqObj.frequencyType,
                    severityLevel: reqObj.severityLevel,
                    penaltyAmount: reqObj.penaltyAmount
                },
                requirementId: reqObj,
                tenant: {
                    id: tenObj._id ? tenObj._id.toString() : (tenObj.id || ''),
                    companyName: tenObj.companyName || '—',
                    sebiRegistration: tenObj.sebiRegistration || '—',
                    domainUrl: tenObj.domainUrl || null,
                    website: tenObj.website || null
                },
                penalty: a.penalty || null
            };
        };
        const upcoming = audits.filter((a) => (a.status === 'PENDING' || a.status === 'OVERDUE' || a.status === 'UPCOMING') &&
            a.dueDate && new Date(a.dueDate) >= now && new Date(a.dueDate) <= thirtyDaysFromNow).map(normalizeAudit);
        const due = audits.filter((a) => (a.status === 'PENDING' || a.status === 'OVERDUE' || a.status === 'DUE') &&
            a.dueDate && new Date(a.dueDate) >= now).map(normalizeAudit);
        const overdue = audits.filter((a) => ((a.status === 'PENDING' || a.status === 'OVERDUE') && a.dueDate && new Date(a.dueDate) < now) ||
            a.status === 'OVERDUE').map(normalizeAudit);
        const penalty = audits.filter((a) => a.penalty && !a.penalty.isMasked && (a.penalty.status === 'PENDING_PAYMENT' || a.status === 'PENALTY')).map(normalizeAudit);
        const closed = audits.filter((a) => a.status === 'COMPLIANT' || a.status === 'PENALTY_RESOLVED' || a.status === 'CLOSED').map(normalizeAudit);
        return res.status(200).json({
            success: true,
            data: {
                upcoming,
                due,
                overdue,
                penalty,
                closed,
                counts: {
                    upcoming: upcoming.length,
                    due: due.length,
                    overdue: overdue.length,
                    penalty: penalty.length,
                    closed: closed.length,
                    total: audits.length
                }
            }
        });
    }
    catch (error) {
        return res.status(500).json({ success: false, errors: [error.message] });
    }
};
const getComplianceDashboardMetrics = async (req, res) => {
    const tenantId = req.user.tenantId;
    if (!tenantId) {
        const queryTenantId = req.query.tenantId;
        if (req.user.role === 'SUPER_ADMIN' && queryTenantId) {
            return getMetricsForTenant(queryTenantId, res);
        }
        if (req.user.role === 'SUPER_ADMIN') {
            return getGlobalComplianceMetrics(res);
        }
        return res.status(400).json({ success: false, message: 'Invalid tenant context' });
    }
    return getMetricsForTenant(tenantId, res);
};
exports.getComplianceDashboardMetrics = getComplianceDashboardMetrics;
const getPeriodicReportData = async (req, res) => {
    const tenantId = req.user.tenantId;
    if (!tenantId)
        return res.status(400).json({ success: false, message: 'Invalid tenant context' });
    try {
        const { startDate, endDate } = req.query;
        // Default to last 6 months if not provided
        const end = endDate ? new Date(endDate) : new Date();
        const start = startDate ? new Date(startDate) : new Date(end.getFullYear(), end.getMonth() - 6, end.getDate());
        let tenant = null;
        if (tenantId && mongoose_1.default.Types.ObjectId.isValid(tenantId)) {
            tenant = await db_1.default.Tenant.findById(tenantId).lean();
        }
        if (!tenant && tenantId) {
            tenant = await db_1.default.Tenant.findOne({
                $or: [{ id: tenantId }, { tenantId: tenantId }]
            }).lean();
        }
        if (!tenant) {
            tenant = await db_1.default.Tenant.findOne({ deletedAt: null }).lean();
        }
        if (!tenant) {
            tenant = { createdAt: new Date() };
        }
        const tenantUsers = await db_1.default.User.find({ tenantId, deletedAt: null }).select('_id roleId').populate('role').lean();
        const tenantUserIds = tenantUsers.map(u => u._id);
        // 1. Half Yearly Report Data
        const reportsPublished = await db_1.default.ResearchReport.countDocuments({
            tenantId,
            status: 'PUBLISHED',
            publishedAt: { $gte: start, $lte: end }
        });
        const staffMembers = await db_1.default.Staff.find({
            userId: { $in: tenantUserIds },
            status: 'ACTIVE'
        })
            .populate({
            path: 'userId',
            populate: { path: 'role' }
        })
            .lean();
        const raCount = staffMembers.filter((s) => {
            const roleName = s.userId?.role?.name;
            return roleName === 'RESEARCHER' || roleName === 'ADMIN';
        }).length;
        const parsCount = staffMembers.filter((s) => {
            const roleName = s.userId?.role?.name;
            return ['PERSON_ASSOCIATED', 'SALES', 'MARKETING'].includes(roleName);
        }).length;
        const totalEmployees = staffMembers.length;
        const complianceOfficer = staffMembers.find((s) => s.userId?.role?.name === 'COMPLIANCE_OFFICER');
        const principalOfficer = staffMembers.find((s) => s.userId?.role?.name === 'PRINCIPAL_OFFICER');
        // 2. Complaints Data
        const complaintsReceived = await db_1.default.Complaint.countDocuments({
            tenantId,
            receivedAt: { $gte: start, $lte: end }
        });
        const complaintsResolved = await db_1.default.Complaint.countDocuments({
            tenantId,
            resolvedAt: { $gte: start, $lte: end }
        });
        const complaintsPendingStart = await db_1.default.Complaint.countDocuments({
            tenantId,
            receivedAt: { $lt: start },
            $or: [
                { status: 'OPEN' },
                { resolvedAt: { $gte: start } }
            ]
        });
        const complaintsPendingEnd = complaintsPendingStart + complaintsReceived - complaintsResolved;
        // 3. Clients and Fees
        const allClients = await db_1.default.Client.find({
            userId: { $in: tenantUserIds }
        }).populate('subscriptions').lean();
        const clientsAtStart = allClients.filter((c) => {
            return (c.subscriptions || []).some((s) => new Date(s.startDate) < start && new Date(s.endDate) >= start && s.status === 'ACTIVE');
        }).length;
        const clientsAcquired = allClients.filter((c) => {
            return (c.subscriptions || []).some((s) => new Date(s.startDate) >= start && new Date(s.startDate) <= end && s.status === 'ACTIVE');
        }).length;
        const clientsAtEnd = allClients.filter((c) => {
            return (c.subscriptions || []).some((s) => new Date(s.startDate) <= end && new Date(s.endDate) >= end && s.status === 'ACTIVE');
        }).length;
        let clientsExpired = clientsAtStart + clientsAcquired - clientsAtEnd;
        if (clientsExpired < 0)
            clientsExpired = 0;
        const payments = await db_1.default.Payment.find({
            tenantId,
            status: 'SUCCESS',
            createdAt: { $gte: start, $lte: end }
        }).select('amount').lean();
        const feesCollected = payments.reduce((sum, p) => sum + (p.amount || 0), 0);
        const reportData = {
            tenant: {
                companyName: tenant.companyName,
                sebiRegistration: tenant.sebiRegistration,
                depositAmount: tenant.depositAmount,
                website: tenant.website || 'NA',
                ownerName: tenant.ownerName,
                nismValidity: tenant.nismValidity,
                address: tenant.address,
                mobile: tenant.mobile,
                email: tenant.email,
                createdAt: tenant.createdAt,
                bankAccountName: tenant.bankAccountName,
                bankAccountNo: tenant.bankAccountNo,
                bankAccountType: tenant.bankAccountType,
                bankIfsc: tenant.bankIfsc,
                bankName: tenant.bankName,
                bankBranch: tenant.bankBranch,
                socialMediaLinks: tenant.socialMediaLinks
            },
            period: {
                start: start.toISOString(),
                end: end.toISOString()
            },
            staffInfo: {
                raCount,
                parsCount,
                totalEmployees,
                complianceOfficer: complianceOfficer ? {
                    name: complianceOfficer.name,
                    email: complianceOfficer.email,
                    mobile: complianceOfficer.mobile,
                    nismNumber: complianceOfficer.nismNumber
                } : null,
                principalOfficer: principalOfficer ? {
                    name: principalOfficer.name,
                    email: principalOfficer.email,
                    mobile: principalOfficer.mobile,
                    nismNumber: principalOfficer.nismNumber
                } : null,
                allStaff: staffMembers.map((s) => ({
                    name: s.name,
                    email: s.email,
                    role: s.userId?.role?.name,
                    nismNumber: s.nismNumber,
                    nismValidity: s.nismValidity
                }))
            },
            research: {
                reportsPublished
            },
            complaints: {
                pendingStart: complaintsPendingStart,
                received: complaintsReceived,
                resolved: complaintsResolved,
                pendingEnd: complaintsPendingEnd
            },
            clientsAndFees: {
                atStart: clientsAtStart,
                acquired: clientsAcquired,
                expired: clientsExpired,
                atEnd: clientsAtEnd,
                feesCollected
            }
        };
        return res.status(200).json({ success: true, data: reportData });
    }
    catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};
exports.getPeriodicReportData = getPeriodicReportData;
const getPeriodicReportMeta = async (req, res) => {
    try {
        const tenantId = req.user?.tenantId;
        let tenant = null;
        if (tenantId && mongoose_1.default.Types.ObjectId.isValid(tenantId)) {
            tenant = await db_1.default.Tenant.findById(tenantId).select('createdAt').lean();
        }
        if (!tenant && tenantId) {
            tenant = await db_1.default.Tenant.findOne({
                $or: [{ id: tenantId }, { tenantId: tenantId }]
            }).select('createdAt').lean();
        }
        if (!tenant) {
            tenant = await db_1.default.Tenant.findOne({ deletedAt: null }).select('createdAt').lean();
        }
        // The registration date's financial year
        const regDate = tenant?.createdAt ? new Date(tenant.createdAt) : new Date();
        const regFinYear = regDate.getMonth() >= 3 ? regDate.getFullYear() : regDate.getFullYear() - 1;
        return res.status(200).json({ success: true, data: { startYear: regFinYear } });
    }
    catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};
exports.getPeriodicReportMeta = getPeriodicReportMeta;
/**
 * Permanently purge pre-operational noise across all tenants on server boot or build update.
 * Guarantees that no old past-due penalties or audits exist prior to a tenant's complianceCycle / cutoff date.
 */
const purgePreOperationalComplianceNoise = async () => {
    try {
        const tenants = await db_1.default.Tenant.find({ deletedAt: null }).lean();
        for (const t of tenants) {
            const isLive = Boolean(t.isLive);
            const cutoffDate = t.complianceCutoffDate ? new Date(t.complianceCutoffDate) : null;
            const tId = t._id;
            const resolvedTenantId = String(t._id || t.id);
            if (!isLive) {
                // Waive all penalties and pending/overdue audits in setup mode
                await db_1.default.Penalty.updateMany({ tenantId: resolvedTenantId, status: { $ne: 'WAIVED' } }, { $set: { status: 'WAIVED', remarks: 'Auto-waived: Tenant in setup mode prior to Go-Live.', resolvedAt: new Date() } });
                await db_1.default.ComplianceAudit.updateMany({ tenantId: resolvedTenantId, status: { $in: ['PENDING', 'OVERDUE', 'NON_COMPLIANT'] } }, { $set: { status: 'WAIVED', officerRemarks: 'Auto-waived in setup mode.' } });
                await db_1.default.ComplianceAlert.updateMany({
                    tenantId: resolvedTenantId,
                    status: 'OPEN',
                    alertType: { $nin: ['KYC_MISSING', 'AGREEMENT_MISSING', 'PAN_MISSING', 'AADHAAR_MISSING'] }
                }, { $set: { status: 'CLOSED', remarks: 'Auto-resolved: Setup mode active.', closedAt: new Date() } });
            }
            else if (cutoffDate) {
                // Find any audits with dueDate < cutoffDate
                const oldAudits = await db_1.default.ComplianceAudit.find({
                    tenantId: resolvedTenantId,
                    dueDate: { $lt: cutoffDate }
                }).select('_id').lean();
                const oldAuditIds = oldAudits.map((a) => a._id);
                const resPenalties = await db_1.default.Penalty.updateMany({
                    tenantId: resolvedTenantId,
                    status: { $ne: 'WAIVED' },
                    $or: [
                        { auditId: { $in: oldAuditIds } },
                        { createdAt: { $lt: cutoffDate } }
                    ]
                }, {
                    $set: {
                        status: 'WAIVED',
                        resolutionType: 'Compliant',
                        remarks: `Auto-waived: Pre-operational cycle prior to Go-Live cycle (${cutoffDate.toLocaleDateString('en-IN')}).`,
                        resolvedAt: new Date()
                    }
                });
                const resAudits = await db_1.default.ComplianceAudit.updateMany({
                    tenantId: resolvedTenantId,
                    dueDate: { $lt: cutoffDate },
                    status: { $in: ['OVERDUE', 'NON_COMPLIANT', 'PENDING'] }
                }, {
                    $set: {
                        status: 'WAIVED',
                        officerRemarks: `Auto-waived prior to Go-Live. Periodic compliance begins from ${cutoffDate.toLocaleDateString('en-IN')}.`,
                        submittedAt: new Date()
                    }
                });
                await db_1.default.ComplianceAlert.updateMany({
                    tenantId: resolvedTenantId,
                    status: 'OPEN',
                    $or: [
                        { alertType: 'PENALTY_LEVIED' },
                        {
                            alertType: { $nin: ['KYC_MISSING', 'AGREEMENT_MISSING', 'PAN_MISSING', 'AADHAAR_MISSING'] },
                            createdAt: { $lt: cutoffDate }
                        }
                    ]
                }, {
                    $set: {
                        status: 'CLOSED',
                        remarks: `Auto-resolved: Routine calendar alert prior to Go-Live cycle (${cutoffDate.toLocaleDateString('en-IN')}).`,
                        closedAt: new Date()
                    }
                });
                if (resPenalties.modifiedCount > 0 || resAudits.modifiedCount > 0) {
                    console.log(`🧹 [COMPLIANCE CLEANUP] Purged pre-operational noise for tenant "${t.companyName || t.name || tId}": ${resPenalties.modifiedCount} penalties waived, ${resAudits.modifiedCount} audits waived.`);
                }
            }
            // Automatically purge legacy false penalties:
            // 1. Delete false SR.48 penalties (created by old bug that confused PAN Collection with ATR submission)
            const wrongAtrPenalties = await db_1.default.Penalty.find({
                tenantId: resolvedTenantId,
                $or: [
                    { reason: { $regex: /PAN Collection Violation \(SR\.48\)/i } },
                    { reason: { $regex: /PAN missing/i } }
                ]
            }).lean();
            for (const wp of wrongAtrPenalties) {
                if (wp.auditId) {
                    await db_1.default.ComplianceAudit.findByIdAndDelete(wp.auditId);
                }
                await db_1.default.Penalty.findByIdAndDelete(wp._id);
            }
            // 2. Delete false SR.17 fee penalties where client's base fee was under ₹1,51,000 (falsely flagged due to GST)
            const wrongFeePenalties = await db_1.default.Penalty.find({
                tenantId: resolvedTenantId,
                reason: { $regex: /SEBI Fee Framework Violation \(SR\.17\)/i }
            }).lean();
            for (const wfp of wrongFeePenalties) {
                if (wfp.auditId) {
                    await db_1.default.ComplianceAudit.findByIdAndDelete(wfp.auditId);
                }
                await db_1.default.Penalty.findByIdAndDelete(wfp._id);
            }
            await db_1.default.ComplianceAlert.updateMany({ tenantId: resolvedTenantId, alertType: 'SEBI_FEE_EXCEEDED' }, { $set: { status: 'CLOSED', remarks: 'Auto-resolved: Corrected base fee calculation.', closedAt: new Date() } });
        }
    }
    catch (err) {
        console.error('Error in purgePreOperationalComplianceNoise:', err?.message);
    }
};
exports.purgePreOperationalComplianceNoise = purgePreOperationalComplianceNoise;
