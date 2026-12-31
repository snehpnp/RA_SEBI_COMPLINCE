import { dispatchExportFileEmail } from '../controllers/filePolicyController';
import { handleL2PaymentAction } from '../controllers/l2PaymentController';
import { requestVaultOtp, verifyVaultOtp, requireVaultToken, getVaultPenalties, togglePenaltyMask, getVaultComplaints, toggleComplaintMask } from '../controllers/secretVaultController';
import { Router } from 'express';
import multer from 'multer';
import path from 'path';
import fs from 'fs';
import { login, refreshToken, forgotPassword, resetPassword, getMe, getPublicTenants, changePassword, logout, requestOtp, verifyOtp, verify2FALogin, resend2FAOtp, getSecurityPolicy, requestLoginOtp, loginWithOtp } from '../controllers/authController';
import { createTenant, getTenants, toggleTenantStatus, toggleTenantCompliance, getAuditLogs, getGlobalTelemetry, deleteTenant, restoreTenant, permanentDeleteTenant, impersonateTenant, getTenantDetails, updateTenantDetails, updateSuperAdminPassword, parseSebiCertificate, parseNismCertificate, getComplianceRules, updateComplianceRule, getTenantDocumentHistory, provisionTenantDb, syncTenantApi, syncAllTenantsApi, getCompanyClients, getCompanyStaff, getCompanyCompliance, runCompanyComplianceSweep, verifyDomainUrl, testMongoConnection, getCompanyPanelStats, getSuperAdminSmtp, updateSuperAdminSmtp } from '../controllers/superAdminController';
import { thirdPartyRoutes, getThirdPartyClients } from '../third-party-api';
import {
  getPlatformPlans,
  createPlatformPlan,
  updatePlatformPlan,
  togglePlatformPlanStatus,
  getPlatformBillingConfig,
  updatePlatformBillingConfig,
  assignPlatformPlanToCompany,
  getCompanySubscriptionHistory,
  resendPlatformInvoiceEmail,
  downloadPlatformInvoice,
  testPlatformGateway,
  getUnifiedPlatformSubscriptions,
  approveOfflineSubscription,
  getPlatformPaymentOptions,
  initiateTenantPlatformGatewayOrder,
  verifyTenantPlatformGatewayPayment,
  submitTenantPlatformOfflinePayment,
  uploadTenantPaymentProof,
  uploadPlatformQrCode,
  submitTenantPlanUpgradeRequest,
  getSuperAdminPlanRequests,
  approvePlanUpgradeRequest,
  rejectPlanUpgradeRequest
} from '../controllers/saasPlanController';
import { getMyCompanySubscription } from '../controllers/tenantCompanySubscriptionController';

import { getDashboardStats, getProfileCompleteness, saveProfileStep, createStaff, getStaff, updateStaff, toggleStaffStatus, deleteStaff, restoreStaff, getStaffPassword, resendStaffCredentials, getResearcherDscPermissions, updateResearcherDscPermission, getAdminClients, toggleClientStatus, updateClient, deleteClient, restoreClient, getAdminPlans, createPlan, updatePlan, deletePlan, restorePlan, updateTenantSettings, uploadSignature, getAdminCategories, createCategory, updateCategory, toggleCategoryStatus, togglePlanStatus, getTenantAuditLogs, assignPlanByAdmin, previewSubscriptionCancellation, cancelSubscriptionByAdmin, getAdminPayments, getEmailTemplates, updateEmailTemplate, resetEmailTemplate, testSmtp, verifyPaymentGateway, getAdminDeletedClients, approveClient, exportInvoicesZip, exportAgreementsZip, getClientCommunications, exportKRAZip, exportClientsCSV, exportDeletedClientsCSV, exportPaymentsCSV, exportResearchReportsZip, exportGstReadySheetCSV, getClientFeeSummaryEndpoint, previewPolicyPdf, resetClientKyc, permanentDeleteClient, getSmsTemplates, createSmsTemplate, updateSmsTemplate, toggleSmsTemplateStatus, deleteSmsTemplate, testSmsGateway, testDigioConfig, testCamsKraConfig, sendPaymentInvoiceEmail, getAdminNotifications, markAdminNotificationsAsRead, goLiveTenant } from '../controllers/adminController';
import { registerClient, verifyKRA, initiateDigioKyc, acceptConsent, signAgreement, handleRazorpayWebhook, initiateRazorpayPayment, verifyRazorpayPayment, initiateCashfreePayment, verifyCashfreePayment, submitManualPayment, verifyManualPayment, getPlans, getClientProfile, updateClientProfile, deleteClientAccount, uploadClientDocument, downloadInvoice, initiateCCAvenuePayment, handleCCAvenueResponse, getPaymentGatewayStatus, updateClientTelegramPreferences, testClientTelegramPing, getClientFeeSummaryForSelf } from '../controllers/clientController';
import { handleTelegramWebhook, setTelegramWebhookEndpoint, getTelegramWebhookStatus } from '../controllers/telegramController';
import { createResearch, updateResearch, publishResearch, listResearch, viewResearchDetail } from '../controllers/researchController';
import { runComplianceCheck, getAlerts, closeAlert, getChecklist, updateAuditStatus, getChecklistHistory, getPenalties, resolvePenalty, getComplianceDashboardMetrics, getPeriodicReportData, getPeriodicReportMeta } from '../controllers/complianceController';
import { createTicket, listTickets, getTicket, replyTicket, listAdminTickets, getAdminTicket, replyAdminTicket, closeAdminTicket } from '../controllers/ticketController';
import { getSubscriptions, getPaymentHistory, updateProfile, getNotifications, markNotificationsAsRead } from '../controllers/clientPortalController';
import { getStocks, createSignal, listSignals, closeSignal, uploadReport, addSignalMessage } from '../controllers/signalController';
import { getComplaints, createComplaint, resolveComplaint, deleteComplaint } from '../controllers/complaintController';
import { getRoles, createRole, updateRolePermissions, updateRole, deleteRole } from '../controllers/roleController';
import { getActiveClientSummary, getActiveClientsByDate, getActiveClientsByMonthExport } from '../controllers/activeClientController';
import { getCoupons, createCoupon, updateCoupon, toggleCouponStatus, toggleCouponVisibility, applyCoupon, getClientCoupons } from '../controllers/couponController';
import { uploadResource, deleteResource, getResources } from '../controllers/resourceController';
import { getStates } from '../controllers/locationController';
import { initiateKyc, initiateAgreementEsign, updateKycAgreementStatus, fetchDigioRecord, fetchCamsRecord, getCamsKraPdf } from '../controllers/kycController';
import { authenticateJWT, optionalAuthenticateJWT, requireRoles, requirePermission, requireAnyPermission, requireComplianceEnabled } from '../middlewares/auth';
import { enforceTenantIsolation } from '../middlewares/tenant';
import { getMarketOverview, getNewsFeed } from '../controllers/marketController';
import { getActivePages, getPageBySlug, getAdminPages, savePage, deletePage, getComplaintReport, saveComplaintReport, getComplaintReportHistory } from '../controllers/pageController';
import { getSuperAdminProfile, updateSuperAdminProfile, getAdminProfile, updateAdminProfile, getStaffProfile, updateStaffProfile } from '../controllers/profileController';
import { getGlobalBranding, updateGlobalBranding, testSmtpConnection } from '../controllers/systemSettingController';
import { getTenantPermissions, updateTenantPermissions } from '../controllers/permissionController';
import { bootstrapTenant, syncTenantUpdate, syncTenantStatus, syncTenantDelete, getTenantSyncConfig, receivePlanRequestFromTenant } from '../controllers/tenantSyncController';
import { generateAgreementPdf } from '../services/pdfService';
import { generateInvoicePdf } from '../services/invoiceGenerator';
import {
  getPublicOccupations,
  getAdminOccupations,
  createOccupation,
  updateOccupation,
  toggleOccupationStatus,
  deleteOccupation
} from '../controllers/occupationController';
import { getClientTimeline } from '../controllers/clientTimelineController';
import {
  listClientVaults,
  getClientVaultDetails,
  uploadCallRecording,
  deleteCallRecording,
  bulkDeleteCallRecordings,
  auditCallRecordingTranscript,
  autoTranscribeRecording,
  exportClientVaultZip,
  exportSingleFolder,
  downloadSingleInvoice,
  downloadAgreementPdf,
  downloadSingleResearchReport
} from '../controllers/clientVaultController';
import {
  getPublicFaqs,
  getAdminFaqs,
  createFaq,
  updateFaq,
  deleteFaq
} from '../controllers/faqController';
import {
  getSignatureSettings,
  updateSignatureSettings,
  uploadResearcherSignature,
  initiateReportAadhaarEsign,
  completeReportAadhaarEsign,
  useDailyAadhaarSign,
  saveDscSignedReport,
  verifyDscToken,
  dscBridgePing,
  dscBridgeDownloadZip,
  dscBridgeDownloadExe,
  dscBridgeTokenStatus,
  dscBridgeSignPdf
} from '../controllers/researcherSignatureController';
import {
  createVideoKycSession,
  startEarlySession,
  getSessionDetails,
  verifyVideoKycOtp,
  resendVideoKycOtp,
  listVideoKycSessions,
  uploadRecording,
  reviewSession,
  getVideoKycSettings,
  updateVideoKycSettings
} from '../controllers/videoKycController';
import {
  getMasterDeliveryReport,
  getChannelDeliveryReport,
  testTelegramBotConnection,
  syncSmsDeliveryReports
} from '../controllers/deliveryReportController';

const router = Router();

// Robust Upload Root Helper
const getUploadRoot = () => {
  const candidates = [
    path.resolve(process.cwd(), '../uploads'),
    path.resolve(process.cwd(), 'uploads'),
    path.resolve(__dirname, '../../uploads'),
    path.resolve(__dirname, '../../../uploads')
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  const defaultDir = path.resolve(process.cwd(), 'uploads');
  if (!fs.existsSync(defaultDir)) {
    try { fs.mkdirSync(defaultDir, { recursive: true }); } catch {}
  }
  return defaultDir;
};

const uploadRoot = getUploadRoot();
const folders = ['policies', 'agreements', 'kyc', 'payments', 'compliance', 'staff', 'branding', 'tickets', 'research', 'resources', 'recordings', 'video-kyc'];
folders.forEach(f => {
  const dir = path.join(uploadRoot, f);
  if (!fs.existsSync(dir)) {
    try { fs.mkdirSync(dir, { recursive: true }); } catch {}
  }
});

// Configure Multer Storage
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    const root = getUploadRoot();
    let folder = 'policies';
    if (req.path.includes('video-kyc') || req.path.includes('video_kyc')) folder = 'video-kyc';
    else if (req.path.includes('manual')) folder = 'payments';
    else if (req.path.includes('recording') || req.path.includes('audio') || req.path.includes('vault')) folder = 'recordings';
    else if (req.path.includes('close') || req.path.includes('resolve') || req.path.includes('compliance') || req.path.includes('checklist')) folder = 'compliance';
    else if (req.path.includes('kyc')) folder = 'kyc';
    else if (req.path.includes('staff')) folder = 'staff';
    else if (req.path.includes('settings') || req.path.includes('signature') || req.path.includes('billing') || req.path.includes('qr')) folder = 'branding';
    else if (req.path.includes('ticket') || req.path.includes('reply')) folder = 'tickets';
    else if (req.path.includes('signals') || req.path.includes('research')) folder = 'research';
    else if (req.path.includes('resources')) folder = 'resources';

    const dest = path.join(root, folder);
    if (!fs.existsSync(dest)) {
      try { fs.mkdirSync(dest, { recursive: true }); } catch {}
    }
    cb(null, dest);
  },
  filename: (req, file, cb) => {
    cb(null, `${Date.now()}_${file.originalname.replace(/[^a-zA-Z0-9._-]/g, '_')}`);
  }
});

