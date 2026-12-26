"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.runAutomatedComplianceSweep = void 0;
require("dotenv/config");
const jwtSecret_1 = require("./config/jwtSecret");
// Synchronize global JWT and refresh secrets with secure machine-persistent secrets
process.env.JWT_SECRET = (0, jwtSecret_1.getJwtSecret)();
process.env.REFRESH_SECRET = (0, jwtSecret_1.getRefreshSecret)();
process.on('uncaughtException', (err) => {
    console.error('UNCAUGHT EXCEPTION:', err);
});
process.on('unhandledRejection', (reason, promise) => {
    console.error('UNHANDLED REJECTION:', reason);
});
const express_1 = __importDefault(require("express"));
const http_1 = __importDefault(require("http"));
const cors_1 = __importDefault(require("cors"));
const helmet_1 = __importDefault(require("helmet"));
const path_1 = __importDefault(require("path"));
const fs_1 = __importDefault(require("fs"));
const node_cron_1 = __importDefault(require("node-cron"));
const api_1 = __importDefault(require("./routes/api"));
const db_1 = require("./config/db");
const cronService_1 = require("./services/cronService");
const complianceController_1 = require("./controllers/complianceController");
const third_party_api_1 = require("./third-party-api");
const videoKycSocket_1 = require("./services/videoKycSocket");
const telegramPoller_1 = require("./services/telegramPoller");
const dscBridgeService_1 = require("./services/dscBridgeService");
const app = (0, express_1.default)();
const httpServer = http_1.default.createServer(app);
const PORT = process.env.PORT ? parseInt(process.env.PORT) : 5000;
// Security Middlewares
app.use((0, helmet_1.default)({
    crossOriginResourcePolicy: false // Allow serving files to external domains locally
}));
app.use((0, cors_1.default)({
    origin: true,
    credentials: true
}));
app.use(express_1.default.json({ limit: '50mb' }));
app.use(express_1.default.urlencoded({ extended: true, limit: '50mb' }));
// Global body-parser error handler
app.use((err, req, res, next) => {
    if (err instanceof SyntaxError && 'body' in err) {
        return res.status(400).json({ success: false, message: 'Invalid JSON payload received.' });
    }
    if (err?.type === 'entity.too.large') {
        return res.status(413).json({ success: false, message: 'Request payload too large (max 50MB).' });
    }
    next(err);
});
// Request Logger Middleware (Prints all incoming API calls to console)
app.use((req, res, next) => {
    const start = Date.now();
    const url = req.originalUrl || req.url;
    res.on('finish', () => {
        const duration = Date.now() - start;
        const status = res.statusCode;
        const statusColor = status >= 400 ? '❌' : '✅';
        console.log(`${statusColor} [${req.method}] ${url} -> ${status} (${duration}ms)`);
    });
    next();
});
// Serve Uploads as Static Folder (multi-root & dual-path for live reverse proxies)
const staticUploadCandidates = [
    path_1.default.resolve(process.cwd(), '../uploads'),
    path_1.default.resolve(process.cwd(), 'uploads'),
    path_1.default.resolve(__dirname, '../../uploads'),
    path_1.default.resolve(__dirname, '../../../uploads'),
];
staticUploadCandidates.forEach((dirPath) => {
    if (fs_1.default.existsSync(dirPath)) {
        app.use('/uploads', express_1.default.static(dirPath));
        app.use('/backend/uploads', express_1.default.static(dirPath));
    }
});
// Fallback for /uploads that are missing statically: forward to the robust /api/v1/download handler
const uploadsFallbackHandler = (req, res) => {
    const cleanPath = req.path.replace(/^\/backend/, '');
    const targetPath = `/uploads${cleanPath}`;
    res.redirect(`/api/v1/download?path=${encodeURIComponent(targetPath)}`);
};
app.use('/uploads', uploadsFallbackHandler);
app.use('/backend/uploads', uploadsFallbackHandler);
const tenantResolver_1 = __importDefault(require("./middlewares/tenantResolver"));
// Mount Dynamic Tenant Resolver Middleware
app.use(tenantResolver_1.default);
// Routes mapping
app.use('/api/v1', api_1.default);
app.use('/third-party-api', third_party_api_1.thirdPartyRoutes);
// Health check endpoint180839
app.get('/health', async (req, res) => {
    try {
        if (db_1.centralConnection.readyState !== 1) {
            return res.status(503).json({ success: false, message: 'Database connecting or disconnected', readyState: db_1.centralConnection.readyState });
        }
        if (db_1.centralConnection.db) {
            await db_1.centralConnection.db.admin().ping();
        }
        res.status(200).json({ success: true, message: 'Server is healthy and connected to MongoDB.' });
    }
    catch (error) {
        res.status(500).json({ success: false, message: 'Database connection failed', errors: [error.message] });
    }
});
// Root route
app.get('/', (req, res) => {
    res.send('Research Analyst Governance & Compliance Platform (RAGCP) API Server');
});
// Standard Error Handler
app.use((err, req, res, next) => {
    console.error(err.stack);
    res.status(err.status || 500).json({
        success: false,
        message: err.message || 'Internal Server Error',
        errors: [err.message]
    });
});
// Background Cron Jobs
// Reusable Automated Compliance Sweep Engine
const runAutomatedComplianceSweep = async () => {
    const timestamp = new Date().toLocaleTimeString();
    console.log(`\n⏳ [COMPLIANCE CRON - ${timestamp}] Running daily automated compliance sweep...`);
    try {
        const tenants = await db_1.Tenant.find({ status: 'ACTIVE', deletedAt: null }).lean();
        console.log(`🔍 [COMPLIANCE CRON] Active Tenants to verify: ${tenants.length}`);
        for (const tenant of tenants) {
            const tenantIdStr = tenant._id?.toString() || tenant.id;
            // Calculate Active Clients Count
            const activeClientsCount = await db_1.Client.countDocuments({
                tenantId: tenant._id || tenant.id,
                status: 'ACTIVE'
            });
            console.log(`🏢 [COMPLIANCE CRON] Checking Tenant "${tenant.name || tenantIdStr}" — Active Clients: ${activeClientsCount}, Current Deposit: Rs. ${tenant.depositAmount || 0}`);
            // 1. DEPOSIT Sweep
            const requiredDeposit = activeClientsCount * 1000;
            if (tenant.depositAmount < requiredDeposit) {
                const description = `Daily automated swept compliance alert: Deposit threshold low. Required deposit is Rs. ${requiredDeposit} for ${activeClientsCount} active clients. Current deposit: Rs. ${tenant.depositAmount}.`;
                const exists = await db_1.ComplianceAlert.findOne({
                    tenantId: tenant._id || tenant.id,
                    alertType: 'DEPOSIT_LOW',
                    status: 'OPEN'
                }).lean();
                if (!exists) {
                    await db_1.ComplianceAlert.create({
                        tenantId: tenant._id || tenant.id,
                        alertType: 'DEPOSIT_LOW',
                        severity: 'HIGH',
                        description
                    });
                    console.log(`⚠️ [COMPLIANCE CRON] Alert Created: DEPOSIT_LOW for "${tenant.name || tenantIdStr}"`);
                }
            }
            // 2. CERTIFICATE EXPIRES Sweep (SEBI)
            if (tenant.certificateValidity) {
                const certDate = new Date(tenant.certificateValidity);
                const daysLeft = Math.ceil((certDate.getTime() - Date.now()) / (1000 * 3600 * 24));
                if (daysLeft <= 90) {
                    const description = `Daily swept alert: SEBI Certificate validity expires in ${daysLeft} days.`;
                    const exists = await db_1.ComplianceAlert.findOne({
                        tenantId: tenant._id || tenant.id,
                        alertType: 'CERTIFICATE_EXPIRY',
                        status: 'OPEN'
                    }).lean();
                    if (!exists) {
                        await db_1.ComplianceAlert.create({
                            tenantId: tenant._id || tenant.id,
                            alertType: 'CERTIFICATE_EXPIRY',
                            severity: daysLeft <= 15 ? 'HIGH' : 'MEDIUM',
                            description
                        });
                        console.log(`⚠️ [COMPLIANCE CRON] Alert Created: CERTIFICATE_EXPIRY for "${tenant.name || tenantIdStr}"`);
                    }
                    else {
                        await db_1.ComplianceAlert.findByIdAndUpdate(exists._id, {
                            severity: daysLeft <= 15 ? 'HIGH' : 'MEDIUM',
                            description
                        });
                    }
                }
            }
            // Run full compliance engine checks (KYC, Agreement, NISM, Policies, SEBI Fee Cap, etc.)
            const autoAlerts = await (0, complianceController_1.checkComplianceForTenant)(tenantIdStr).catch((e) => {
                console.error(`❌ [COMPLIANCE CRON] Error running checkComplianceForTenant for ${tenant.name || tenantIdStr}:`, e?.message);
                return [];
            });
            if (autoAlerts && autoAlerts.length > 0) {
                console.log(`🚨 [COMPLIANCE CRON] Generated ${autoAlerts.length} new compliance alert(s) for "${tenant.name || tenantIdStr}"`);
            }
        }
        console.log(`✅ [COMPLIANCE CRON - ${timestamp}] Compliance sweep finished successfully.\n`);
    }
    catch (error) {
        console.error('❌ [COMPLIANCE CRON] Error running automated compliance cron:', error?.message);
    }
};
exports.runAutomatedComplianceSweep = runAutomatedComplianceSweep;
// Schedule automated compliance checks:
// 1. Midnight (12:00 AM)
node_cron_1.default.schedule('0 0 * * *', exports.runAutomatedComplianceSweep);
// 2. Every 30 minutes during daytime operations
node_cron_1.default.schedule('*/30 * * * *', exports.runAutomatedComplianceSweep);
// Initialize Video KYC WebSocket Signaling
(0, videoKycSocket_1.initVideoKycSocket)(httpServer);
// Start Server
httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`RAGCP Express Server (with Video KYC WebSockets) is running on http://0.0.0.0:${PORT}`);
    (0, complianceController_1.purgePreOperationalComplianceNoise)().catch((err) => console.error('Error during initial pre-operational compliance purge:', err?.message));
    (0, cronService_1.initCronJobs)(); // Initialize penalty engine
    (0, telegramPoller_1.initTelegramPoller)(); // Initialize Telegram auto-poller for 1-click client connects
    (0, dscBridgeService_1.initDscBridgeServer)(); // Automatically start Hardware DSC Bridge service on port 1620
    // Auto-run compliance verification sweep on startup after initial boot (4s delay)
    setTimeout(() => {
        console.log('🚀 [STARTUP] Running automatic initial compliance verification sweep...');
        (0, exports.runAutomatedComplianceSweep)().catch((err) => console.error('Startup compliance sweep error:', err?.message));
    }, 4000);
});
