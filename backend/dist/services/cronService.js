"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.initCronJobs = exports.evaluateTenantSubscriptionExpiries = exports.evaluatePendingChecklistAudits = void 0;
const node_cron_1 = __importDefault(require("node-cron"));
const nodemailer_1 = __importDefault(require("nodemailer"));
const db_1 = require("../config/db");
const deliveryReportController_1 = require("../controllers/deliveryReportController");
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
            // Skip Part-time RA specific rules for Full-Time RAs
            const reqText = (audit.requirement?.requirement || '').toLowerCase();
            if (tenant?.raType !== 'PART_TIME' && (audit.requirement?.serialNo === 13 || reqText.includes('part-time ra'))) {
                continue;
            }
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
const evaluateTenantSubscriptionExpiries = async () => {
    try {
        const now = new Date();
        const sevenDaysFromNow = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
        const subs = await db_1.centralModels.TenantSubscription.find({
            status: 'ACTIVE',
            endDate: { $lte: sevenDaysFromNow }
        })
            .populate('tenantId')
            .populate('planId')
            .lean();
        if (!subs.length)
            return;
        const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
        const smtpSetting = await db_1.centralModels.SystemSetting.findOne({ key: 'SUPER_ADMIN_SMTP' }).lean();
        const smtpCfg = smtpSetting?.value?.smtpHost && smtpSetting?.value?.smtpUser ? smtpSetting.value : null;
        for (const sub of subs) {
            const tenant = sub.tenantId;
            const plan = sub.planId;
            if (!tenant || !sub.endDate)
                continue;
            const tenantId = tenant._id || tenant.id;
            const companyName = tenant.companyName || 'Company';
            const planName = plan?.name || 'Platform Plan';
            const daysLeft = Math.ceil((new Date(sub.endDate).getTime() - now.getTime()) / (1000 * 3600 * 24));
            let thresholdTag = '';
            if (daysLeft <= 0)
                thresholdTag = 'EXPIRED';
            else if (daysLeft <= 1)
                thresholdTag = '1_DAY';
            else if (daysLeft <= 3)
                thresholdTag = '3_DAYS';
            else if (daysLeft <= 7)
                thresholdTag = '7_DAYS';
            else
                continue;
            const companyMsg = daysLeft <= 0
                ? `Your ${planName} subscription has expired. Please renew immediately to avoid service interruption.`
                : `Your ${planName} subscription will expire in ${daysLeft} day(s) (${new Date(sub.endDate).toLocaleDateString('en-IN')}). Please renew soon.`;
            const superAdminMsg = daysLeft <= 0
                ? `${companyName}'s ${planName} subscription has EXPIRED.`
                : `${companyName}'s ${planName} subscription expires in ${daysLeft} day(s).`;
            // Notify Company Admin (avoid duplicate on same day)
            const existingCompanyNotif = await db_1.centralModels.NotificationLog.findOne({
                tenantId,
                type: `PLAN_EXPIRY_${thresholdTag}`,
                createdAt: { $gte: todayStart }
            }).lean();
            if (!existingCompanyNotif) {
                await db_1.centralModels.NotificationLog.create({
                    tenantId,
                    type: `PLAN_EXPIRY_${thresholdTag}`,
                    title: daysLeft <= 0 ? 'Platform Plan Expired' : 'Platform Plan Expiring Soon',
                    message: companyMsg,
                    channel: 'IN_APP',
                    status: 'SENT'
                });
                const companyEmail = tenant.companyEmail || tenant.email;
                if (companyEmail && smtpCfg?.smtpHost && smtpCfg?.smtpUser) {
                    try {
                        const transporter = nodemailer_1.default.createTransport({
                            host: smtpCfg.smtpHost,
                            port: Number(smtpCfg.smtpPort || 587),
                            secure: Number(smtpCfg.smtpPort) === 465,
                            auth: { user: smtpCfg.smtpUser, pass: smtpCfg.smtpPassword }
                        });
                        await transporter.sendMail({
                            from: smtpCfg.smtpFrom || smtpCfg.smtpUser,
                            to: companyEmail,
                            subject: daysLeft <= 0 ? `Platform Plan Expired - ${companyName}` : `Platform Plan Expiring in ${daysLeft} Day(s) - ${companyName}`,
                            text: companyMsg
                        });
                    }
                    catch (mailErr) {
                        console.error('[CRON] Failed to send plan expiry email to company:', mailErr);
                    }
                }
            }
            // Notify Super Admin (avoid duplicate on same day)
            const existingSuperNotif = await db_1.centralModels.NotificationLog.findOne({
                type: `COMPANY_PLAN_EXPIRY_${thresholdTag}`,
                message: superAdminMsg,
                createdAt: { $gte: todayStart }
            }).lean();
            if (!existingSuperNotif) {
                await db_1.centralModels.NotificationLog.create({
                    tenantId,
                    type: `COMPANY_PLAN_EXPIRY_${thresholdTag}`,
                    title: daysLeft <= 0 ? `Company Plan Expired: ${companyName}` : `Company Plan Expiring: ${companyName}`,
                    message: superAdminMsg,
                    channel: 'IN_APP',
                    status: 'SENT'
                });
                const superAdminRole = await db_1.centralModels.Role.findOne({ name: 'SUPER_ADMIN' }).lean();
                const superAdminUser = superAdminRole
                    ? await db_1.centralModels.User.findOne({ roleId: superAdminRole._id }).lean()
                    : null;
                const superAdminEmail = superAdminUser?.email || process.env.SUPER_ADMIN_EMAIL || smtpCfg?.smtpUser;
                if (superAdminEmail && smtpCfg?.smtpHost && smtpCfg?.smtpUser) {
                    try {
                        const transporter = nodemailer_1.default.createTransport({
                            host: smtpCfg.smtpHost,
                            port: Number(smtpCfg.smtpPort || 587),
                            secure: Number(smtpCfg.smtpPort) === 465,
                            auth: { user: smtpCfg.smtpUser, pass: smtpCfg.smtpPassword }
                        });
                        await transporter.sendMail({
                            from: smtpCfg.smtpFrom || smtpCfg.smtpUser,
                            to: superAdminEmail,
                            subject: daysLeft <= 0 ? `Company Plan Expired: ${companyName}` : `Company Plan Expiring: ${companyName}`,
                            text: superAdminMsg
                        });
                    }
                    catch (mailErr) {
                        console.error('[CRON] Failed to send plan expiry email to super admin:', mailErr);
                    }
                }
            }
        }
    }
    catch (error) {
        console.error('[CRON] Error checking tenant subscription expiries:', error);
    }
};
exports.evaluateTenantSubscriptionExpiries = evaluateTenantSubscriptionExpiries;
const initCronJobs = () => {
    console.log('⏰ [CRON ENGINE] Checklist & Deadline Cron initialized (Scheduled daily & hourly)');
    // Run daily at midnight (12:00 AM)
    node_cron_1.default.schedule('0 0 * * *', exports.evaluatePendingChecklistAudits);
    // Also run hourly so daytime deadlines and daytime restarts are caught
    node_cron_1.default.schedule('0 * * * *', exports.evaluatePendingChecklistAudits);
    // Check company platform plan expiries daily at 9:00 AM
    node_cron_1.default.schedule('0 9 * * *', exports.evaluateTenantSubscriptionExpiries);
    // Auto-sync pending SMS delivery reports every 5 minutes
    node_cron_1.default.schedule('*/5 * * * *', deliveryReportController_1.autoSyncPendingSmsDlr);
    // Evaluate once on startup after 3 seconds
    setTimeout(() => {
        (0, exports.evaluatePendingChecklistAudits)().catch((e) => console.error('Error during initial checklist audit sweep:', e?.message));
    }, 3000);
};
exports.initCronJobs = initCronJobs;