const fileFilter = (req: any, file: any, cb: any) => {
  const allowedTypes = [
    'application/pdf', 'image/png', 'image/jpeg', 'image/jpg',
    'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.ms-excel',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'text/csv',
    'audio/mpeg', 'audio/mp3', 'audio/wav', 'audio/x-wav', 'audio/x-m4a', 'audio/m4a', 'audio/ogg', 'audio/webm', 'audio/aac',
    'video/webm', 'video/mp4', 'video/ogg', 'video/x-matroska'
  ];
  const ext = path.extname(file.originalname).toLowerCase();
  const allowedExts = ['.pdf', '.png', '.jpg', '.jpeg', '.doc', '.docx', '.xls', '.xlsx', '.csv', '.mp3', '.wav', '.m4a', '.ogg', '.webm', '.aac', '.mp4'];

  if (allowedTypes.includes(file.mimetype) || allowedExts.includes(ext)) {
    cb(null, true);
  } else {
    cb(new Error('Only PDF, Word, Excel, Image, Video, and Audio recording files are allowed!'), false);
  }
};

const upload = multer({
  storage,
  fileFilter,
  limits: {
    fileSize: 100 * 1024 * 1024, // Max 100MB for video/audio recordings
    fieldSize: 50 * 1024 * 1024,  // Max 50MB for base64 snapshots & form fields (prevents 'Field value too long')
    fields: 100
  }
});

// ----------------------------------------------------
// AUTHENTICATION
// ----------------------------------------------------
router.post('/auth/login', login);
router.post('/auth/request-login-otp', requestLoginOtp);
router.post('/auth/login-with-otp', loginWithOtp);
router.post('/auth/verify-2fa', verify2FALogin);
router.post('/auth/resend-2fa', resend2FAOtp);
router.get('/auth/security-policy', getSecurityPolicy);
router.post('/auth/refresh', refreshToken);
router.post('/auth/forgot-password', forgotPassword);
router.post('/auth/reset-password', resetPassword);
router.get('/auth/me', authenticateJWT, getMe);

router.post('/auth/change-password', authenticateJWT, changePassword);
router.post('/auth/logout', authenticateJWT, logout);
router.get('/public/tenants', getPublicTenants);
router.post('/public/request-otp', requestOtp);
router.post('/public/verify-otp', verifyOtp);
router.post('/public/telegram/webhook/:tokenOrTenant?', handleTelegramWebhook);
router.post('/public/telegram/webhook', handleTelegramWebhook);
// ----------------------------------------------------
// PROFILE
// ----------------------------------------------------
router.get('/profile/super-admin', authenticateJWT, requireRoles(['SUPER_ADMIN']), getSuperAdminProfile);
router.put('/profile/super-admin', authenticateJWT, requireRoles(['SUPER_ADMIN']), updateSuperAdminProfile);

router.get('/profile/admin', authenticateJWT, requireRoles(['ADMIN']), getAdminProfile);
router.put('/profile/admin', authenticateJWT, requireRoles(['ADMIN']), updateAdminProfile);

router.get('/profile/staff', authenticateJWT, requireRoles(['PRINCIPAL_OFFICER', 'COMPLIANCE_OFFICER', 'RESEARCHER', 'PERSON_ASSOCIATED']), getStaffProfile);
router.put('/profile/staff', authenticateJWT, requireRoles(['PRINCIPAL_OFFICER', 'COMPLIANCE_OFFICER', 'RESEARCHER', 'PERSON_ASSOCIATED']), updateStaffProfile);

// ----------------------------------------------------
// SUPER ADMIN PORTAL
// ----------------------------------------------------
router.post(
  '/super-admin/parse-sebi-certificate',
  authenticateJWT,
  requireRoles(['SUPER_ADMIN']),
  upload.single('sebiCertificate'),
  parseSebiCertificate
);
router.post(
  '/super-admin/parse-nism-certificate',
  authenticateJWT,
  requireRoles(['SUPER_ADMIN']),
  upload.single('nismCertificate'),
  parseNismCertificate
);
router.post(
  '/super-admin/tenants',
  authenticateJWT,
  requireRoles(['SUPER_ADMIN']),
  upload.fields([{ name: 'sebiCertificate', maxCount: 1 }, { name: 'nismCertificate', maxCount: 1 }]),
  createTenant
);
router.get(
  '/super-admin/tenants',
  authenticateJWT,
  requireRoles(['SUPER_ADMIN']),
  getTenants
);

router.post(
  '/super-admin/tenants/:id/status',
  authenticateJWT,
  requireRoles(['SUPER_ADMIN']),
  toggleTenantStatus
);
router.post(
  '/super-admin/tenants/:id/compliance-toggle',
  authenticateJWT,
  requireRoles(['SUPER_ADMIN']),
  toggleTenantCompliance
);
router.delete(
  '/super-admin/tenants/:id',
  authenticateJWT,
  requireRoles(['SUPER_ADMIN']),
  deleteTenant
);
router.post(
  '/super-admin/tenants/:id/restore',
  authenticateJWT,
  requireRoles(['SUPER_ADMIN']),
  restoreTenant
);
router.delete(
  '/super-admin/tenants/:id/permanent',
  authenticateJWT,
  requireRoles(['SUPER_ADMIN']),
  permanentDeleteTenant
);
router.post(
  '/super-admin/tenants/:id/impersonate',
  authenticateJWT,
  requireRoles(['SUPER_ADMIN']),
  impersonateTenant
);
router.get(
  '/super-admin/tenants/:id',
  authenticateJWT,
  requireRoles(['SUPER_ADMIN']),
  getTenantDetails
);
router.get(
  '/super-admin/tenants/:id/documents',
  authenticateJWT,
  requireRoles(['SUPER_ADMIN']),
  getTenantDocumentHistory
);
router.put(
  '/super-admin/tenants/:id',
  authenticateJWT,
  requireRoles(['SUPER_ADMIN']),
  upload.fields([
    { name: 'sebiCertificate', maxCount: 1 },
    { name: 'nismCertificate', maxCount: 1 }
  ]),
  updateTenantDetails
);
router.post(
  '/super-admin/tenants/:id/provision-db',
  authenticateJWT,
  requireRoles(['SUPER_ADMIN']),
  provisionTenantDb
);
router.post(
  '/super-admin/tenants/:id/sync-api',
  authenticateJWT,
  requireRoles(['SUPER_ADMIN']),
  syncTenantApi
);
router.post(
  '/super-admin/test-mongo-connection',
  authenticateJWT,
  requireRoles(['SUPER_ADMIN']),
  testMongoConnection
);
router.post(
  '/super-admin/sync-all',
  authenticateJWT,
  requireRoles(['SUPER_ADMIN']),
  syncAllTenantsApi
);
router.post(
  '/super-admin/tenants/sync-all',
  authenticateJWT,
  requireRoles(['SUPER_ADMIN']),
  syncAllTenantsApi
);
router.post(
  '/super-admin/verify-domain',
  authenticateJWT,
  requireRoles(['SUPER_ADMIN']),
  verifyDomainUrl
);
// Universal Remote Instance Webhook Sync Endpoints
router.post('/sync/bootstrap', bootstrapTenant);
router.post('/sync/tenant', bootstrapTenant);
router.post('/sync/update', syncTenantUpdate);
router.post('/sync/plan-request', receivePlanRequestFromTenant);
router.post('/sync/status', syncTenantStatus);
router.post('/sync/delete', syncTenantDelete);
router.get('/sync/config', getTenantSyncConfig);
router.get('/tenant/sync-config', getTenantSyncConfig);

router.get(
  '/super-admin/tenants/:id/clients',
  authenticateJWT,
  requireRoles(['SUPER_ADMIN']),
  getCompanyClients
);
router.get(
  '/super-admin/tenants/:id/staff',
  authenticateJWT,
  requireRoles(['SUPER_ADMIN']),
  getCompanyStaff
);
router.get(
  '/super-admin/tenants/:id/compliance',
  authenticateJWT,
  requireRoles(['SUPER_ADMIN']),
  getCompanyCompliance
);
router.post(
  '/super-admin/tenants/:id/compliance/sweep',
  authenticateJWT,
  requireRoles(['SUPER_ADMIN']),
  runCompanyComplianceSweep
);
router.get('/super-admin/smtp', authenticateJWT, requireRoles(['SUPER_ADMIN']), getSuperAdminSmtp);
router.put('/super-admin/smtp', authenticateJWT, requireRoles(['SUPER_ADMIN']), updateSuperAdminSmtp);
router.use('/third-party-api', thirdPartyRoutes);
router.get(
  '/super-admin/tenants/:tenantId/permissions',
  authenticateJWT,
  requireRoles(['SUPER_ADMIN']),
  getTenantPermissions
);
router.put(
  '/super-admin/tenants/:tenantId/permissions',
  authenticateJWT,
  requireRoles(['SUPER_ADMIN']),
  updateTenantPermissions
);
router.post(
  '/super-admin/tenants/sync-all',
  authenticateJWT,
  requireRoles(['SUPER_ADMIN']),
  syncAllTenantsApi
);
router.post(
  '/super-admin/verify-domain',
  authenticateJWT,
  requireRoles(['SUPER_ADMIN']),
  verifyDomainUrl
);
router.put(
  '/super-admin/password',
  authenticateJWT,
  requireRoles(['SUPER_ADMIN']),
  updateSuperAdminPassword
);
router.get(
  '/super-admin/logs',
  authenticateJWT,
  requireRoles(['SUPER_ADMIN']),
  getAuditLogs
);
router.get(
  '/super-admin/compliance-rules',
  authenticateJWT,
  requireRoles(['SUPER_ADMIN']),
  getComplianceRules
);

// --- SUPERADMIN SAAS PLAN & PLATFORM BILLING ROUTES ---
router.get('/super-admin/platform-plans', authenticateJWT, requireRoles(['SUPER_ADMIN']), getPlatformPlans);
router.post('/super-admin/platform-plans', authenticateJWT, requireRoles(['SUPER_ADMIN']), createPlatformPlan);
router.put('/super-admin/platform-plans/:id', authenticateJWT, requireRoles(['SUPER_ADMIN']), updatePlatformPlan);
router.patch('/super-admin/platform-plans/:id/toggle', authenticateJWT, requireRoles(['SUPER_ADMIN']), togglePlatformPlanStatus);

