"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.initCronJobs = exports.evaluatePendingChecklistAudits = void 0;
const node_cron_1 = __importDefault(require("node-cron"));
const db_1 = require("../config/db");
const evaluatePendingChecklistAudits = async () => {
    console.log(`⏱️ [CHECKLIST CRON - ${new Date().toLocaleTimeString()}] Checking pending checklist tasks & audit deadlines...`);
    try {
        const now = new Date();
        // Find all pending audits with a due date
        const pendingAudits = await db_1.ComplianceAudit.find({
            status: 'PENDING',
            dueDate: { $ne: null }
        })
            .populate('requirement')
            .populate('tenant')
            .lean();
        if (pendingAudits.length > 0) {
            console.log(`📋 [CHECKLIST CRON] Evaluating ${pendingAudits.length} pending audit item(s)...`);
        }
        for (const audit of pendingAudits) {
            if (!audit.dueDate)
                continue;
            // Skip tenants not in live mode or audits prior to compliance cycle cutoff date
            const tenant = audit.tenant;
            if (!tenant?.isLive)
                continue;
            if (tenant?.complianceCutoffDate && new Date(audit.dueDate) < new Date(tenant.complianceCutoffDate))
                continue;
            const timeDiff = new Date(audit.dueDate).getTime() - now.getTime();
            const daysRemaining = Math.ceil(timeDiff / (1000 * 3600 * 24));
            // Penalty logic if deadline missed
            if (daysRemaining < 0) {
                // Progressive Penalty Check
                const penaltyText = audit.requirement?.penaltyAmount?.toLowerCase() || '';
                const isProgressive = penaltyText.includes('second violation') || penaltyText.includes('2nd');
                let pastViolationsCount = 0;
                if (isProgressive) {
                    pastViolationsCount = await db_1.ComplianceAudit.countDocuments({
                        tenantId: audit.tenantId,
                        requirementId: audit.requirementId,
                        status: { $in: ['WARNING_ISSUED', 'WARNING_RESOLVED', 'PENALIZED', 'PENALTY_RESOLVED'] }
                    });
                }
                if (isProgressive && pastViolationsCount === 0) {
                    // First time missing it -> WARNING
                    await db_1.ComplianceAudit.findByIdAndUpdate(audit._id, {
                        status: 'WARNING_ISSUED'
                    });
                    await db_1.ComplianceAlert.create({
                        tenantId: audit.tenantId,
                        alertType: 'WARNING',
                        severity: 'HIGH',
                        description: `First Violation Warning: You missed the deadline for "${audit.requirement?.requirement}". Please provide a consent/explanation document to close this warning.`
                    });
                }
                else {
                    await db_1.ComplianceAudit.findByIdAndUpdate(audit._id, {
                        status: 'PENALIZED'
                    });
                    let amount = 5000;
                    if (audit.requirement?.penaltyAmount) {
                        const match = audit.requirement.penaltyAmount.match(/\d+(?:,\d+)*(?:\.\d+)?/);
                        if (match)
                            amount = parseFloat(match[0].replace(/,/g, ''));
                    }
                    await db_1.Penalty.create({
                        auditId: audit._id,
                        tenantId: audit.tenantId,
                        amount: amount,
                        reason: `Missed Deadline for: ${audit.requirement?.requirement}`,
                        status: 'PENDING_PAYMENT'
                    });
                }
                // Mark existing open upcoming alerts as closed to avoid clutter
                await db_1.ComplianceAlert.updateMany({
                    tenantId: audit.tenantId,
                    alertType: 'DEADLINE_UPCOMING',
                    description: new RegExp(audit.requirement?.requirement || '', 'i')
                }, {
                    status: 'CLOSED',
                    remarks: 'Deadline passed.'
                });
                continue;
            }
        }
    }
    catch (error) {
        console.error('[CRON] Error running compliance check:', error);
    }
};
exports.evaluatePendingChecklistAudits = evaluatePendingChecklistAudits;
const initCronJobs = () => {
    console.log('⏰ [CRON ENGINE] Checklist & Deadline Cron initialized (Scheduled daily & hourly)');
    // Run daily at midnight (12:00 AM)
    node_cron_1.default.schedule('0 0 * * *', exports.evaluatePendingChecklistAudits);
    // Also run hourly so daytime deadlines and daytime restarts are caught
    node_cron_1.default.schedule('0 * * * *', exports.evaluatePendingChecklistAudits);
    // Evaluate once on startup after 3 seconds
    setTimeout(() => {
        (0, exports.evaluatePendingChecklistAudits)().catch((e) => console.error('Error during initial checklist audit sweep:', e?.message));
    }, 3000);
};
exports.initCronJobs = initCronJobs;