router.get('/super-admin/billing-config', authenticateJWT, requireRoles(['SUPER_ADMIN']), getPlatformBillingConfig);
router.put('/super-admin/billing-config', authenticateJWT, requireRoles(['SUPER_ADMIN']), updatePlatformBillingConfig);
router.post('/super-admin/billing-config/upload-qr', authenticateJWT, requireRoles(['SUPER_ADMIN']), upload.single('qrCode'), uploadPlatformQrCode);

router.post('/super-admin/companies/:companyId/assign-plan', authenticateJWT, requireRoles(['SUPER_ADMIN']), assignPlatformPlanToCompany);
router.get('/super-admin/companies/:companyId/subscription-history', authenticateJWT, requireRoles(['SUPER_ADMIN']), getCompanySubscriptionHistory);
router.post('/super-admin/invoices/:invoiceId/resend', authenticateJWT, requireRoles(['SUPER_ADMIN']), resendPlatformInvoiceEmail);
router.get('/super-admin/invoices/:invoiceId/download', authenticateJWT, requireRoles(['SUPER_ADMIN']), downloadPlatformInvoice);
router.post('/super-admin/billing-config/test-gateway', authenticateJWT, requireRoles(['SUPER_ADMIN']), testPlatformGateway);
router.get('/super-admin/unified-subscriptions', authenticateJWT, requireRoles(['SUPER_ADMIN']), getUnifiedPlatformSubscriptions);
router.patch('/super-admin/subscriptions/:subscriptionId/approve', authenticateJWT, requireRoles(['SUPER_ADMIN']), approveOfflineSubscription);
router.get('/super-admin/plan-requests', authenticateJWT, requireRoles(['SUPER_ADMIN']), getSuperAdminPlanRequests);
router.patch('/super-admin/plan-requests/:requestId/approve', authenticateJWT, requireRoles(['SUPER_ADMIN']), approvePlanUpgradeRequest);
router.patch('/super-admin/plan-requests/:requestId/reject', authenticateJWT, requireRoles(['SUPER_ADMIN']), rejectPlanUpgradeRequest);

router.put(
  '/super-admin/compliance-rules/:id',
  authenticateJWT,
  requireRoles(['SUPER_ADMIN']),
  updateComplianceRule
);
router.get(
  '/super-admin/telemetry',
  authenticateJWT,
  requireRoles(['SUPER_ADMIN']),
  getGlobalTelemetry
);
router.get(
  '/super-admin/dashboard',
  authenticateJWT,
  requireRoles(['SUPER_ADMIN']),
  getGlobalTelemetry
);
router.get(
  '/super-admin/dashboard-stats',
  authenticateJWT,
  requireRoles(['SUPER_ADMIN']),
  getGlobalTelemetry
);
router.get(
  '/super-admin/companies/:id/panel-stats',
  authenticateJWT,
  requireRoles(['SUPER_ADMIN']),
  getCompanyPanelStats
);

// ----------------------------------------------------
// SYSTEM SETTINGS (GLOBAL BRANDING)
// ----------------------------------------------------
router.get('/system-settings/branding', getGlobalBranding);
router.get('/system-settings/preview-pdf/:type', previewPolicyPdf);
router.get('/admin/preview-pdf/:type', previewPolicyPdf);

router.put(
  '/system-settings/branding',
  authenticateJWT,
  requireRoles(['SUPER_ADMIN']),
  upload.fields([{ name: 'logo', maxCount: 1 }, { name: 'favicon', maxCount: 1 }, { name: 'loginLogo', maxCount: 1 }]),
  updateGlobalBranding
);

// ----------------------------------------------------
// ADMIN PORTAL
// ----------------------------------------------------

router.put(
  '/admin/signature',
  authenticateJWT,
  requireRoles(['ADMIN', 'SUPER_ADMIN', 'RESEARCHER']),
  upload.single('coSignature'),
  uploadSignature
);

router.put(
  '/admin/settings',
  authenticateJWT,
  requirePermission('ACCESS_SETTINGS'),
  upload.fields([
    { name: 'logo', maxCount: 1 },
    { name: 'favicon', maxCount: 1 },
    { name: 'termsPdf', maxCount: 1 },
    { name: 'privacyPdf', maxCount: 1 },
    { name: 'coSignature', maxCount: 1 },
    { name: 'internalPolicyPdf', maxCount: 1 },
    { name: 'upiQrImage', maxCount: 1 }
  ]),
  updateTenantSettings
);
router.get('/admin/email-templates', authenticateJWT, requireRoles(['ADMIN', 'PRINCIPAL_OFFICER']), getEmailTemplates);
router.put('/admin/email-templates/:type', authenticateJWT, requireRoles(['ADMIN', 'PRINCIPAL_OFFICER']), updateEmailTemplate);
router.post('/admin/email-templates/:type/reset', authenticateJWT, requireRoles(['ADMIN', 'PRINCIPAL_OFFICER']), resetEmailTemplate);
router.post('/admin/test-smtp', authenticateJWT, requireRoles(['ADMIN']), testSmtp);
router.post('/admin/test-smtp-connection', authenticateJWT, requireRoles(['ADMIN']), testSmtpConnection);
router.post('/admin/verify-payment-gateway', authenticateJWT, requireRoles(['ADMIN', 'SUPER_ADMIN', 'COMPLIANCE_OFFICER', 'RESEARCHER']), verifyPaymentGateway);
router.post('/admin/tenant/go-live', authenticateJWT, requireRoles(['ADMIN', 'SUPER_ADMIN']), goLiveTenant);

// Bulk Exports
router.get('/admin/exports/invoices', authenticateJWT, requireAnyPermission(['ACCESS_BULK_EXPORTS', 'EXPORT_DATA']), exportInvoicesZip);
router.get('/admin/exports/agreements', authenticateJWT, requireAnyPermission(['ACCESS_BULK_EXPORTS', 'EXPORT_DATA']), exportAgreementsZip);
router.get('/admin/exports/kra', authenticateJWT, requireAnyPermission(['ACCESS_BULK_EXPORTS', 'EXPORT_DATA']), exportKRAZip);
router.get('/admin/exports/clients', authenticateJWT, requireAnyPermission(['ACCESS_BULK_EXPORTS', 'EXPORT_DATA']), exportClientsCSV);
router.get('/admin/exports/deleted-clients', authenticateJWT, requireAnyPermission(['ACCESS_BULK_EXPORTS', 'EXPORT_DATA']), exportDeletedClientsCSV);
router.get('/admin/exports/payments', authenticateJWT, requireAnyPermission(['ACCESS_BULK_EXPORTS', 'EXPORT_DATA']), exportPaymentsCSV);
router.get('/admin/exports/gst-sheet', authenticateJWT, requireAnyPermission(['ACCESS_BULK_EXPORTS', 'EXPORT_DATA', 'ACCESS_PAYMENTS']), exportGstReadySheetCSV);
router.get('/admin/exports/research-reports', authenticateJWT, requireAnyPermission(['ACCESS_BULK_EXPORTS', 'EXPORT_DATA']), exportResearchReportsZip);

// --- TENANT ADMIN COMPANY SUBSCRIPTION & UPGRADE ROUTE ---
router.get('/admin/my-company-subscription', authenticateJWT, requireRoles(['ADMIN']), getMyCompanySubscription);
router.post('/admin/request-plan-upgrade', authenticateJWT, requireRoles(['ADMIN']), submitTenantPlanUpgradeRequest);
router.get('/admin/platform-invoices/:invoiceId/download', authenticateJWT, requireRoles(['ADMIN']), downloadPlatformInvoice);
router.get('/tenant-subscription/payment-options', authenticateJWT, requireRoles(['ADMIN']), getPlatformPaymentOptions);
router.post('/tenant-subscription/gateway/order', authenticateJWT, requireRoles(['ADMIN']), initiateTenantPlatformGatewayOrder);
router.post('/tenant-subscription/gateway/verify', authenticateJWT, requireRoles(['ADMIN']), verifyTenantPlatformGatewayPayment);
router.post('/tenant-subscription/offline-payment', authenticateJWT, requireRoles(['ADMIN']), submitTenantPlatformOfflinePayment);
router.post('/tenant-subscription/upload-proof', authenticateJWT, requireRoles(['ADMIN']), upload.single('proof'), uploadTenantPaymentProof);

// Custom Pages (Admin & Read-only for Staff/CO/PO)
router.get('/admin/pages', authenticateJWT, getAdminPages);
router.post('/admin/pages', authenticateJWT, requireRoles(['ADMIN']), savePage);
router.delete('/admin/pages/:id', authenticateJWT, requireRoles(['ADMIN']), deletePage);

// Complaint Status Report (Admin)
router.post('/admin/complaint-report', authenticateJWT, requireRoles(['ADMIN']), saveComplaintReport);

// Public/Client Page Routes
router.get('/pages', getActivePages);
router.get('/pages/:slug', getPageBySlug);
router.get('/complaint-report', getComplaintReport);
router.get('/complaint-report/history', getComplaintReportHistory);

// Public Occupations Route (for Registration / Signup dropdowns)
router.get('/occupations', getPublicOccupations);

// Admin Occupations Management Routes
router.get(
  '/admin/occupations',
  authenticateJWT,
  requirePermission('ACCESS_SETTINGS'),
  enforceTenantIsolation,
  getAdminOccupations
);
router.post(
  '/admin/occupations',
  authenticateJWT,
  requirePermission('ACCESS_SETTINGS'),
  enforceTenantIsolation,
  createOccupation
);
router.put(
  '/admin/occupations/:id',
  authenticateJWT,
  requirePermission('ACCESS_SETTINGS'),
  enforceTenantIsolation,
  updateOccupation
);
router.post(
  '/admin/occupations/:id/status',
  authenticateJWT,
  requirePermission('ACCESS_SETTINGS'),
  enforceTenantIsolation,
  toggleOccupationStatus
);
router.patch(
  '/admin/occupations/:id/status',
  authenticateJWT,
  requirePermission('ACCESS_SETTINGS'),
  enforceTenantIsolation,
  toggleOccupationStatus
);
router.delete(
  '/admin/occupations/:id',
  authenticateJWT,
  requirePermission('ACCESS_SETTINGS'),
  enforceTenantIsolation,
  deleteOccupation
);

// Admin SMS Templates & Gateway Routes
router.get(
  '/admin/sms-templates',
  authenticateJWT,
  requireAnyPermission(['ACCESS_SETTINGS', 'ACCESS_RESEARCH', 'ADD_RESEARCH', 'OWN_RESEARCH', 'ACCESS_SIGNALS', 'ACCESS_COMPLIANCE']),
  enforceTenantIsolation,
  getSmsTemplates
);
router.post(
  '/admin/sms-templates',
  authenticateJWT,
  requirePermission('ACCESS_SETTINGS'),
  enforceTenantIsolation,
  createSmsTemplate
);
router.put(
  '/admin/sms-templates/:id',
  authenticateJWT,
  requirePermission('ACCESS_SETTINGS'),
  enforceTenantIsolation,
  updateSmsTemplate
);
router.post(
  '/admin/sms-templates/:id/status',
  authenticateJWT,
  requirePermission('ACCESS_SETTINGS'),
  enforceTenantIsolation,
  toggleSmsTemplateStatus
);
router.patch(
  '/admin/sms-templates/:id/status',
  authenticateJWT,
  requirePermission('ACCESS_SETTINGS'),
  enforceTenantIsolation,
  toggleSmsTemplateStatus
);
router.delete(
  '/admin/sms-templates/:id',
  authenticateJWT,
  requirePermission('ACCESS_SETTINGS'),
  enforceTenantIsolation,
  deleteSmsTemplate
);
router.post(
  '/admin/sms/test',
  authenticateJWT,
  requirePermission('ACCESS_SETTINGS'),
  enforceTenantIsolation,
  testSmsGateway
);
router.post(
  '/admin/test-digio',
  authenticateJWT,
  requirePermission('ACCESS_SETTINGS'),
  enforceTenantIsolation,
  testDigioConfig
);
router.post(
  '/admin/digio/fetch-by-id',
  authenticateJWT,
  requireAnyPermission(['ACCESS_CLIENTS', 'VIEW_ALL_CLIENTS', 'VIEW_OWN_CLIENTS', 'EDIT_CLIENTS', 'CREATE_CLIENTS', 'ACCESS_SETTINGS']),
  enforceTenantIsolation,
  fetchDigioRecord
);
router.post(
  '/admin/test-cams-kra',
  authenticateJWT,
  requirePermission('ACCESS_SETTINGS'),
  enforceTenantIsolation,
  testCamsKraConfig
);
router.post(
  '/admin/cams-kra/fetch-pan',
  authenticateJWT,
  requireAnyPermission(['ACCESS_CLIENTS', 'VIEW_ALL_CLIENTS', 'VIEW_OWN_CLIENTS', 'EDIT_CLIENTS', 'CREATE_CLIENTS', 'ACCESS_SETTINGS']),
  enforceTenantIsolation,
  fetchCamsRecord
);
router.post(
  '/client/cams-kra/fetch-pan',
  authenticateJWT,
  requireRoles(['CLIENT']),
  enforceTenantIsolation,
  fetchCamsRecord
);
router.get(
  '/admin/cams-kra/pdf/:clientId',
  authenticateJWT,
  requireAnyPermission(['ACCESS_CLIENTS', 'VIEW_ALL_CLIENTS', 'VIEW_OWN_CLIENTS', 'EDIT_CLIENTS', 'CREATE_CLIENTS', 'ACCESS_SETTINGS']),
  enforceTenantIsolation,
  getCamsKraPdf
);

// ==========================================
router.get(
  '/admin/profile-completeness',
  authenticateJWT,
  requirePermission('ACCESS_DASHBOARD'),
  enforceTenantIsolation,
  getProfileCompleteness
);

// Active Client History endpoints
router.get(
  '/admin/active-clients/summary',
  authenticateJWT,
  requireAnyPermission(['ACCESS_ACTIVE_CLIENT_SUMMARY', 'ACCESS_DASHBOARD', 'ACCESS_CLIENTS']),
  enforceTenantIsolation,
  getActiveClientSummary
);

router.get(
  '/admin/active-clients/month-export',
  authenticateJWT,
  requireAnyPermission(['ACCESS_ACTIVE_CLIENT_SUMMARY', 'ACCESS_DASHBOARD', 'ACCESS_CLIENTS', 'EXPORT_DATA']),
  enforceTenantIsolation,
  getActiveClientsByMonthExport
);

router.get(
  '/admin/active-clients/date',
  authenticateJWT,
  requireAnyPermission(['ACCESS_ACTIVE_CLIENT_SUMMARY', 'ACCESS_DASHBOARD', 'ACCESS_CLIENTS']),
  enforceTenantIsolation,
  getActiveClientsByDate
);

router.get(
  '/admin/audit-logs',
  authenticateJWT,
  enforceTenantIsolation,
  getTenantAuditLogs
);
router.post(
  '/admin/profile-wizard',
  authenticateJWT,
  requirePermission('ACCESS_DASHBOARD'),
  enforceTenantIsolation,
  upload.single('nismFile'),
  saveProfileStep
);
router.post(
  '/admin/staff',
  authenticateJWT,
  requirePermission('ACCESS_STAFF'),
  enforceTenantIsolation,
  upload.single('nismUpload'),
  createStaff
);
// --- Dashboard Stats ---
router.get(
  '/admin/dashboard-stats',
  authenticateJWT,
  requirePermission('ACCESS_DASHBOARD'),
  enforceTenantIsolation,
  getDashboardStats
);

router.get(
  '/admin/notifications',
  authenticateJWT,
  requireRoles(['ADMIN', 'SUPER_ADMIN', 'PRINCIPAL_OFFICER', 'COMPLIANCE_OFFICER', 'RESEARCHER']),
  enforceTenantIsolation,
  getAdminNotifications
);
router.put(
  '/admin/notifications/read',
  authenticateJWT,
  requireRoles(['ADMIN', 'SUPER_ADMIN', 'PRINCIPAL_OFFICER', 'COMPLIANCE_OFFICER', 'RESEARCHER']),
  enforceTenantIsolation,
  markAdminNotificationsAsRead
);

router.get(
  '/admin/staff',
  authenticateJWT,
  requireAnyPermission(['ACCESS_STAFF', 'ACCESS_COMPLIANCE']),
  enforceTenantIsolation,
  getStaff
);
router.put(
  '/admin/staff/:id',
  authenticateJWT,
  requirePermission('ACCESS_STAFF'),
  enforceTenantIsolation,
  upload.single('nismUpload'),
  updateStaff
);
router.post(
  '/admin/staff/:id/status',
  authenticateJWT,
  requirePermission('ACCESS_STAFF'),
  enforceTenantIsolation,
  toggleStaffStatus
);
router.delete(
  '/admin/staff/:id',
  authenticateJWT,
  requirePermission('ACCESS_STAFF'),
  enforceTenantIsolation,
  deleteStaff
);
router.post(
  '/admin/staff/:id/delete',
  authenticateJWT,
  requirePermission('ACCESS_STAFF'),
  enforceTenantIsolation,
  deleteStaff
);
router.post(
  '/admin/staff/:id/restore',
  authenticateJWT,
  requirePermission('ACCESS_STAFF'),
  enforceTenantIsolation,
  restoreStaff
);
router.get(
  '/admin/staff/:id/password',
  authenticateJWT,
  requirePermission('ACCESS_STAFF'),
  enforceTenantIsolation,
  getStaffPassword
);
router.post(
  '/admin/staff/:id/resend-password',
  authenticateJWT,
  requirePermission('ACCESS_STAFF'),
  enforceTenantIsolation,
  resendStaffCredentials
);
router.get(
  '/admin/researcher-dsc-permissions',
  authenticateJWT,
  requireAnyPermission(['MANAGE_STAFF_DSC', 'ACCESS_STAFF']),
  enforceTenantIsolation,
  getResearcherDscPermissions
);
router.put(
  '/admin/researcher-dsc-permissions/:id',
  authenticateJWT,
  requireAnyPermission(['MANAGE_STAFF_DSC', 'ACCESS_STAFF']),
  enforceTenantIsolation,
  updateResearcherDscPermission
);
router.post(
  '/admin/parse-nism-certificate',
  authenticateJWT,
  requireAnyPermission(['ACCESS_STAFF', 'ACCESS_DASHBOARD']),
  upload.single('nismCertificate'),
  parseNismCertificate
);

// Admin Client Management
router.get(
  '/admin/clients',
  authenticateJWT,
  requireAnyPermission(['ACCESS_CLIENTS', 'ACCESS_COMPLIANCE']),
  enforceTenantIsolation,
  getAdminClients
);
// Admin / Client KYC Reset API - Strictly authenticated
router.post(
  '/admin/clients/reset-kyc',
  authenticateJWT,
  requireRoles(['SUPER_ADMIN', 'ADMIN']),
  enforceTenantIsolation,
  resetClientKyc
);

// Permanent Delete User/Client API - Strictly authenticated (Super Admin & Admin only)
router.post(
  '/admin/clients/permanent-delete',
  authenticateJWT,
  requireRoles(['SUPER_ADMIN', 'ADMIN']),
  enforceTenantIsolation,
  permanentDeleteClient
);
router.get(
  '/admin/clients/deleted',
  authenticateJWT,
  requirePermission('ACCESS_CLIENTS'),
  enforceTenantIsolation,
  getAdminDeletedClients
);
router.post(
  '/admin/clients/:id/status',
  authenticateJWT,
  requirePermission('ACCESS_CLIENTS'),
  enforceTenantIsolation,
  toggleClientStatus
);
router.get(
  '/admin/clients/:id/communications',
  authenticateJWT,
  requirePermission('ACCESS_CLIENTS'),
  enforceTenantIsolation,
  getClientCommunications
);
router.put(
  '/admin/clients/:id/approve',
  authenticateJWT,
  requirePermission('ACCESS_CLIENTS'),
  enforceTenantIsolation,
  approveClient
);
router.put(
  '/admin/clients/:id',
  authenticateJWT,
  requirePermission('EDIT_CLIENTS'),
  enforceTenantIsolation,
  updateClient
);
router.delete(
  '/admin/clients/:id',
  authenticateJWT,
  requirePermission('DELETE_CLIENTS'),
  enforceTenantIsolation,
  deleteClient
);
router.post(
  '/admin/clients/:id/delete',
  authenticateJWT,
  requirePermission('DELETE_CLIENTS'),
  enforceTenantIsolation,
  deleteClient
);
router.post(
  '/admin/clients/:id/restore',
  authenticateJWT,
  requirePermission('DELETE_CLIENTS'),
  enforceTenantIsolation,
  restoreClient
);
router.post(
  '/admin/clients/:id/assign-plan',
  authenticateJWT,
  requirePermission('ACCESS_CLIENTS'),
  enforceTenantIsolation,
  assignPlanByAdmin
);
router.post(
  '/admin/subscriptions/:subscriptionId/preview-cancel',
  authenticateJWT,
  requirePermission('ACCESS_CLIENTS'),
  enforceTenantIsolation,
  previewSubscriptionCancellation
);
router.post(
  '/admin/subscriptions/:subscriptionId/cancel',
  authenticateJWT,
  requirePermission('ACCESS_CLIENTS'),
  enforceTenantIsolation,
  cancelSubscriptionByAdmin
);
router.get(
  '/admin/clients/:id/fee-summary',
  authenticateJWT,
  requirePermission('ACCESS_CLIENTS'),
  enforceTenantIsolation,
  getClientFeeSummaryEndpoint
);
router.get(
  '/admin/clients/:clientId/timeline',
  authenticateJWT,
  requireAnyPermission(['ACCESS_CLIENTS', 'ACCESS_COMPLIANCE']),
  enforceTenantIsolation,
  getClientTimeline
);

// Admin Client Digital Vaults & File Explorer (Role-Permission controlled)
router.get(
  '/admin/vaults',
  authenticateJWT,
  requireAnyPermission(['ACCESS_VAULTS', 'ACCESS_VAULTS_VIEW', 'ACCESS_VAULTS_FULL']),
  enforceTenantIsolation,
  listClientVaults
);
router.get(
  '/admin/vaults/:clientId',
  authenticateJWT,
  requireAnyPermission(['ACCESS_VAULTS', 'ACCESS_VAULTS_VIEW', 'ACCESS_VAULTS_FULL']),
  enforceTenantIsolation,
  getClientVaultDetails
);
router.post(
  '/admin/vaults/:clientId/recordings',
  authenticateJWT,
  requireAnyPermission(['ACCESS_VAULTS', 'ACCESS_VAULTS_FULL']),
  enforceTenantIsolation,
  upload.single('file'),
  uploadCallRecording
);
router.delete(
  '/admin/vaults/:clientId/recordings/:recordingId',
  authenticateJWT,
  requireAnyPermission(['ACCESS_VAULTS', 'ACCESS_VAULTS_FULL']),
  enforceTenantIsolation,
  deleteCallRecording
);
router.post(
  '/admin/vaults/:clientId/recordings/bulk-delete',
  authenticateJWT,
  requireAnyPermission(['ACCESS_VAULTS', 'ACCESS_VAULTS_FULL']),
  enforceTenantIsolation,
  bulkDeleteCallRecordings
);
router.post(
  '/admin/vaults/:clientId/recordings/:recordingId/scan',
  authenticateJWT,
  requireAnyPermission(['ACCESS_VAULTS', 'ACCESS_VAULTS_FULL']),
  enforceTenantIsolation,
  auditCallRecordingTranscript
);
router.post(
  '/admin/vaults/:clientId/recordings/:recordingId/auto-transcribe',
  authenticateJWT,
  requireAnyPermission(['ACCESS_VAULTS', 'ACCESS_VAULTS_FULL']),
  enforceTenantIsolation,
  autoTranscribeRecording
);
router.get(
  '/admin/vaults/:clientId/export-zip',
  authenticateJWT,
  requirePermission('ACCESS_VAULTS_FULL'),
  enforceTenantIsolation,
  exportClientVaultZip
);
router.get(
  '/admin/vaults/:clientId/export-folder/:folderKey',
  authenticateJWT,
  requirePermission('ACCESS_VAULTS_FULL'),
  enforceTenantIsolation,
  exportSingleFolder
);
router.get(
  '/admin/vaults/:clientId/invoice/:paymentId',
  authenticateJWT,
  requirePermission('ACCESS_VAULTS_FULL'),
  enforceTenantIsolation,
  downloadSingleInvoice
);
router.get(
  '/admin/vaults/:clientId/agreement',
  authenticateJWT,
  requirePermission('ACCESS_VAULTS_FULL'),
  enforceTenantIsolation,
  downloadAgreementPdf
);
router.get(
  '/admin/vaults/:clientId/research-report/:reportId',
  authenticateJWT,
  requirePermission('ACCESS_VAULTS_FULL'),
  enforceTenantIsolation,
  downloadSingleResearchReport
);

// ============================================================================
// Frequently Asked Questions (FAQ) - Client & Admin Endpoints
// ============================================================================
router.get(
  '/faqs',
  authenticateJWT,
  enforceTenantIsolation,
  getPublicFaqs
);
router.get(
  '/admin/faqs',
  authenticateJWT,
  requireAnyPermission(['ACCESS_TICKETS', 'ACCESS_SETTINGS']),
  enforceTenantIsolation,
  getAdminFaqs
);
router.post(
  '/admin/faqs',
  authenticateJWT,
  requireAnyPermission(['ACCESS_TICKETS', 'ACCESS_SETTINGS']),
  enforceTenantIsolation,
  createFaq
);
router.put(
  '/admin/faqs/:id',
  authenticateJWT,
  requireAnyPermission(['ACCESS_TICKETS', 'ACCESS_SETTINGS']),
  enforceTenantIsolation,
  updateFaq
);
router.delete(
  '/admin/faqs/:id',
  authenticateJWT,
  requireAnyPermission(['ACCESS_TICKETS', 'ACCESS_SETTINGS']),
  enforceTenantIsolation,
  deleteFaq
);

// Admin Category Management
router.get(
  '/admin/categories',
  authenticateJWT,
  requireAnyPermission(['ACCESS_DASHBOARD', 'ACCESS_PLANS', 'ACCESS_RESEARCH', 'ACCESS_L2_VERIFICATION', 'APPROVE_L2_PAYMENTS']),
  enforceTenantIsolation,
  getAdminCategories
);
router.post(
  '/admin/categories',
  authenticateJWT,
  requirePermission('ACCESS_PLANS'),
  enforceTenantIsolation,
  createCategory
);
router.put(
  '/admin/categories/:id',
  authenticateJWT,
  requirePermission('ACCESS_PLANS'),
  enforceTenantIsolation,
  updateCategory
);
router.post(
  '/admin/categories/:id/status',
  authenticateJWT,
  requirePermission('ACCESS_PLANS'),
  enforceTenantIsolation,
  toggleCategoryStatus
);

// Admin Plan Management
router.get(
  '/admin/plans',
  authenticateJWT,
  requireAnyPermission(['ACCESS_DASHBOARD', 'ACCESS_PLANS', 'ACCESS_RESEARCH', 'ACCESS_L2_VERIFICATION', 'APPROVE_L2_PAYMENTS']),
  enforceTenantIsolation,
  getAdminPlans
);
router.post(
  '/admin/plans',
  authenticateJWT,
  requirePermission('ACCESS_PLANS'),
  enforceTenantIsolation,
  createPlan
);
router.put(
  '/admin/plans/:id',
  authenticateJWT,
  requirePermission('ACCESS_PLANS'),
  enforceTenantIsolation,
  updatePlan
);
router.delete(
  '/admin/plans/:id',
  authenticateJWT,
  requirePermission('ACCESS_PLANS'),
  enforceTenantIsolation,
  deletePlan
);
router.post(
  '/admin/plans/:id/delete',
  authenticateJWT,
  requirePermission('ACCESS_PLANS'),
  enforceTenantIsolation,
  deletePlan
);
router.post(
  '/admin/plans/:id/restore',
  authenticateJWT,
  requirePermission('ACCESS_PLANS'),
  enforceTenantIsolation,
  restorePlan
);
router.post(
  '/admin/plans/:id/status',
  authenticateJWT,
  requirePermission('ACCESS_PLANS'),
  enforceTenantIsolation,
  togglePlanStatus
);

// Admin Role Management
router.get(
  '/admin/roles',
  authenticateJWT,
  requirePermission('ACCESS_ROLES'),
  getRoles
);
router.post(
  '/admin/roles',
  authenticateJWT,
  requirePermission('ACCESS_ROLES'),
  createRole
);
router.put(
  '/admin/roles/:id/permissions',
  authenticateJWT,
  requirePermission('ACCESS_ROLES'),
  updateRolePermissions
);
router.put(
  '/admin/roles/:id',
  authenticateJWT,
  requirePermission('ACCESS_ROLES'),
  updateRole
);
router.delete(
  '/admin/roles/:id',
  authenticateJWT,
  requirePermission('ACCESS_ROLES'),
  deleteRole
);

// Admin Coupon Management
router.get(
  '/admin/coupons',
  authenticateJWT,
  requireAnyPermission(['ACCESS_SETTINGS', 'ACCESS_PLANS', 'ACCESS_L2_VERIFICATION', 'APPROVE_L2_PAYMENTS']),
  enforceTenantIsolation,
  getCoupons
);
router.post(
  '/admin/coupons',
  authenticateJWT,
  requireAnyPermission(['ACCESS_SETTINGS', 'ACCESS_PLANS', 'CREATE_PLANS']),
  enforceTenantIsolation,
  createCoupon
);
router.put(
  '/admin/coupons/:id',
  authenticateJWT,
  requireAnyPermission(['ACCESS_SETTINGS', 'ACCESS_PLANS', 'EDIT_PLANS']),
  enforceTenantIsolation,
  updateCoupon
);
router.post(
  '/admin/coupons/:id/visibility',
  authenticateJWT,
  requireAnyPermission(['ACCESS_SETTINGS', 'ACCESS_PLANS', 'EDIT_PLANS']),
  enforceTenantIsolation,
  toggleCouponVisibility
);
router.post(
  '/admin/coupons/:id/status',
  authenticateJWT,
  requireAnyPermission(['ACCESS_SETTINGS', 'ACCESS_PLANS', 'EDIT_PLANS']),
  enforceTenantIsolation,
  toggleCouponStatus
);

// ----------------------------------------------------
// CLIENT PORTAL (ONBOARDING & MANAGEMENT)
// ----------------------------------------------------
router.post('/client/register', registerClient);

// Digio Dynamic KYC and eSign routes
router.post('/client/kyc/initiate', authenticateJWT, requireRoles(['CLIENT']), initiateKyc);
router.post('/client/agreement/initiate', authenticateJWT, requireRoles(['CLIENT']), initiateAgreementEsign);
router.post('/client/kyc/status', authenticateJWT, requireRoles(['CLIENT']), updateKycAgreementStatus);

router.get(
  '/client/profile',
  authenticateJWT,
  requireRoles(['CLIENT']),
  getClientProfile
);
router.put(
  '/client/profile',
  authenticateJWT,
  requireRoles(['CLIENT']),
  updateClientProfile
);
router.put(
  '/client/telegram',
  authenticateJWT,
  requireRoles(['CLIENT']),
  updateClientTelegramPreferences
);
router.post(
  '/client/telegram/test-ping',
  authenticateJWT,
  requireRoles(['CLIENT']),
  testClientTelegramPing
);

router.delete(
  '/client/account',
  authenticateJWT,
  requireRoles(['CLIENT']),
  deleteClientAccount
);
router.post(
  '/client/documents',
  authenticateJWT,
  requireRoles(['CLIENT']),
  upload.single('file'),
  uploadClientDocument
);

router.post(
  '/client/kyc/initiate-digio',
  authenticateJWT,
  requireRoles(['CLIENT']),
  initiateDigioKyc
);

router.post(
  '/client/kyc/initiate',
  authenticateJWT,
  requireRoles(['CLIENT']),
  initiateKyc
);

router.post(
  '/client/agreement/initiate',
  authenticateJWT,
  requireRoles(['CLIENT']),
  initiateAgreementEsign
);

router.post(
  '/client/kyc/status',
  authenticateJWT,
  requireRoles(['CLIENT']),
  updateKycAgreementStatus
);

router.post(
  '/client/kyc-agreement/status',
  authenticateJWT,
  requireRoles(['CLIENT']),
  updateKycAgreementStatus
);

router.post(
  '/client/kyc/verify',
  authenticateJWT,
  requireRoles(['CLIENT']),
  verifyKRA
);
router.post(
  '/client/consent',
  authenticateJWT,
  requireRoles(['CLIENT']),
  acceptConsent
);
router.post(
  '/client/esign',
  authenticateJWT,
  requireRoles(['CLIENT']),
  signAgreement
);
router.get(
  '/client/plans',
  authenticateJWT,
  requireRoles(['CLIENT']),
  enforceTenantIsolation,
  getPlans
);
router.post(
  '/client/payments/manual',
  authenticateJWT,
  requireRoles(['CLIENT']),
  upload.fields([{ name: 'receipt', maxCount: 1 }, { name: 'screenshot', maxCount: 1 }]),
  submitManualPayment
);
router.get(
  '/client/fee-summary',
  authenticateJWT,
  requireRoles(['CLIENT']),
  getClientFeeSummaryForSelf
);
router.post(
  '/admin/payments/verify',
  authenticateJWT,
  requireAnyPermission(['ACCESS_PAYMENT_QR_VERIFICATION', 'ACCESS_PAYMENTS']),
  enforceTenantIsolation,
  verifyManualPayment
);
router.get(
  '/admin/payments',
  authenticateJWT,
  requireAnyPermission(['ACCESS_PAYMENTS', 'APPROVE_L2_PAYMENTS', 'ACCESS_L2_VERIFICATION']),
  enforceTenantIsolation,
  getAdminPayments
);
router.post(
  '/admin/payments/:id/send-email',
  authenticateJWT,
  requirePermission('ACCESS_PAYMENTS'),
  enforceTenantIsolation,
  sendPaymentInvoiceEmail
);

router.post(
  '/client/coupons/apply',
  authenticateJWT,
  requireRoles(['CLIENT']),
  enforceTenantIsolation,
  applyCoupon
);

router.get(
  '/client/payments/:id/invoice',
  authenticateJWT,
  downloadInvoice
);

// ----------------------------------------------------
// PAYMENTS WEBHOOK (RAZORPAY SIMULATOR)
// ----------------------------------------------------
router.post('/webhook/razorpay', handleRazorpayWebhook);

// ----------------------------------------------------
// PAYMENT GATEWAY STATUS CHECK
// ----------------------------------------------------
router.get(
  '/payment/gateway-status',
  authenticateJWT,
  getPaymentGatewayStatus
);

// ----------------------------------------------------
// RAZORPAY REAL PAYMENT INTEGRATION
// ----------------------------------------------------
router.post(
  '/payment/razorpay/initiate',
  authenticateJWT,
  requireRoles(['CLIENT']),
  initiateRazorpayPayment
);
router.post(
  '/payment/razorpay/verify',
  authenticateJWT,
  requireRoles(['CLIENT']),
  verifyRazorpayPayment
);

// ----------------------------------------------------
// CASHFREE REAL PAYMENT INTEGRATION
// ----------------------------------------------------
router.post(
  '/payment/cashfree/initiate',
  authenticateJWT,
  requireRoles(['CLIENT']),
  initiateCashfreePayment
);
router.post(
  '/payment/cashfree/verify',
  authenticateJWT,
  requireRoles(['CLIENT']),
  verifyCashfreePayment
);

// ----------------------------------------------------
// CCAVENUE REAL PAYMENT INTEGRATION
// ----------------------------------------------------
router.post(
  '/payment/ccavenue/initiate',
  authenticateJWT,
  requireRoles(['CLIENT']),
  initiateCCAvenuePayment
);
router.post('/payment/ccavenue/response', handleCCAvenueResponse);

// ----------------------------------------------------
// RESEARCH MODULE
// ----------------------------------------------------
router.post(
  '/research',
  authenticateJWT,
  requirePermission('ACCESS_RESEARCH'),
  enforceTenantIsolation,
  createResearch
);
router.put(
  '/research/:id',
  authenticateJWT,
  requirePermission('ACCESS_RESEARCH'),
  enforceTenantIsolation,
  updateResearch
);
router.post(
  '/research/:id/publish',
  authenticateJWT,
  requirePermission('ACCESS_RESEARCH'),
  enforceTenantIsolation,
  publishResearch
);
router.get(
  '/research/list',
  authenticateJWT,
  (req: any, res: any, next: any) => {
    if (req.user?.role === 'CLIENT') return next();
    return requireAnyPermission(['ACCESS_RESEARCH', 'ACCESS_COMPLIANCE', 'ACCESS_DASHBOARD'])(req, res, next);
  },
  enforceTenantIsolation,
  listResearch
);
router.get(
  '/research/:id/detail',
  authenticateJWT,
  (req: any, res: any, next: any) => {
    if (req.user?.role === 'CLIENT') return next();
    return requireAnyPermission(['ACCESS_RESEARCH', 'ACCESS_COMPLIANCE', 'ACCESS_DASHBOARD'])(req, res, next);
  },
  enforceTenantIsolation,
  viewResearchDetail
);

// ----------------------------------------------------
// COMPLIANCE & DEPOSIT ENGINE
router.use('/compliance', requireComplianceEnabled);
// ----------------------------------------------------
router.post(
  '/compliance/check',
  authenticateJWT,
  requireAnyPermission(['ACCESS_COMPLIANCE', 'ACCESS_DASHBOARD']),
  enforceTenantIsolation,
  runComplianceCheck
);
router.get(
  '/compliance/alerts',
  authenticateJWT,
  requireAnyPermission(['ACCESS_COMPLIANCE', 'ACCESS_DASHBOARD']),
  enforceTenantIsolation,
  getAlerts
);
router.get(
  '/compliance/dashboard-metrics',
  authenticateJWT,
  requireAnyPermission(['ACCESS_COMPLIANCE', 'ACCESS_DASHBOARD']),
  getComplianceDashboardMetrics
);
router.get(
  '/compliance/periodic-report-data',
  authenticateJWT,
  requireAnyPermission(['ACCESS_COMPLIANCE', 'ACCESS_DASHBOARD']),
  enforceTenantIsolation,
  getPeriodicReportData
);
router.get(
  '/compliance/periodic-report-meta',
  authenticateJWT,
  requireAnyPermission(['ACCESS_COMPLIANCE', 'ACCESS_DASHBOARD']),
  enforceTenantIsolation,
  getPeriodicReportMeta
);
router.post(
  '/compliance/alerts/:id/close',
  authenticateJWT,
  requirePermission('ACCESS_COMPLIANCE'),
  enforceTenantIsolation,
  upload.single('proof'),
  closeAlert
);
router.get(
  '/compliance/checklist',
  authenticateJWT,
  requireAnyPermission(['ACCESS_CHECKLIST', 'ACCESS_COMPLIANCE']),
  enforceTenantIsolation,
  getChecklist
);
router.get(
  '/compliance/checklist/history',
  authenticateJWT,
  requireAnyPermission(['ACCESS_CHECKLIST', 'ACCESS_COMPLIANCE']),
  enforceTenantIsolation,
  getChecklistHistory
);
router.post(
  '/compliance/checklist/:requirementId',
  authenticateJWT,
  requireAnyPermission(['ACCESS_CHECKLIST', 'ACCESS_COMPLIANCE']),
  enforceTenantIsolation,
  upload.single('proofDocumentUrl'),
  updateAuditStatus
);
router.get(
  '/compliance/penalties',
  authenticateJWT,
  requirePermission('ACCESS_COMPLIANCE'),
  enforceTenantIsolation,
  getPenalties
);
router.post(
  '/compliance/penalties/:id/resolve',
  authenticateJWT,
  requirePermission('ACCESS_COMPLIANCE'),
  enforceTenantIsolation,
  upload.single('proof'),
  resolvePenalty
);

// ----------------------------------------------------
// CLIENT PORTAL & TICKETS
// ----------------------------------------------------
router.get(
  '/client/market-overview',
  authenticateJWT,
  getMarketOverview
);

router.get(
  '/client/news-feed',
  authenticateJWT,
  getNewsFeed
);

router.get(
  '/client/subscriptions',
  authenticateJWT,
  requireRoles(['CLIENT']),
  enforceTenantIsolation,
  getSubscriptions
);
router.get(
  '/client/payments',
  authenticateJWT,
  requireRoles(['CLIENT']),
  enforceTenantIsolation,
  getPaymentHistory
);
router.put(
  '/client/profile',
  authenticateJWT,
  requireRoles(['CLIENT']),
  enforceTenantIsolation,
  updateProfile
);
router.get(
  '/client/notifications',
  authenticateJWT,
  requireRoles(['CLIENT']),
  enforceTenantIsolation,
  getNotifications
);
router.put(
  '/client/notifications/read',
  authenticateJWT,
  requireRoles(['CLIENT']),
  enforceTenantIsolation,
  markNotificationsAsRead
);

// TICKETS
router.post(
  '/client/tickets',
  authenticateJWT,
  requireRoles(['CLIENT']),
  enforceTenantIsolation,
  upload.single('attachment'),
  createTicket
);
router.get(
  '/client/tickets',
  authenticateJWT,
  requireRoles(['CLIENT']),
  enforceTenantIsolation,
  listTickets
);
router.get(
  '/client/tickets/:id',
  authenticateJWT,
  requireRoles(['CLIENT']),
  enforceTenantIsolation,
  getTicket
);
router.post(
  '/client/tickets/:id/reply',
  authenticateJWT,
  requireRoles(['CLIENT']),
  enforceTenantIsolation,
  upload.single('attachment'),
  replyTicket
);

// ADMIN/STAFF TICKETS
router.get(
  '/admin/tickets',
  authenticateJWT,
  enforceTenantIsolation,
  listAdminTickets
);
router.get(
  '/admin/tickets/:id',
  authenticateJWT,
  enforceTenantIsolation,
  getAdminTicket
);
router.get(
  '/client/coupons',
  authenticateJWT,
  enforceTenantIsolation,
  getClientCoupons
);
router.post(
  '/client/coupons/apply',
  authenticateJWT,
  enforceTenantIsolation,
  applyCoupon
);
router.post(
  '/admin/tickets/:id/reply',
  authenticateJWT,
  enforceTenantIsolation,
  upload.single('attachment'),
  replyAdminTicket
);
router.post(
  '/admin/tickets/:id/close',
  authenticateJWT,
  enforceTenantIsolation,
  closeAdminTicket
);


// ----------------------------------------------------
// SIGNAL & STOCK MANAGEMENT
// ----------------------------------------------------
router.get(
  '/stocks',
  authenticateJWT,
  getStocks
);
router.get(
  '/signals',
  authenticateJWT,
  enforceTenantIsolation,
  listSignals
);
router.post(
  '/signals',
  authenticateJWT,
  requirePermission('ACCESS_RESEARCH'),
  enforceTenantIsolation,
  upload.single('report'),
  createSignal
);
router.patch(
  '/signals/:id/close',
  authenticateJWT,
  requirePermission('ACCESS_RESEARCH'),
  enforceTenantIsolation,
  closeSignal
);
router.post(
  '/signals/:id/report',
  authenticateJWT,
  requirePermission('ACCESS_RESEARCH'),
  enforceTenantIsolation,
  upload.single('report'),
  uploadReport
);
router.post(
  '/signals/:id/messages',
  authenticateJWT,
  requirePermission('ACCESS_RESEARCH'),
  enforceTenantIsolation,
  addSignalMessage
);

// TRADE SIGNAL MULTI-CHANNEL DELIVERY REPORTS
router.get(
  '/signals/delivery-reports/master',
  authenticateJWT,
  enforceTenantIsolation,
  requireAnyPermission(['ACCESS_DELIVERY_REPORTS', 'VIEW_ALL_DELIVERIES']),
  getMasterDeliveryReport
);
router.get(
  '/signals/delivery-reports/channel/:channel',
  authenticateJWT,
  enforceTenantIsolation,
  requireAnyPermission(['ACCESS_DELIVERY_REPORTS', 'VIEW_ALL_DELIVERIES']),
  getChannelDeliveryReport
);
router.post(
  '/signals/delivery-reports/sync-dlr',
  authenticateJWT,
  enforceTenantIsolation,
  requireAnyPermission(['ACCESS_DELIVERY_REPORTS', 'VIEW_ALL_DELIVERIES']),
  syncSmsDeliveryReports
);
router.post(
  '/admin/telegram/test',
  authenticateJWT,
  enforceTenantIsolation,
  testTelegramBotConnection
);
router.post(
  '/admin/telegram/set-webhook',
  authenticateJWT,
  enforceTenantIsolation,
  setTelegramWebhookEndpoint
);
router.get(
  '/admin/telegram/webhook-info',
  authenticateJWT,
  enforceTenantIsolation,
  getTelegramWebhookStatus
);


// ----------------------------------------------------
// RESEARCHER SIGNATURE, AADHAAR ESIGN & DSC ROUTES
// ----------------------------------------------------
router.get(
  '/researcher/signature-settings',
  authenticateJWT,
  enforceTenantIsolation,
  getSignatureSettings
);

router.put(
  '/researcher/signature-settings',
  authenticateJWT,
  enforceTenantIsolation,
  updateSignatureSettings
);

router.post(
  '/researcher/signature/upload',
  authenticateJWT,
  enforceTenantIsolation,
  upload.single('signature'),
  uploadResearcherSignature
);

router.post(
  '/researcher/esign/initiate',
  authenticateJWT,
  requirePermission('ACCESS_RESEARCH'),
  enforceTenantIsolation,
  upload.single('report'),
  initiateReportAadhaarEsign
);

router.post(
  '/researcher/esign/complete',
  authenticateJWT,
  requirePermission('ACCESS_RESEARCH'),
  enforceTenantIsolation,
  completeReportAadhaarEsign
);

router.post(
  '/researcher/esign/use-daily-stamp',
  authenticateJWT,
  requirePermission('ACCESS_RESEARCH'),
  enforceTenantIsolation,
  upload.single('report'),
  useDailyAadhaarSign
);

router.post(
  '/researcher/dsc/save-signed-report',
  authenticateJWT,
  requirePermission('ACCESS_RESEARCH'),
  enforceTenantIsolation,
  upload.single('report'),
  saveDscSignedReport
);

router.post(
  '/researcher/dsc/verify-token',
  authenticateJWT,
  requirePermission('ACCESS_RESEARCH'),
  enforceTenantIsolation,
  verifyDscToken
);

// Dynamic DSC Bridge endpoints (Dynamic domain & cloud compatible)
router.get('/dsc-bridge/download', dscBridgeDownloadZip);
router.get('/dsc-bridge/download-setup', dscBridgeDownloadExe);
router.get('/researcher/dsc/bridge/download', dscBridgeDownloadZip);
router.get('/researcher/dsc/bridge/download-setup', dscBridgeDownloadExe);
router.get('/dsc-bridge/ping', dscBridgePing);
router.get('/dsc-bridge/token-status', optionalAuthenticateJWT, dscBridgeTokenStatus);
router.post('/dsc-bridge/sign-pdf', optionalAuthenticateJWT, dscBridgeSignPdf);

router.get('/researcher/dsc/bridge/ping', dscBridgePing);
router.get('/researcher/dsc/bridge/token-status', optionalAuthenticateJWT, dscBridgeTokenStatus);
router.post('/researcher/dsc/bridge/sign-pdf', optionalAuthenticateJWT, dscBridgeSignPdf);

// ----------------------------------------------------
// COMPLAINTS & GRIEVANCES
// ----------------------------------------------------
router.get(
  '/compliance/complaints',
  authenticateJWT,
  requirePermission('ACCESS_COMPLIANCE'),
  enforceTenantIsolation,
  getComplaints
);
router.post(
  '/compliance/complaints',
  authenticateJWT,
  requirePermission('ACCESS_COMPLIANCE'),
  enforceTenantIsolation,
  createComplaint
);

// Client-specific complaint routes
router.get(
  '/client/complaints',
  authenticateJWT,
  enforceTenantIsolation,
  getComplaints
);
router.post(
  '/client/complaints',
  authenticateJWT,
  enforceTenantIsolation,
  createComplaint
);
router.put(
  '/compliance/complaints/:id/resolve',
  authenticateJWT,
  requirePermission('ACCESS_COMPLIANCE'),
  enforceTenantIsolation,
  upload.single('proof'),
  resolveComplaint
);
router.delete(
  '/compliance/complaints/:id',
  authenticateJWT,
  requirePermission('ACCESS_COMPLIANCE'),
  enforceTenantIsolation,
  deleteComplaint
);

// ----------------------------------------------------
// RESOURCES MANAGEMENT
// ----------------------------------------------------
router.post(
  '/super-admin/resources',
  authenticateJWT,
  requireRoles(['SUPER_ADMIN']),
  upload.single('file'),
  uploadResource
);

router.delete(
  '/super-admin/resources/:id',
  authenticateJWT,
  requireRoles(['SUPER_ADMIN']),
  deleteResource
);

router.get(
  '/resources',
  authenticateJWT,
  getResources
);

// ----------------------------------------------------
// LOCATIONS MANAGEMENT
// ----------------------------------------------------
router.get(
  '/locations/states',
  getStates
);

// ----------------------------------------------------
// VIDEO KYC & IPV (V-CIP) ENDPOINTS
// ----------------------------------------------------
router.post('/video-kyc/create-session', authenticateJWT, createVideoKycSession);
router.post('/video-kyc/start-early/:sessionId', authenticateJWT, startEarlySession);
router.get('/video-kyc/sessions', authenticateJWT, listVideoKycSessions);
router.get('/video-kyc/session/:sessionId', getSessionDetails); // Accessible by session participants
router.post('/video-kyc/verify-otp', verifyVideoKycOtp); // 4-digit OTP verification for client
router.post('/video-kyc/resend-otp', resendVideoKycOtp); // Resend fresh OTP to client registered email
router.post(
  '/video-kyc/upload/:sessionId',
  (req, res, next) => {
    upload.single('recording')(req, res, (err: any) => {
      if (err) {
        console.error('❌ [VIDEO-KYC MULTER ERROR]:', err);
        return res.status(400).json({
          success: false,
          message: err?.message || 'File upload error during Video KYC upload.'
        });
      }
      next();
    });
  },
  uploadRecording
);
router.post('/video-kyc/review/:sessionId', authenticateJWT, reviewSession);
router.get('/video-kyc/settings', authenticateJWT, getVideoKycSettings);
router.put('/video-kyc/settings', authenticateJWT, updateVideoKycSettings);

// ----------------------------------------------------
// GENERIC DOWNLOAD (Bypasses Nginx Static Block)
// ----------------------------------------------------
router.get('/download', async (req, res) => {
  try {
    let fileUrl = req.query.path as string;
    if (!fileUrl) {
      return res.status(400).json({ success: false, message: 'Invalid file path' });
    }

    if (fileUrl.startsWith('http://') || fileUrl.startsWith('https://')) {
      try {
        fileUrl = new URL(fileUrl).pathname;
      } catch {}
    }

    try {
      fileUrl = decodeURIComponent(fileUrl);
    } catch {}

    // Prevent directory traversal
    const normalizedUrl = path.normalize(fileUrl).replace(/^(\.\.[\/\\])+/, '');
    const relativePath = normalizedUrl.replace(/^[\/\\]?uploads[\/\\]/, '');
    const fileName = path.basename(normalizedUrl);

    const roots = [
      getUploadRoot(),
      path.resolve(process.cwd(), '../uploads'),
      path.resolve(process.cwd(), 'uploads'),
      path.resolve(__dirname, '../../uploads'),
      path.resolve(__dirname, '../../../uploads')
    ];

    const subfolders = ['research', 'resources', 'policies', 'branding', 'agreements', 'payments', 'compliance', 'kyc', 'staff', 'tickets'];

    let foundPath: string | null = null;

    // 1. Check relative path directly
    for (const root of roots) {
      const p = path.resolve(root, relativePath);
      if (fs.existsSync(p) && fs.statSync(p).isFile()) {
        foundPath = p;
        break;
      }
    }

    // 2. Check direct fileName at root
    if (!foundPath) {
      for (const root of roots) {
        const p = path.resolve(root, fileName);
        if (fs.existsSync(p) && fs.statSync(p).isFile()) {
          foundPath = p;
          break;
        }
      }
    }

    // 3. Search across all known subfolders
    if (!foundPath) {
      for (const root of roots) {
        for (const sub of subfolders) {
          const p = path.resolve(root, sub, fileName);
          if (fs.existsSync(p) && fs.statSync(p).isFile()) {
            foundPath = p;
            break;
          }
        }
        if (foundPath) break;
      }
    }

    // 4. Stem/Fuzzy matching if exact timestamped filename was rotated/modified or uploaded with a different prefix
    if (!foundPath) {
      const stems = new Set<string>();
      let tempName = fileName;
      while (/^\d+_(.+)$/.test(tempName)) {
        tempName = tempName.replace(/^\d+_/, '');
        if (tempName) stems.add(tempName);
      }
      const cleanBase = fileName.replace(/^(\d+_)+/, '');
      if (cleanBase) stems.add(cleanBase);

      const candidateMatches: { filePath: string; mtime: number; score: number }[] = [];

      for (const root of roots) {
        if (!fs.existsSync(root)) continue;
        const foldersToScan = ['', ...subfolders];
        for (const sub of foldersToScan) {
          const dir = sub ? path.resolve(root, sub) : root;
          if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) continue;
          try {
            const files = fs.readdirSync(dir);
            for (const f of files) {
              const fullFPath = path.resolve(dir, f);
              if (!fs.statSync(fullFPath).isFile()) continue;

              for (const stem of stems) {
                if (f === stem) {
                  candidateMatches.push({ filePath: fullFPath, mtime: fs.statSync(fullFPath).mtimeMs, score: 100 });
                } else if (f.endsWith(stem)) {
                  candidateMatches.push({ filePath: fullFPath, mtime: fs.statSync(fullFPath).mtimeMs, score: 80 });
                } else if (cleanBase.length > 4 && f.toLowerCase().includes(cleanBase.toLowerCase())) {
                  candidateMatches.push({ filePath: fullFPath, mtime: fs.statSync(fullFPath).mtimeMs, score: 50 });
                }
              }
            }
          } catch {}
        }
      }

      if (candidateMatches.length > 0) {
        candidateMatches.sort((a, b) => b.score - a.score || b.mtime - a.mtime);
        foundPath = candidateMatches[0].filePath;
      }
    }

    // 5. On-Demand Dynamic Agreement PDF Generation
    if (!foundPath && (fileName.includes('_signed_agreement') || fileUrl.includes('agreement'))) {
      try {
        const clientMatch = fileName.match(/^([a-f0-9]{24})_signed_agreement/i) || fileUrl.match(/([a-f0-9]{24})/i);
        if (clientMatch && clientMatch[1]) {
          const clientId = clientMatch[1];
          const pdfBuffer = await generateAgreementPdf(clientId, { isSigned: true });
          if (pdfBuffer && pdfBuffer.length > 0) {
            const saveDir = path.resolve(getUploadRoot(), 'agreements');
            if (!fs.existsSync(saveDir)) {
              try { fs.mkdirSync(saveDir, { recursive: true }); } catch {}
            }
            const savePath = path.resolve(saveDir, fileName.endsWith('.pdf') ? fileName : `${fileName}.pdf`);
            try { fs.writeFileSync(savePath, pdfBuffer); } catch {}
            res.setHeader('Content-Type', 'application/pdf');
            res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
            return res.send(pdfBuffer);
          }
        }
      } catch (genErr) {
        console.warn('[DOWNLOAD] Agreement PDF dynamic generation failed:', genErr);
      }
    }

    // 6. On-Demand Dynamic Invoice PDF Generation
    if (!foundPath && (fileName.toLowerCase().includes('invoice') || fileUrl.toLowerCase().includes('invoice'))) {
      try {
        const invMatch = fileName.match(/^Invoice_([a-zA-Z0-9_-]+)\.pdf/i) || fileUrl.match(/Invoice_([a-zA-Z0-9_-]+)/i) || fileName.match(/^([a-f0-9]{24})/i);
        if (invMatch && invMatch[1]) {
          const identifier = invMatch[1];
          const pdfBuffer = await generateInvoicePdf(identifier);
          if (pdfBuffer && pdfBuffer.length > 0) {
            const saveDir = path.resolve(getUploadRoot(), 'payments');
            if (!fs.existsSync(saveDir)) {
              try { fs.mkdirSync(saveDir, { recursive: true }); } catch {}
            }
            const savePath = path.resolve(saveDir, fileName.endsWith('.pdf') ? fileName : `${fileName}.pdf`);
            try { fs.writeFileSync(savePath, pdfBuffer); } catch {}
            res.setHeader('Content-Type', 'application/pdf');
            res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
            return res.send(pdfBuffer);
          }
        }
      } catch (invErr) {
        console.warn('[DOWNLOAD] Invoice PDF dynamic generation failed:', invErr);
      }
    }

    if (foundPath) {
      const ext = path.extname(foundPath).toLowerCase();
      if (ext === '.pdf') {
        res.setHeader('Content-Type', 'application/pdf');
      }
      return res.download(foundPath, fileName);
    } else {
      return res.status(404).json({ success: false, message: 'File not found on server' });
    }
  } catch (err: any) {
    console.error('[DOWNLOAD ERROR]:', err);
    return res.status(500).json({ success: false, message: 'Internal server error during download' });
  }
});


// ----------------------------------------------------
// SECRET COMPLIANCE VAULT (LIVE CYCLE OVERRIDE)
// ----------------------------------------------------
router.post('/files/send-export-email', authenticateJWT, upload.single('file'), dispatchExportFileEmail);
router.post('/admin/payments/:id/l2-action', authenticateJWT, requireAnyPermission(['ACCESS_PAYMENTS', 'APPROVE_L2_PAYMENTS', 'ACCESS_L2_VERIFICATION']), handleL2PaymentAction);
router.post('/admin/secret-vault/send-otp', authenticateJWT, requireRoles(['SUPER_ADMIN', 'ADMIN']), requestVaultOtp);
router.post('/admin/secret-vault/verify-otp', authenticateJWT, requireRoles(['SUPER_ADMIN', 'ADMIN']), verifyVaultOtp);
router.get('/admin/secret-vault/penalties', authenticateJWT, requireRoles(['SUPER_ADMIN', 'ADMIN']), requireVaultToken, getVaultPenalties);
router.post('/admin/secret-vault/toggle-mask', authenticateJWT, requireRoles(['SUPER_ADMIN', 'ADMIN']), requireVaultToken, togglePenaltyMask);
router.get('/admin/secret-vault/complaints', authenticateJWT, requireRoles(['SUPER_ADMIN', 'ADMIN']), requireVaultToken, getVaultComplaints);
router.post('/admin/secret-vault/toggle-complaint-mask', authenticateJWT, requireRoles(['SUPER_ADMIN', 'ADMIN']), requireVaultToken, toggleComplaintMask);

import {
  listAdminBaskets,
  getAdminBasketLiveQuotes,
  createBasket,
  updateBasket,
  rebalanceBasket,
  listClientBaskets,
  subscribeStandaloneBasket,
  startClientBasketPortfolio,
  previewClientRebalance,
  applyClientRebalance,
  resetClientBasketPortfolio,
  getAdminBasketSubscribers,
  assignBasketToClient
} from '../controllers/basketController';
import {
  listAdminStrategies,
  getAdminFnoMeta,
  getAdminFnoStocks,
  createStrategy,
  updateStrategy,
  closeStrategy,
  deleteStrategy,
  listClientStrategies,
  subscribeStandaloneStrategy,
  assignStrategyToClient
} from '../controllers/strategyController';

// ----------------------------------------------------
// BASKET & STRATEGY ROUTES (ISOLATED)
// ----------------------------------------------------
router.get('/admin/baskets', authenticateJWT, requireRoles(['ADMIN', 'SUPER_ADMIN', 'RESEARCHER', 'COMPLIANCE_OFFICER']), requireAnyPermission(['ACCESS_BASKETS', 'VIEW_BASKETS', 'MANAGE_BASKETS', 'ACCESS_PLANS']), listAdminBaskets);
router.get('/admin/baskets/live-quotes', authenticateJWT, requireRoles(['ADMIN', 'SUPER_ADMIN', 'RESEARCHER', 'COMPLIANCE_OFFICER']), requireAnyPermission(['ACCESS_BASKETS', 'VIEW_BASKETS', 'MANAGE_BASKETS', 'ACCESS_PLANS']), getAdminBasketLiveQuotes);
router.get('/admin/baskets/:id/subscribers', authenticateJWT, requireRoles(['ADMIN', 'SUPER_ADMIN', 'RESEARCHER', 'COMPLIANCE_OFFICER']), requireAnyPermission(['ACCESS_BASKETS', 'VIEW_BASKETS', 'MANAGE_BASKETS', 'ACCESS_PLANS']), getAdminBasketSubscribers);
router.post('/admin/baskets/:id/assign', authenticateJWT, requireRoles(['ADMIN', 'SUPER_ADMIN', 'RESEARCHER']), requireAnyPermission(['ASSIGN_BASKETS', 'MANAGE_BASKETS']), assignBasketToClient);
router.post('/admin/baskets', authenticateJWT, requireRoles(['ADMIN', 'SUPER_ADMIN', 'RESEARCHER']), requireAnyPermission(['MANAGE_BASKETS', 'ACCESS_BASKETS']), createBasket);
router.put('/admin/baskets/:id', authenticateJWT, requireRoles(['ADMIN', 'SUPER_ADMIN', 'RESEARCHER']), requireAnyPermission(['MANAGE_BASKETS', 'ACCESS_BASKETS']), updateBasket);
router.post('/admin/baskets/:id/rebalance', authenticateJWT, requireRoles(['ADMIN', 'SUPER_ADMIN', 'RESEARCHER']), requireAnyPermission(['MANAGE_BASKETS', 'ACCESS_BASKETS']), rebalanceBasket);
router.get('/client/baskets', authenticateJWT, requireRoles(['CLIENT']), listClientBaskets);
router.post('/client/baskets/:id/subscribe', authenticateJWT, requireRoles(['CLIENT']), subscribeStandaloneBasket);
router.post('/client/baskets/:id/start-portfolio', authenticateJWT, requireRoles(['CLIENT']), startClientBasketPortfolio);
router.get('/client/baskets/:id/rebalance-preview', authenticateJWT, requireRoles(['CLIENT']), previewClientRebalance);
router.post('/client/baskets/:id/apply-rebalance', authenticateJWT, requireRoles(['CLIENT']), applyClientRebalance);
router.delete('/client/baskets/:id/portfolio', authenticateJWT, requireRoles(['CLIENT']), resetClientBasketPortfolio);

// STRATEGY ROUTES (F&O MULTI-LEG)
router.get('/admin/strategies', authenticateJWT, requireRoles(['ADMIN', 'SUPER_ADMIN', 'RESEARCHER', 'COMPLIANCE_OFFICER']), listAdminStrategies);
router.get('/admin/strategies/fno-meta', authenticateJWT, requireRoles(['ADMIN', 'SUPER_ADMIN', 'RESEARCHER', 'COMPLIANCE_OFFICER']), getAdminFnoMeta);
router.get('/admin/strategies/fno-stocks', authenticateJWT, requireRoles(['ADMIN', 'SUPER_ADMIN', 'RESEARCHER', 'COMPLIANCE_OFFICER']), getAdminFnoStocks);
router.post('/admin/strategies', authenticateJWT, requireRoles(['RESEARCHER']), createStrategy);
router.put('/admin/strategies/:id', authenticateJWT, requireRoles(['RESEARCHER']), updateStrategy);
router.post('/admin/strategies/:id/close', authenticateJWT, requireRoles(['RESEARCHER']), closeStrategy);
router.delete('/admin/strategies/:id', authenticateJWT, requireRoles(['ADMIN', 'SUPER_ADMIN']), deleteStrategy);
router.post('/admin/strategies/:id/assign', authenticateJWT, requireRoles(['ADMIN', 'SUPER_ADMIN']), assignStrategyToClient);
router.get('/client/strategies', authenticateJWT, requireRoles(['CLIENT']), listClientStrategies);
router.post('/client/strategies/:id/subscribe', authenticateJWT, requireRoles(['CLIENT']), subscribeStandaloneStrategy);

export default router;

