import { getClientFyFeeSummary } from '../utils/feeCapHelper';
import { checkPartTimeClientLimit } from '../utils/partTimeLimitHelper';
import { Request, Response } from 'express';
import mongoose from 'mongoose';
import path from 'path';
import fs from 'fs';
import dynamicDb, { centralModels, EmailVerification } from '../config/db';
import * as bcrypt from 'bcryptjs';
import * as jwt from 'jsonwebtoken';
import { AuthenticatedRequest } from '../middlewares/auth';
import { logAudit } from '../services/auditService';
import { logActivity } from '../services/activityService';
import { sendWelcomeEmail, sendSignedAgreementEmail, sendTaxInvoiceEmail } from '../services/emailService';
import { generateAgreementPdf, getTenantComplianceAttachments } from '../services/pdfService';
import { createKycRequest, getKycStatus, getDocumentStatus, downloadDocument, extractAadhaarDetailsFromDigio } from '../services/digioService';
import { getCamsCredentials, getPanDownload, extractCamsPanDetails } from '../services/camsKraService';
import { generateAndSaveCamsKraPdf } from '../services/camsKraPdfService';
import { generateInvoicePdf } from '../services/invoiceGenerator';
import { encryptCCAvenue, decryptCCAvenue } from '../utils/ccavenue';
import querystring from 'querystring';
import Razorpay from 'razorpay';
import crypto from 'crypto';
import axios from 'axios';
import { sendTelegramMessage } from '../services/telegramService';

export const registerClient = async (req: Request, res: Response) => {
  const {
    tenantId: passedTenantId,
    name,
    email,
    mobile,
    password,
    pan,
    aadhaar,
    category,
    occupation,
    addressLine1,
    city,
    state,
    zipCode,
    createdById
  } = req.body;

  const authHeader = req.headers.authorization;
  let decodedUser: any = (req as any).user;
  if (!decodedUser && authHeader && authHeader.startsWith('Bearer ')) {
    try {
      const token = authHeader.split(' ')[1];
      decodedUser = jwt.verify(token, process.env.JWT_SECRET || 'secret');
    } catch { }
  }
  const isAdminAdd = Boolean(
    createdById ||
    (decodedUser && ['ADMIN', 'SUPER_ADMIN', 'STAFF', 'PRINCIPAL_OFFICER', 'COMPLIANCE_OFFICER', 'RESEARCH_ANALYST', 'RESEARCHER'].includes(decodedUser.role))
  );

  if (!email || !mobile || !password) {
    return res.status(400).json({
      success: false,
      message: 'Email, mobile number, and password are required.'
    });
  }

  let createdUser: any = null;
  try {
    let tenantId = passedTenantId;
    let tenant: any = null;

    if (tenantId) {
      tenant = await dynamicDb.Tenant.findById(tenantId).lean();
    }
    if (!tenant) {
      tenant = await dynamicDb.Tenant.findOne({ status: { $ne: 'DELETED' } }).lean() || await dynamicDb.Tenant.findOne().lean();
      if (tenant) {
        tenantId = (tenant._id || tenant.id).toString();
      }
    }

    if (!tenant) {
      return res.status(404).json({ success: false, message: 'Company setup pending. Please contact admin.' });
    }

    // --- ENFORCE PLATFORM SAAS ACTIVE CLIENT CAPACITY LIMIT ---
    try {
      const candidateTenantIds: any[] = [tenantId, tenant._id || tenant.id].filter(Boolean);
      const allCompOr: any[] = candidateTenantIds.flatMap((id) => [
        { _id: id },
        { tenantId: String(id) }
      ]);
      if (tenant.domainUrl) allCompOr.push({ domainUrl: tenant.domainUrl });
      if (tenant.companyName) allCompOr.push({ companyName: tenant.companyName });
      const matchedComp: any = await centralModels.AllCompany.findOne({ $or: allCompOr }).select('_id tenantId').lean();
      if (matchedComp?._id) candidateTenantIds.push(matchedComp._id);
      if (matchedComp?.tenantId) candidateTenantIds.push(matchedComp.tenantId);

      const activeTenantSub: any = await centralModels.TenantSubscription.findOne({
        tenantId: { $in: candidateTenantIds },
        status: 'ACTIVE'
      }).sort({ createdAt: -1 }).lean();

      if (activeTenantSub && activeTenantSub.maxActiveClients > 0) {
        const currentActiveClients = await dynamicDb.Client.countDocuments({
          tenantId: tenant._id || tenant.id,
          status: 'ACTIVE'
        });

        if (currentActiveClients >= activeTenantSub.maxActiveClients) {
          return res.status(403).json({
            success: false,
            message: `Active client capacity limit reached! Your SaaS plan allows up to ${activeTenantSub.maxActiveClients} active clients (${currentActiveClients} currently registered and active). Please upgrade your platform subscription to onboard new clients.`,
            limitReached: true,
            maxActiveClients: activeTenantSub.maxActiveClients,
            currentActiveClients
          });
        }
      }
    } catch (quotaCheckErr) {
      console.error('Active client quota check error:', quotaCheckErr);
    }

    // Dynamic Password Policy Enforcement
    if (!password || password.length < 8 || password.length > 15) {
      return res.status(400).json({
        success: false,
        message: 'Password must be between 8 and 15 characters long.',
        errors: ['Password length must be between 8 and 15 characters']
      });
    }

    const policy = tenant?.passwordPolicy || 'NORMAL';
    if (policy === 'STRONG') {
      const strongRegex = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[@$!%*?&#^~_\-\(\).,?:{}|<>])[A-Za-z\d@$!%*?&#^~_\-\(\).,?:{}|<>]{8,15}$/;
      if (!strongRegex.test(password)) {
        return res.status(400).json({
          success: false,
          message: 'Password must be between 8 and 15 characters long and contain at least one uppercase letter, one lowercase letter, one number, and one special character.',
          errors: ['Password does not meet strong policy requirements']
        });
      }
    }

    // Check OTP verification for self-signup based on tenant.signupVerificationMode (Bypassed for Admin manual add)
    if (!isAdminAdd) {
      const mode = tenant?.signupVerificationMode || 'EMAIL_ONLY';
      const cleanEmail = email.toLowerCase().trim();
      const cleanMobile = mobile.trim();

      const verRecord: any = await EmailVerification.findOne({
        $or: [{ email: cleanEmail }, ...(cleanMobile ? [{ mobile: cleanMobile }] : [])]
      }).lean();

      if (mode === 'EMAIL_ONLY') {
        if (!verRecord?.emailVerified) {
          return res.status(400).json({
            success: false,
            message: 'Please verify your Email OTP before completing registration.'
          });
        }
      } else if (mode === 'MOBILE_ONLY') {
        if (!verRecord?.smsVerified) {
          return res.status(400).json({
            success: false,
            message: 'Please verify your Mobile OTP before completing registration.'
          });
        }
      } else if (mode === 'BOTH') {
        if (!verRecord?.emailVerified || !verRecord?.smsVerified) {
          return res.status(400).json({
            success: false,
            message: 'Both Email and Mobile OTPs must be verified before completing registration.'
          });
        }
      }
    }

    const duplicateEmail = await dynamicDb.User.findOne({ email }).lean();
    if (duplicateEmail) {
      return res.status(400).json({
        success: false,
        message: 'Duplicate Account Detected',
        duplicateField: 'email',
        errors: ['An account with this Email already exists.']
      });
    }

    const duplicateMobile = await dynamicDb.User.findOne({ mobile }).lean();
    if (duplicateMobile) {
      return res.status(400).json({
        success: false,
        message: 'Duplicate Account Detected',
        duplicateField: 'mobile',
        errors: ['An account with this Mobile number already exists.']
      });
    }

    if (pan && pan.trim()) {
      const duplicatePan = await dynamicDb.Client.findOne({ pan: pan.trim() }).lean();
      if (duplicatePan) {
        return res.status(400).json({
          success: false,
          message: 'Duplicate Account Detected',
          duplicateField: 'pan',
          errors: ['An account with this PAN already exists.']
        });
      }
    }

    if (aadhaar && aadhaar.trim()) {
      const duplicateAadhaar = await dynamicDb.Client.findOne({ aadhaar: aadhaar.trim() }).lean();
      if (duplicateAadhaar) {
        return res.status(400).json({
          success: false,
          message: 'Duplicate Account Detected',
          duplicateField: 'aadhaar',
          errors: ['An account with this Aadhaar already exists.']
        });
      }
    }

    const salt = await bcrypt.genSalt(10);
    const passwordHash = await bcrypt.hash(password, salt);

    const clientRole = await dynamicDb.Role.findOne({ name: 'CLIENT' }).lean();
    if (!clientRole) {
      return res.status(500).json({ success: false, message: 'Client role not seeded.' });
    }

    const creatorId = req.body.createdById || ((req as any).user ? (req as any).user.id : null);

    const effectiveName = (name && name.trim()) || email.split('@')[0] || 'Client';
    const nameParts = effectiveName.split(' ');
    const firstName = nameParts[0] || 'Client';
    const lastName = nameParts.slice(1).join(' ') || 'User';

    const user: any = await dynamicDb.User.create({
      tenantId,
      roleId: clientRole._id || clientRole.id,
      firstName,
      lastName,
      email: email.toLowerCase().trim(),
      mobile: mobile.trim(),
      passwordHash,
      status: 'ACTIVE',
      tempPassword: null
    });
    createdUser = user;

    const clientPayload: any = {
      tenantId,
      userId: user._id || user.id,
      name: effectiveName,
      email: email.toLowerCase().trim(),
      mobile: mobile.trim(),
      category: category || 'INDIVIDUAL',
      occupation: occupation || null,
      status: 'ACTIVE',
      createdById: creatorId
    };
    if (pan && String(pan).trim()) clientPayload.pan = String(pan).trim().toUpperCase();
    if (aadhaar && String(aadhaar).trim()) clientPayload.aadhaar = String(aadhaar).trim();

    const client: any = await dynamicDb.Client.create(clientPayload);

    await dynamicDb.ClientProfile.create({
      clientId: client._id || client.id,
      addressLine1: addressLine1 || null,
      city: city || null,
      state: state || null,
      country: 'India',
      zipCode: zipCode || null
    });

    // Cleanup used verification records on self-registration
    if (!isAdminAdd) {
      const cleanEmail = email.toLowerCase().trim();
      const cleanMobile = mobile.trim();
      await EmailVerification.deleteMany({
        $or: [{ email: cleanEmail }, ...(cleanMobile ? [{ mobile: cleanMobile }] : [])]
      }).catch(() => { });
    }

    await logAudit({
      tenantId,
      userId: user._id || user.id,
      action: 'CREATE',
      module: 'CLIENTS',
      newValue: client,
      ipAddress: req.ip
    });

    logActivity({
      tenantId,
      actorType: 'CLIENT',
      actorId: user._id || user.id,
      actorName: name,
      actorEmail: email,
      targetClientId: client._id || client.id,
      category: 'AUTH',
      action: 'CLIENT_SIGNUP',
      title: 'New Client Registered',
      description: `Registered as ${category || 'INDIVIDUAL'} investor`,
      status: 'SUCCESS',
      metadata: { pan, aadhaar, mobile },
      req
    });

    const loginUrl = req.headers.origin || `${req.protocol}://${req.headers.host}`;

    try {
      const attachments = await getTenantComplianceAttachments(tenant);

      await sendWelcomeEmail({
        tenantId,
        toEmail: email,
        name,
        password: password,
        role: 'CLIENT',
        loginUrl,
        companyName: tenant?.companyName || 'RAGCP Platform',
        customText: tenant?.welcomeEmailText,
        attachments
      });
    } catch (emailErr) {
      console.error('[EMAIL] Failed to send welcome email:', emailErr);
    }

    return res.status(201).json({
      success: true,
      message: 'Client registered and activated successfully.',
      data: client
    });
  } 
  catch (error: any) {
    if (createdUser && createdUser._id) {
      await dynamicDb.User.findByIdAndDelete(createdUser._id).catch(() => { });
    }

    let friendlyMessage = 'Registration failed. Please check your information and try again.';
    let duplicateField: string | null = null;

    if (error.code === 11000 || error.name === 'MongoServerError' || String(error.message).includes('E11000')) {
      const rawMsg = String(error.message || '');
      if (error.keyPattern?.email || /\bemail\b/i.test(rawMsg)) {
        duplicateField = 'email';
        friendlyMessage = 'This email address is already registered. Please login or use a different email.';
      } else if (error.keyPattern?.mobile || /\b(mobile|phone)\b/i.test(rawMsg)) {
        duplicateField = 'mobile';
        friendlyMessage = 'This mobile number is already registered. Please login or use a different number.';
      } else if (error.keyPattern?.pan || /\bpan_unique_partial\b/i.test(rawMsg) || /index:\s*pan/i.test(rawMsg) || /dup key:\s*\{\s*pan:/i.test(rawMsg) || /\bpan\b/i.test(rawMsg)) {
        duplicateField = 'pan';
        friendlyMessage = 'This PAN card number is already registered with another account.';
      } else if (error.keyPattern?.aadhaar || /\baadhaar\b/i.test(rawMsg)) {
        duplicateField = 'aadhaar';
        friendlyMessage = 'This Aadhaar number is already registered with another account.';
      } else {
        friendlyMessage = 'An account with these credentials already exists. Please verify your details or login.';
      }
      return res.status(400).json({
        success: false,
        message: friendlyMessage,
        errors: [friendlyMessage],
        duplicateField
      });
    }

    if (error.name === 'ValidationError') {
      friendlyMessage = Object.values(error.errors || {}).map((e: any) => e.message).join('. ') || 'Invalid details provided.';
      return res.status(400).json({
        success: false,
        message: friendlyMessage,
        errors: [friendlyMessage]
      });
    }

    return res.status(500).json({
      success: false,
      message: friendlyMessage,
      errors: [friendlyMessage]
    });
  }
};

export const initiateDigioKyc = async (req: AuthenticatedRequest, res: Response) => {
  try {
    const tenantId = req.user!.tenantId;
    const client: any = await dynamicDb.Client.findOne({ userId: req.user!.id }).populate('userId').lean();

    if (!client) {
      return res.status(404).json({ success: false, message: 'Client not found.' });
    }

    const tenant: any = await dynamicDb.Tenant.findById(tenantId).lean();
    if (!tenant?.digioClientId || !tenant?.digioClientSecret) {
      return res.status(400).json({ success: false, message: 'Digio KYC is not configured for this tenant.' });
    }
    console.log("tenant", tenant);

    const userObj = (client.userId && typeof client.userId === 'object') ? client.userId : {};
    const reqUserAny = (req.user as any) || {};
    const customerIdentifier = client.email || userObj.email || reqUserAny.email || client.mobile || userObj.mobile || reqUserAny.mobile;
    const customerName = client.name || `${userObj.firstName || ''} ${userObj.lastName || ''}`.trim() || userObj.name || reqUserAny.name || 'Client';

    if (!customerIdentifier) {
      return res.status(400).json({ success: false, message: 'Client email or mobile is required to initiate Digio KYC.' });
    }

    const templateName = tenant.digioKycTemplateName || 'KYC_AGREEMENT';
    const isSandbox = (tenant.digioEnvironment || '').toUpperCase() === 'SANDBOX' || (tenant.digioEnvironment || '').toUpperCase() === 'UAT';
    const digioResponse = await createKycRequest(
      tenant.digioClientId,
      tenant.digioClientSecret,
      templateName,
      customerIdentifier,
      customerName,
      tenant.digioEnvironment
    );

    console.log("digioResponse", digioResponse);
    const tokenId = digioResponse?.tokenId || digioResponse?.access_token?.id || digioResponse?.token_id || null;
    return res.status(200).json({
      success: true,
      message: 'Digio KYC request initiated',
      data: digioResponse,
      tokenId: tokenId,
      environment: isSandbox ? 'sandbox' : 'production'
    });
  } catch (error: any) {
    console.error('[Digio KYC] Error initiating KYC:', error);
    return res.status(500).json({ success: false, message: error.message || 'Failed to initiate Digio KYC', errors: [error.message] });
  }
};

export const verifyKRA = async (req: AuthenticatedRequest, res: Response) => {
  const { pan, aadhaar, statusInput } = req.body;
  const tenantId = req.user!.tenantId;

  if (!pan) {
    return res.status(400).json({ success: false, message: 'PAN is required.' });
  }

  try {
    const client: any = await dynamicDb.Client.findOne({
      userId: req.user!.id
    }).lean();

    if (!client) {
      return res.status(404).json({ success: false, message: 'Client profile not found.' });
    }

    if (pan !== client.pan) {
      const duplicatePan = await dynamicDb.Client.findOne({
        pan,
        _id: { $ne: client._id || client.id }
      }).lean();
      if (duplicatePan) {
        return res.status(400).json({ success: false, message: 'Verified PAN is already in use by another client.' });
      }
    }

    if (aadhaar && aadhaar !== client.aadhaar) {
      const duplicateAadhaar = await dynamicDb.Client.findOne({
        aadhaar,
        _id: { $ne: client._id || client.id }
      }).lean();
      if (duplicateAadhaar) {
        return res.status(400).json({ success: false, message: 'Verified Aadhaar number is already in use by another client.' });
      }
    }

    if (pan && pan !== client.pan) {
      await dynamicDb.ClientIdentityHistory.create({
        clientId: client._id || client.id,
        fieldName: 'PAN',
        oldValue: client.pan || 'N/A',
        newValue: pan || 'N/A',
        changedBy: 'CLIENT',
        remarks: 'Updated during DigiLocker eKYC verification'
      });
    }

    if (aadhaar && aadhaar !== client.aadhaar) {
      await dynamicDb.ClientIdentityHistory.create({
        clientId: client._id || client.id,
        fieldName: 'AADHAAR',
        oldValue: client.aadhaar || 'N/A',
        newValue: aadhaar || 'N/A',
        changedBy: 'CLIENT',
        remarks: 'Updated during DigiLocker eKYC verification'
      });
    }

    let verifiedAadhaarName = '';
    let verifiedPanName = '';
    let verifiedMaskedAadhaar = '';
    let extractedDob: string | null = null;
    let extractedPan: string | null = null;
    let extractedGender: string | null = null;
    let extractedFatherName: string | null = null;
    let extractedAddress: string | null = null;
    let extractedCity: string | null = null;
    let extractedState: string | null = null;
    let extractedZipCode: string | null = null;

    let camsKraResponseData: any = null;
    let extractedCams: any = null;
    if (pan) {
      try {
        const camsCreds = await getCamsCredentials(tenantId);
        if (camsCreds.camsClientCode && camsCreds.camsClientId && camsCreds.camsClientSecret) {
          const camsPanRes = await getPanDownload(pan, extractedDob || client.dob || req.body.dob, camsCreds);
          if (camsPanRes.success && camsPanRes.data) {
            camsKraResponseData = camsPanRes.data;
            extractedCams = extractCamsPanDetails(camsPanRes.data);
            if (extractedCams.name && !verifiedPanName) verifiedPanName = extractedCams.name;
            if (extractedCams.dob && !extractedDob) extractedDob = extractedCams.dob;
            if (extractedCams.gender && !extractedGender) extractedGender = extractedCams.gender;
            if (extractedCams.fatherName && !extractedFatherName) extractedFatherName = extractedCams.fatherName;
            if (extractedCams.address && !extractedAddress) extractedAddress = extractedCams.address;
            if (extractedCams.city && !extractedCity) extractedCity = extractedCams.city;
            if (extractedCams.state && !extractedState) extractedState = extractedCams.state;
            if (extractedCams.zipCode && !extractedZipCode) extractedZipCode = extractedCams.zipCode;
            console.log('[CAMS KRA] Auto-verified data for PAN:', pan, 'Name:', extractedCams.name);
          }
        }
      } catch (camsErr: any) {
        console.warn('[CAMS KRA] Auto-fetch error during verifyKRA:', camsErr.message);
      }
    }

    if (req.body.digioResponse || camsKraResponseData) {
      const extracted: any = req.body.digioResponse ? (extractAadhaarDetailsFromDigio(req.body.digioResponse) || {}) : {};
      if (extracted?.aadhaarName) verifiedAadhaarName = extracted.aadhaarName;
      if (extracted?.panName) verifiedPanName = extracted.panName;
      if (extracted?.maskedAadhaar) verifiedMaskedAadhaar = extracted.maskedAadhaar;
      if (extracted?.dob) extractedDob = extracted.dob;
      if (extracted?.panNumber) extractedPan = extracted.panNumber;
      if (extracted?.gender) extractedGender = extracted.gender;
      if (extracted?.fatherName) extractedFatherName = extracted.fatherName;
      if (extracted?.address) extractedAddress = extracted.address;
      if (extracted?.city) extractedCity = extracted.city;
      if (extracted?.state) extractedState = extracted.state;
      if (extracted?.zipCode) extractedZipCode = extracted.zipCode;

      const profileUpdates: any = { isDigiLockerLocked: true, country: 'India' };
      if (extractedAddress) profileUpdates.addressLine1 = extractedAddress;
      if (extractedCity) profileUpdates.city = extractedCity;
      if (extractedState) profileUpdates.state = extractedState;
      if (extractedZipCode) profileUpdates.zipCode = extractedZipCode;
      if (extractedDob) profileUpdates.dob = extractedDob;
      if (extractedGender) profileUpdates.gender = extractedGender;
      if (extractedFatherName) profileUpdates.fatherName = extractedFatherName;
      if (verifiedPanName) profileUpdates.panName = verifiedPanName;
      else if (verifiedAadhaarName) profileUpdates.panName = verifiedAadhaarName;
      if (verifiedAadhaarName) profileUpdates.aadhaarName = verifiedAadhaarName;
      if (req.body.digioResponse) profileUpdates.digilockerData = req.body.digioResponse;
      if (camsKraResponseData) {
        profileUpdates.camsKraData = camsKraResponseData;
        profileUpdates.kraStatus = extractedCams?.kraStatus || 'VERIFIED';
        profileUpdates.kraVerified = true;
      }

      await dynamicDb.ClientProfile.findOneAndUpdate(
        { clientId: client._id || client.id },
        { $set: profileUpdates },
        { upsert: true }
      );
    }

    const primaryName = verifiedPanName || verifiedAadhaarName || '';

    console.log('\n╔══════════════════════════════════════════════════════════════════╗');
    console.log('║               🟢 [KRA / DIGIO KYC VERIFIED DATA]                 ║');
    console.log('╠══════════════════════════════════════════════════════════════════╣');
    console.log('║ Primary Verified Name  :', primaryName || '—');
    console.log('║ Aadhaar Name           :', verifiedAadhaarName || '—');
    console.log('║ PAN Name               :', verifiedPanName || '—');
    console.log('║ PAN Number             :', pan || extractedPan || '—');
    console.log('║ Masked Aadhaar         :', verifiedMaskedAadhaar || aadhaar || '—');
    console.log('║ Date of Birth (DOB)    :', extractedDob || '—');
    console.log('║ Gender                 :', extractedGender || '—');
    console.log('║ Father / Guardian Name :', extractedFatherName || '—');
    console.log('║ Full Address           :', extractedAddress || '—');
    console.log('║ City / District        :', extractedCity || '—');
    console.log('║ State                  :', extractedState || '—');
    console.log('║ Pincode                :', extractedZipCode || '—');
    console.log('╚══════════════════════════════════════════════════════════════════╝\n');

    const nextStatus = statusInput === 'FAIL' ? 'KYC_FAILED' : 'AGREEMENT_PENDING';
    const updateSet: Record<string, any> = {
      pan: pan || extractedPan,
      ...(aadhaar ? { aadhaar } : {}),
      ...(verifiedMaskedAadhaar ? { aadhaar: verifiedMaskedAadhaar } : {}),
      ...(extractedDob ? { dob: extractedDob } : {}),
      ...(extractedGender ? { gender: extractedGender } : {}),
      ...(extractedFatherName ? { fatherName: extractedFatherName } : {}),
      ...(extractedAddress ? { address: extractedAddress } : {}),
      ...(extractedCity ? { city: extractedCity } : {}),
      ...(extractedState ? { state: extractedState } : {}),
      ...(extractedZipCode ? { zipCode: extractedZipCode } : {}),
      ...(req.body.digioResponse ? { digilockerData: req.body.digioResponse } : {}),
      ...(camsKraResponseData ? { camsKraData: camsKraResponseData, kraStatus: extractedCams?.kraStatus || 'KYC REGISTERED' } : {}),
      status: nextStatus,
      kraVerified: Boolean(camsKraResponseData && (camsKraResponseData.kycData || camsKraResponseData.PAN) && statusInput !== 'FAIL')
    };

    if (primaryName) {
      updateSet.name = primaryName;
      updateSet.panName = verifiedPanName || primaryName;
      if (verifiedAadhaarName) updateSet.aadhaarName = verifiedAadhaarName;
    }

    const updatedClient = await dynamicDb.Client.findByIdAndUpdate(
      client._id || client.id,
      { $set: updateSet },
      { returnDocument: 'after', lean: true }
    );

    if (camsKraResponseData) {
      try {
        const tenant = await dynamicDb.Tenant.findById(tenantId).lean();
        const pdfRes = await generateAndSaveCamsKraPdf(updatedClient, camsKraResponseData, tenant);
        if (pdfRes?.fileUrl) {
          await dynamicDb.Client.findByIdAndUpdate(client._id || client.id, { $set: { camsKraPdfUrl: pdfRes.fileUrl } });
          await dynamicDb.ClientProfile.findOneAndUpdate({ clientId: client._id || client.id }, { $set: { camsKraPdfUrl: pdfRes.fileUrl } });
        }
      } catch (pdfErr: any) {
        console.warn('[CAMS KRA Auto-PDF Error]:', pdfErr.message);
      }
    }

    if (primaryName) {
      const nameParts = primaryName.split(' ');
      const firstName = nameParts[0] || '';
      const lastName = nameParts.slice(1).join(' ') || '';
      await dynamicDb.User.findByIdAndUpdate(req.user!.id, { $set: { firstName, lastName } });
      await dynamicDb.ClientProfile.findOneAndUpdate(
        { clientId: client._id || client.id },
        { $set: { panName: verifiedPanName || primaryName, aadhaarName: verifiedAadhaarName || primaryName } },
        { upsert: true }
      );
    }

    if (statusInput === 'FAIL') {
      await dynamicDb.ComplianceAlert.create({
        tenantId: tenantId!,
        alertType: 'KYC_FAILED',
        severity: 'HIGH',
        description: `KRA automated KYC failed for Client PAN ${pan} (${client.name}). Manual verification required.`,
        clientId: client._id || client.id
      });

      return res.status(200).json({
        success: true,
        message: 'KRA lookup failed. System generated an alert for manual verification but onboarding remains unblocked.',
        data: { kycStatus: 'MANUAL_REVIEW_REQUIRED' }
      });
    }

    logActivity({
      tenantId: tenantId!,
      actorType: 'CLIENT',
      actorId: req.user!.id,
      actorName: verifiedAadhaarName || client.name,
      actorEmail: client.email,
      targetClientId: client._id || client.id,
      category: 'KYC_COMPLIANCE',
      action: 'KYC_VERIFIED',
      title: 'DigiLocker KYC Verified',
      description: `PAN (${pan}) & Aadhaar successfully authenticated via DigiLocker UIDAI`,
      status: 'SUCCESS',
      metadata: {
        pan,
        aadhaar: verifiedMaskedAadhaar || aadhaar,
        name: verifiedAadhaarName || client.name
      },
      req
    });

    return res.status(200).json({
      success: true,
      message: 'KRA KYC verification successful.',
      data: { kycStatus: 'COMPLETED' }
    });
  } catch (error: any) {
    return res.status(500).json({ success: false, errors: [error.message] });
  }
};

export const acceptConsent = async (req: AuthenticatedRequest, res: Response) => {
  const { tncAccept, policyAccept, researchAccept } = req.body;

  try {
    const client: any = await dynamicDb.Client.findOne({ userId: req.user!.id }).lean();
    if (!client) return res.status(404).json({ success: false, message: 'Client not found' });

    const consent: any = await dynamicDb.Consent.create({
      clientId: client._id || client.id,
      tncAccept: !!tncAccept,
      policyAccept: !!policyAccept,
      researchAccept: !!researchAccept,
      ipAddress: req.ip
    });

    await dynamicDb.ConsentHistory.create({
      consentId: consent._id || consent.id,
      action: 'ACCEPTED'
    });

    return res.status(200).json({
      success: true,
      message: 'Consents captured successfully.',
      data: consent
    });
  } catch (error: any) {
    return res.status(500).json({ success: false, errors: [error.message] });
  }
};

export const signAgreement = async (req: AuthenticatedRequest, res: Response) => {
  try {
    const client: any = await dynamicDb.Client.findOne({ userId: req.user!.id }).lean();
    if (!client) return res.status(404).json({ success: false, message: 'Client not found' });

    const clientIdStr = String(client._id || client.id);
    const fileName = `${clientIdStr}_signed_agreement.pdf`;
    const agreementUrl = `/uploads/agreements/${fileName}`;

    const tenantId = req.user!.tenantId || client.tenantId;
    const tenant: any = tenantId ? await dynamicDb.Tenant.findById(tenantId).lean() : null;

    let verifiedDigioName = '';
    let verifiedMaskedAadhaar = '';

    const isGeneric = (n?: string | null) => {
      if (!n || typeof n !== 'string') return true;
      const l = n.toLowerCase().trim();
      return (
        l === '' ||
        l === 'digo' ||
        l === 'digio' ||
        l === 'digo client' ||
        l === 'digio client' ||
        l === 'digio esign' ||
        l === 'aadhaar esign' ||
        l === 'client' ||
        l === 'test' ||
        l === 'test user' ||
        l === 'user' ||
        l.includes('@')
      );
    };

    console.log('[Digio eSign] Callback received. req.body.documentId:', req.body.documentId, 'digioResponse:', JSON.stringify(req.body.digioResponse || {}));

    // 1. Extract directly from PKI signature details / Digio response payload
    if (req.body.digioResponse) {
      const extracted = extractAadhaarDetailsFromDigio(req.body.digioResponse);
      if (extracted?.aadhaarName && !isGeneric(extracted.aadhaarName)) {
        verifiedDigioName = extracted.aadhaarName;
      }
      if (extracted?.maskedAadhaar) {
        verifiedMaskedAadhaar = extracted.maskedAadhaar;
      }
    }

    // 2. If not found in response, query Digio Document Status API for PKI signature details
    if (!verifiedDigioName && req.body.documentId && tenant?.digioClientId && tenant?.digioClientSecret) {
      try {
        const docStatus = await getDocumentStatus(tenant.digioClientId, tenant.digioClientSecret, req.body.documentId, tenant.digioEnvironment);
        console.log('[Digio eSign] Fetched docStatus:', JSON.stringify(docStatus || {}));
        if (docStatus) {
          const extracted = extractAadhaarDetailsFromDigio(docStatus);
          if (extracted?.aadhaarName && !isGeneric(extracted.aadhaarName)) {
            verifiedDigioName = extracted.aadhaarName;
          }
          if (extracted?.maskedAadhaar) {
            verifiedMaskedAadhaar = extracted.maskedAadhaar;
          }
        }
      } catch (docErr: any) {
        console.error('[Digio eSign] Error fetching doc status:', docErr.message);
      }
    }

    const passedSig = typeof req.body.signatureText === 'string' ? req.body.signatureText.trim() : '';
    let signerName = '';
    if (verifiedDigioName) {
      signerName = verifiedDigioName;
    } else if (passedSig && !isGeneric(passedSig)) {
      signerName = passedSig;
    } else if (client.panName && !isGeneric(client.panName)) {
      signerName = client.panName.trim();
    } else if (client.name && !isGeneric(client.name)) {
      signerName = client.name.trim();
    }
    if (!signerName || isGeneric(signerName)) {
      signerName = 'Investor / Client';
    }

    // If verified Aadhaar PKI signature name obtained from Digio, sync across DB
    if (verifiedDigioName) {
      try {
        const nameParts = verifiedDigioName.split(' ');
        const firstName = nameParts[0] || '';
        const lastName = nameParts.slice(1).join(' ') || '';

        await dynamicDb.Client.findByIdAndUpdate(client._id || client.id, {
          $set: {
            name: verifiedDigioName,
            panName: verifiedDigioName,
            ...(verifiedMaskedAadhaar ? { aadhaar: verifiedMaskedAadhaar } : {})
          }
        });
        await dynamicDb.User.findByIdAndUpdate(req.user!.id, {
          $set: { firstName, lastName }
        });
        await dynamicDb.ClientProfile.findOneAndUpdate(
          { clientId: client._id || client.id },
          { $set: { panName: verifiedDigioName } },
          { upsert: true }
        );
      } catch (syncErr: any) {
        console.warn('[Digio eSign] Error syncing profile in DB:', syncErr.message);
      }
    }

    // 1. Download signed PDF from Digio or fallback to generating it locally
    let pdfBuffer: Buffer | null = null;
    if (req.body.documentId && tenant?.digioClientId && tenant?.digioClientSecret) {
      pdfBuffer = await downloadDocument(tenant.digioClientId, tenant.digioClientSecret, req.body.documentId, tenant.digioEnvironment);
    }

    if (!pdfBuffer) {
      try {
        pdfBuffer = await generateAgreementPdf(clientIdStr, {
          ipAddress: req.ip,
          signingDate: new Date(),
          signerName: verifiedDigioName || signerName,
          aadhaarSuffix: verifiedMaskedAadhaar || undefined,
          isSigned: true
        });
      } catch (pdfErr: any) {
        console.error('[Agreement] Error generating agreement PDF:', pdfErr.message);
      }
    }

    // 2. Save PDF file to disk for downloads and audit exports
    if (pdfBuffer) {
      const targetDirs = [
        path.resolve(process.cwd(), 'uploads/agreements'),
        path.resolve(__dirname, '../../../uploads/agreements'),
        path.resolve(__dirname, '../../public/uploads/agreements')
      ];

      for (const dir of targetDirs) {
        try {
          if (!fs.existsSync(dir)) {
            fs.mkdirSync(dir, { recursive: true });
          }
          fs.writeFileSync(path.join(dir, fileName), pdfBuffer);
        } catch { }
      }
    }

    // 3. Create Agreement Record
    let agreement: any = null;
    try {
      agreement = await dynamicDb.Agreement.create({
        clientId: client._id || client.id,
        agreementUrl,
        esignMode: 'AADHAAR_ESIGN',
        ipAddress: req.ip,
        status: 'SIGNED',
        signedAt: new Date()
      });
    } catch (agrErr: any) {
      console.warn('[Digio eSign] Error creating agreement document in DB:', agrErr.message);
    }

    if (agreement) {
      try {
        await dynamicDb.AgreementHistory.create({
          agreementId: agreement._id || agreement.id,
          action: 'SIGNED',
          performedBy: signerName,
          ipAddress: req.ip
        });
      } catch (histErr: any) {
        console.warn('[Digio eSign] Error creating agreement history:', histErr.message);
      }
    }

    // Check if client already has an active subscription assigned by admin
    const activeSub = await dynamicDb.Subscription.findOne({
      clientId: client._id || client.id,
      status: 'ACTIVE'
    }).lean();

    const newStatus = (activeSub && client.kraVerified) ? 'ACTIVE' : (activeSub ? 'ACTIVE' : 'PAYMENT_PENDING');

    await dynamicDb.Client.findByIdAndUpdate(client._id || client.id, {
      $set: {
        status: newStatus,
        agreementSigned: true
      }
    });

    // Log Activity for Client Timeline
    logActivity({
      tenantId: client.tenantId || req.user?.tenantId,
      actorType: 'CLIENT',
      actorId: client._id || client.id,
      actorName: signerName || client.name,
      actorEmail: client.email,
      targetClientId: client._id || client.id,
      category: 'KYC_COMPLIANCE',
      action: 'AGREEMENT_SIGNED',
      title: 'Service Agreement Signed',
      description: `Client digitally signed the Service Agreement via Aadhaar eSign`,
      status: 'SUCCESS',
      metadata: {
        agreementId: agreement?._id || agreement?.id,
        signerName,
        maskedAadhaar: verifiedMaskedAadhaar || client.aadhaar,
        esignMode: 'AADHAAR_ESIGN',
        agreementUrl,
        newStatus
      },
      req
    });

    // 4. Send Signed Agreement copy via Email directly to Client with attached PDF
    const toEmail = client.email || req.user?.email;
    if (toEmail) {
      sendSignedAgreementEmail({
        tenantId: client.tenantId || req.user?.tenantId,
        toEmail,
        clientName: signerName || client.name,
        companyName: tenant?.companyName || tenant?.name || 'Research Analyst Services',
        agreementUrl,
        pdfBuffer,
        maskedAadhaar: verifiedMaskedAadhaar || client.aadhaar,
        signedAt: new Date()
      }).then((sent) => {
        if (sent) console.log(`[Agreement Email] 📧 Signed agreement PDF successfully emailed to client: ${toEmail}`);
      }).catch((mailErr) => {
        console.warn('[Agreement Email] Failed to dispatch signed agreement email:', mailErr.message);
      });
    }

    // 5. Batch Release any Pending Invoices for this Client (Deferred Invoicing)
    try {
      const actualClientId = client._id || client.id;
      const pendingPayments = await dynamicDb.Payment.find({
        clientId: actualClientId,
        invoiceStatus: 'PENDING_AGREEMENT'
      }).lean();

      if (pendingPayments && pendingPayments.length > 0) {
        console.log(`[Batch Invoice Release] Found ${pendingPayments.length} pending invoice(s) for client ${actualClientId}`);
        for (const pay of pendingPayments) {
          await dynamicDb.Payment.findByIdAndUpdate(pay._id || pay.id, {
            $set: { invoiceStatus: 'GENERATED' }
          });

          if (toEmail) {
            generateInvoicePdf(String(pay._id || pay.id))
              .then(invBuffer => {
                const invNo = pay.transactionRef
                  ? `INV/${new Date().getFullYear()}/${String(pay.transactionRef).slice(-6).toUpperCase()}`
                  : `INV/${new Date().getFullYear()}/001`;
                return sendTaxInvoiceEmail({
                  tenantId: client.tenantId || req.user?.tenantId,
                  toEmail,
                  clientName: signerName || client.name,
                  companyName: tenant?.companyName,
                  planName: (pay as any).planName || (pay as any).plan?.name || 'Research Service Plan',
                  invoiceNumber: invNo,
                  amount: pay.amount,
                  pdfBuffer: invBuffer
                });
              })
              .then(() => {
                dynamicDb.Payment.findByIdAndUpdate(pay._id || pay.id, {
                  $set: { invoiceSentAt: new Date(), lastEmailedTo: toEmail }
                }).catch(() => {});
              })
              .catch(batchErr => console.warn(`[Batch Invoice Release] Failed for payment ${pay._id}:`, batchErr.message));
          }
        }
      }
    } catch (batchInvErr: any) {
      console.warn('[Batch Invoice Release] Error releasing pending invoices:', batchInvErr.message);
    }

    return res.status(200).json({
      success: true,
      message: 'Agreement signed successfully via Aadhaar eSign.',
      verifiedName: verifiedDigioName || signerName,
      data: agreement
    });
  } catch (error: any) {
    return res.status(500).json({ success: false, errors: [error.message] });
  }
};

export const handleRazorpayWebhook = async (req: Request, res: Response) => {
  const { clientId, planId, amount, paymentMode, transactionRef, statusInput, couponCode } = req.body;

  try {
    const client: any = await dynamicDb.Client.findById(clientId).populate('userId').lean();

    if (!client) return res.status(404).json({ success: false, message: 'Client not found' });
    const tenantId = client.userId?.tenantId;

    if (amount > 151000) {
      await dynamicDb.Client.findByIdAndUpdate(clientId, {
        $set: { category: 'NON_INDIVIDUAL' }
      });
    }

    if (paymentMode !== 'ONLINE_RAZORPAY' && amount >= 50000) {
      await dynamicDb.ComplianceAlert.create({
        tenantId,
        alertType: 'COMPLIANCE_PENDING',
        severity: 'HIGH',
        description: `FIU ALERT: Cash payment of ${amount} received from Client ${client.name} (PAN: ${client.pan}). High risk case logged.`
      });
    }

    const payStatus = statusInput === 'FAILED' ? 'FAILED' : 'SUCCESS';

    let discountAmount = 0;
    let appliedCouponId: any = null;
    if (couponCode) {
      const coupon: any = await dynamicDb.Coupon.findOne({ code: String(couponCode).trim().toUpperCase(), tenantId }).lean();
      const plan: any = await dynamicDb.Plan.findById(planId).lean();
      if (coupon && plan && coupon.status === 'ACTIVE') {
        const rawBase = plan.price || plan.amount || 0;
        if (!coupon.minPurchaseValue || rawBase >= coupon.minPurchaseValue) {
          if (coupon.discountType === 'FLAT' || coupon.discountType === 'FIXED') {
            discountAmount = coupon.discountValue;
          } else if (coupon.discountType === 'PERCENTAGE') {
            discountAmount = (rawBase * coupon.discountValue) / 100;
            if (coupon.percentageType === 'CAPPED' && coupon.maxDiscountValue && discountAmount > coupon.maxDiscountValue) {
              discountAmount = coupon.maxDiscountValue;
            }
          }
          if (discountAmount > rawBase) discountAmount = rawBase;
          appliedCouponId = coupon._id || coupon.id;

          if (statusInput !== 'FAILED') {
            await dynamicDb.Coupon.findByIdAndUpdate(coupon._id || coupon.id, {
              $inc: { usedCount: 1 }
            });
          }
        }
      }
    }

    const tenantObj: any = await dynamicDb.Tenant.findById(tenantId).lean();
    const profile = await dynamicDb.ClientProfile.findOne({ clientId }).lean();

    const payment = await dynamicDb.Payment.create({
      tenantId,
      clientId,
      planId,
      amount: parseFloat(amount) || 0,
      couponId: appliedCouponId,
      couponCode: couponCode ? String(couponCode).trim().toUpperCase() : null,
      discountApplied: discountAmount || 0,
      paymentMode: paymentMode || 'ONLINE_RAZORPAY',
      transactionRef: transactionRef || 'TXN-' + Math.floor(100000 + Math.random() * 900000),
      status: payStatus,
      clientCity: profile?.city || null,
      clientState: profile?.state || null,
      tenantState: tenantObj?.state || null
    });

    if (payStatus === 'SUCCESS') {
      const plan: any = await dynamicDb.Plan.findById(planId).lean();
      if (plan) {
        let matchingPlanIds = [planId];
        if (plan.categoryId) {
          const categoryPlans = await dynamicDb.Plan.find({ categoryId: plan.categoryId }).select('_id').lean();
          if (categoryPlans.length > 0) matchingPlanIds = categoryPlans.map((p: any) => p._id);
        }
        const existingSub: any = await dynamicDb.Subscription.findOne({
          clientId,
          planId: { $in: matchingPlanIds },
          status: 'ACTIVE',
          endDate: { $gt: new Date() }
        }).sort({ endDate: -1 }).lean();

        let startDate = new Date();
        if (existingSub) {
          startDate = new Date(existingSub.endDate);
        }

        const endDate = new Date(startDate.getTime() + plan.durationMonths * 30 * 24 * 60 * 60 * 1000);

        const subscription = await dynamicDb.Subscription.create({
          clientId,
          planId,
          startDate,
          endDate,
          status: 'ACTIVE'
        });

        await dynamicDb.Payment.findByIdAndUpdate(payment._id || payment.id, {
          $set: { subscriptionId: subscription._id }
        });

        await dynamicDb.Client.findByIdAndUpdate(clientId, {
          $set: { status: 'ACTIVE' }
        });
      }
    }

    return res.status(200).json({
      success: true,
      message: payStatus === 'SUCCESS' ? 'Subscription activated.' : 'Payment failed.',
      data: payment
    });
  } catch (error: any) {
    return res.status(500).json({ success: false, errors: [error.message] });
  }
};

export const submitManualPayment = async (req: AuthenticatedRequest, res: Response) => {
  const { planId, amount, paymentMode, transactionRef, remarks, couponCode } = req.body;
  const files = req.files as { [fieldname: string]: Express.Multer.File[] } | undefined;
  let receiptUrl = req.body.receiptUrl || '/uploads/payments/mock_receipt.png';

  if (req.file) {
    receiptUrl = `/uploads/payments/${req.file.filename}`;
  } else if (files?.screenshot && files.screenshot.length > 0) {
    receiptUrl = `/uploads/payments/${files.screenshot[0].filename}`;
  } else if (files?.receipt && files.receipt.length > 0) {
    receiptUrl = `/uploads/payments/${files.receipt[0].filename}`;
  }

  try {
    const client: any = await dynamicDb.Client.findOne({ userId: req.user!.id }).lean();
    if (!client) return res.status(404).json({ success: false, message: 'Client not found' });
    const tenantId = req.user!.tenantId!;
    const tenantObj: any = await dynamicDb.Tenant.findById(tenantId).lean();
    const limitCheck = await checkPartTimeClientLimit(tenantObj, client, dynamicDb);
    if (!limitCheck.allowed) {
      return res.status(400).json({
        success: false,
        code: 'PART_TIME_CLIENT_LIMIT_REACHED',
        message: limitCheck.message
      });
    }
    const profile = await dynamicDb.ClientProfile.findOne({ clientId: client._id || client.id }).lean();

    const kycRequired = tenantObj?.kycFirst !== false;
    const isClientKycDone = Boolean(client.kraVerified === true || client.status === 'VERIFIED' || client.status === 'APPROVED' || client.status === 'PAYMENT_PENDING');
    if (kycRequired && !isClientKycDone) {
      return res.status(403).json({
        success: false,
        requiresKyc: true,
        message: 'KYC Verification is required before purchasing a plan. Please complete your KYC verification first.'
      });
    }

    const agreementDoc = await dynamicDb.Agreement.findOne({
      clientId: client._id || client.id,
      status: { $in: ['SIGNED', 'ACTIVE'] }
    }).lean();
    const isClientAgreementDone = Boolean(client.agreementSigned || agreementDoc);
    if (kycRequired && !isClientAgreementDone) {
      return res.status(403).json({
        success: false,
        requiresAgreement: true,
        message: 'Service Agreement must be signed before purchasing a plan. Please sign your agreement first.'
      });
    }

    let planDoc: any = null;
    if (planId && mongoose.Types.ObjectId.isValid(planId)) {
      planDoc = await dynamicDb.Plan.findById(planId).lean();
    } else if (planId) {
      planDoc = await dynamicDb.Plan.findOne({ id: planId }).lean();
    }

    const parsedAmount = parseFloat(amount) || (planDoc ? planDoc.price : 0);

    let discountApplied = 0;
    let appliedCouponId = null;

    if (couponCode) {
      const coupon: any = await dynamicDb.Coupon.findOne({
        code: String(couponCode).trim().toUpperCase(),
        tenantId,
        status: 'ACTIVE'
      }).lean();

      if (coupon) {
        const basePrice = planDoc ? (planDoc.price || planDoc.amount) : parsedAmount;
        if (coupon.minPurchaseValue && basePrice < coupon.minPurchaseValue) {
          return res.status(400).json({ success: false, message: `Minimum purchase of Rs. ${coupon.minPurchaseValue} required for coupon ${coupon.code}` });
        }
        appliedCouponId = coupon._id || coupon.id;
        if (coupon.discountType === 'FLAT' || coupon.discountType === 'FIXED') {
          discountApplied = coupon.discountValue;
        } else if (coupon.discountType === 'PERCENTAGE') {
          discountApplied = (basePrice * coupon.discountValue) / 100;
          if (coupon.percentageType === 'CAPPED' && coupon.maxDiscountValue && discountApplied > coupon.maxDiscountValue) {
            discountApplied = coupon.maxDiscountValue;
          }
        }
        if (discountApplied > basePrice) discountApplied = basePrice;
      }
    }

    // SEBI Annual Fee Cap Check
    const feeSummary = await getClientFyFeeSummary(client._id || client.id, tenantId, dynamicDb);
    const planBasePrice = planDoc ? Math.max(0, planDoc.price - discountApplied) : parsedAmount;
    if (planBasePrice > 0 && (feeSummary.isQuotaFull || (feeSummary.totalBasePaid + planBasePrice > feeSummary.maxBaseFeeCap))) {
      return res.status(400).json({
        success: false,
        code: 'SEBI_FEE_CAP_EXCEEDED',
        message: `SEBI Annual Limit Reached: You have reached the maximum annual subscription fee limit of ₹1,51,000 (+ GST) for ${feeSummary.fyLabel}. Cannot submit payment for this plan.`,
        feeSummary
      });
    }

    const tenantGstNum = (tenantObj?.gst || tenantObj?.gstNumber || tenantObj?.gstin || '').trim();
    const isGstActive = tenantObj?.gstEnabled !== false && tenantGstNum.length >= 15;
    const amountBase = isGstActive ? parseFloat((parsedAmount / 1.18).toFixed(2)) : parsedAmount;
    const amountGst = isGstActive ? parseFloat((parsedAmount - amountBase).toFixed(2)) : 0;

    const payment = await dynamicDb.Payment.create({
      tenantId,
      clientId: client._id || client.id,
      planId: planDoc ? (planDoc._id || planDoc.id) : (planId || null),
      amount: parsedAmount,
      baseAmount: amountBase,
      gstAmount: amountGst,
      gstRate: isGstActive ? 18 : 0,
      paymentMode: paymentMode || 'UPI_QR',
      transactionRef: transactionRef ? transactionRef.trim() : 'UPI-' + Date.now(),
      receiptUrl,
      status: 'PENDING',
      approvalStatus: 'L1_PENDING',
      remarks: remarks || 'Client submitted QR / UPI payment screenshot for verification.',
      clientCity: profile?.city || null,
      clientState: profile?.state || null,
      tenantState: tenantObj?.state || null,
      planValidityDays: planDoc ? (planDoc.durationMonths * 30) : null,
      couponId: appliedCouponId,
      couponCode: couponCode ? String(couponCode).trim().toUpperCase() : null,
      discountApplied: discountApplied > 0 ? parseFloat(discountApplied.toFixed(2)) : 0,
      gstEnabled: isGstActive,
      gstCalculationType: tenantObj?.gstCalculationType || 'EXCLUSIVE'
    });

    return res.status(201).json({
      success: true,
      message: 'Payment screenshot uploaded successfully. Awaiting compliance team approval.',
      data: payment
    });
  } catch (error: any) {
    return res.status(500).json({ success: false, errors: [error.message] });
  }
};

export const verifyManualPayment = async (req: AuthenticatedRequest, res: Response) => {
  const {
    paymentId,
    status,
    remarks,
    receivedAmount,
    approvalMode, // 'FULL' | 'PRORATED' | 'DISCOUNT'
    customValidityDays,
    discountApplied,
    couponCode,
    transactionRef,
    paymentDate,
    serviceStartDate
  } = req.body;

  try {
    const payment: any = await dynamicDb.Payment.findById(paymentId).lean();
    if (!payment) return res.status(404).json({ success: false, message: 'Payment record not found' });
    const tenantId = req.user!.tenantId!;

    const plan: any = payment.planId ? await dynamicDb.Plan.findById(payment.planId).lean() : null;
    const defaultValidityDays = (plan?.durationMonths ? plan.durationMonths * 30 : 30);
    const planBasePrice = Number(plan?.amount || plan?.price || payment.amount || 0);

    const tenantDoc: any = await dynamicDb.Tenant.findById(tenantId).lean();
    if (status === 'SUCCESS' || status === 'APPROVED') {
      const paymentClient = payment.clientId ? await dynamicDb.Client.findById(payment.clientId).lean() : null;
      const limitCheck = await checkPartTimeClientLimit(tenantDoc, paymentClient, dynamicDb);
      if (!limitCheck.allowed) {
        return res.status(400).json({
          success: false,
          code: 'PART_TIME_CLIENT_LIMIT_REACHED',
          message: limitCheck.message
        });
      }
    }
    const tenantGstStr = (tenantDoc?.gst || tenantDoc?.gstNumber || tenantDoc?.gstin || '').trim();
    const isTenantGst = tenantDoc?.gstEnabled !== false && tenantGstStr.length >= 15;
    const resolvedGstEnabled = payment.gstEnabled !== undefined && payment.gstEnabled !== null
      ? Boolean(payment.gstEnabled)
      : (String(payment.transactionRef || '').toLowerCase().includes('gst_disable') ? false : isTenantGst);
    const resolvedGstCalculationType = payment.gstCalculationType || tenantDoc?.gstCalculationType || 'EXCLUSIVE';
    const isExcl = resolvedGstEnabled && resolvedGstCalculationType === 'EXCLUSIVE';

    const fullPlanPriceWithGst = isExcl ? parseFloat((planBasePrice * 1.18).toFixed(2)) : planBasePrice;
    const maxPermissibleAmount = Math.max(fullPlanPriceWithGst, Number(payment.amount || 0));

    // Resolve coupon: if explicit couponCode passed in body:
    // - Non-empty string: look up coupon and calculate discount on planBasePrice
    // - Empty string or null: admin explicitly removed coupon -> clear coupon and discount
    // - undefined: preserve existing payment coupon
    let finalCouponId = payment.couponId || null;
    let finalCouponCode = payment.couponCode || null;
    let resolvedCouponDiscount = 0;

    let activeCouponCode = '';
    if (couponCode !== undefined && couponCode !== null) {
      activeCouponCode = String(couponCode).trim().toUpperCase();
    } else if (couponCode === undefined && payment.couponCode) {
      activeCouponCode = String(payment.couponCode).trim().toUpperCase();
    }

    if (activeCouponCode) {
      const foundCoupon: any = await dynamicDb.Coupon.findOne({
        code: activeCouponCode,
        tenantId,
        status: 'ACTIVE'
      }).lean();
      if (foundCoupon) {
        if (foundCoupon.minPurchaseValue && planBasePrice < Number(foundCoupon.minPurchaseValue)) {
          finalCouponId = null;
          finalCouponCode = null;
          resolvedCouponDiscount = 0;
        } else {
          finalCouponId = foundCoupon._id || foundCoupon.id;
          finalCouponCode = foundCoupon.code;
          if (foundCoupon.discountType === 'PERCENTAGE') {
            resolvedCouponDiscount = parseFloat(((planBasePrice * Number(foundCoupon.discountValue || 0)) / 100).toFixed(2));
            if (foundCoupon.percentageType === 'CAPPED' && foundCoupon.maxDiscountValue && resolvedCouponDiscount > Number(foundCoupon.maxDiscountValue)) {
              resolvedCouponDiscount = Number(foundCoupon.maxDiscountValue);
            }
          } else {
            resolvedCouponDiscount = Number(foundCoupon.discountValue || 0);
          }
        }
      } else {
        // Fallback to existing payment discount if coupon code matches payment
        finalCouponId = payment.couponId || null;
        finalCouponCode = activeCouponCode;
        resolvedCouponDiscount = Number(payment.discountApplied || payment.discount || 0);
      }
    } else {
      // Explicitly removed or no coupon
      finalCouponId = null;
      finalCouponCode = null;
      resolvedCouponDiscount = 0;
    }

    const discountedTaxableBase = Math.max(0, parseFloat((planBasePrice - resolvedCouponDiscount).toFixed(2)));
    const calculatedGst = isExcl ? parseFloat((discountedTaxableBase * 0.18).toFixed(2)) : 0;
    const expectedCalculatedTotal = parseFloat((discountedTaxableBase + calculatedGst).toFixed(2));

    let effectiveAmount = Number(payment.amount || 0);
    let effectiveValidityDays = Number(payment.planValidityDays || defaultValidityDays);
    let effectiveDiscount = 0;
    let effectiveRemarks = remarks || 'Verified by Compliance Staff';

    if (status === 'SUCCESS') {
      if (activeCouponCode && approvalMode === 'DISCOUNT') {
        return res.status(400).json({
          success: false,
          message: 'Both a coupon code and a balance waive-off discount cannot be applied at the same time. Please remove the coupon code or choose Prorated / Full approval.'
        });
      }

      if (receivedAmount !== undefined && maxPermissibleAmount > 0 && Number(receivedAmount) > (maxPermissibleAmount + 2)) {
        return res.status(400).json({
          success: false,
          message: `Received amount (₹${receivedAmount}) cannot be greater than the plan standard price of ₹${maxPermissibleAmount}.`
        });
      }

      if (approvalMode === 'PRORATED') {
        effectiveAmount = receivedAmount !== undefined ? Math.min(Number(receivedAmount), fullPlanPriceWithGst || Number(receivedAmount)) : effectiveAmount;
        effectiveValidityDays = customValidityDays !== undefined && Number(customValidityDays) > 0
          ? Number(customValidityDays)
          : Math.max(1, Math.round((effectiveAmount / (fullPlanPriceWithGst || effectiveAmount)) * defaultValidityDays));
        effectiveDiscount = 0;
        effectiveRemarks = remarks || `Prorated service activated for ${effectiveValidityDays} days based on received amount ₹${effectiveAmount}.`;
      } else if (approvalMode === 'DISCOUNT') {
        effectiveAmount = receivedAmount !== undefined ? Math.min(Number(receivedAmount), fullPlanPriceWithGst || Number(receivedAmount)) : effectiveAmount;
        effectiveValidityDays = defaultValidityDays;
        effectiveDiscount = discountApplied !== undefined
          ? Number(discountApplied)
          : Math.max(0, parseFloat((fullPlanPriceWithGst - effectiveAmount).toFixed(2)));
        effectiveRemarks = remarks || `Special discount applied: ₹${effectiveDiscount}. Full ${defaultValidityDays} days service activated for ₹${effectiveAmount}.`;
      } else {
        // FULL match / standard approval
        effectiveAmount = receivedAmount !== undefined ? Number(receivedAmount) : expectedCalculatedTotal;
        effectiveValidityDays = defaultValidityDays;
        effectiveDiscount = resolvedCouponDiscount;
        effectiveRemarks = remarks || (finalCouponCode ? `Verified with coupon ${finalCouponCode} applied.` : 'Verified by Compliance Staff');
      }
    }

    const pDate = paymentDate ? new Date(paymentDate) : (payment.paymentDate ? new Date(payment.paymentDate) : new Date());
    const sDate = serviceStartDate ? new Date(serviceStartDate) : (payment.serviceStartDate ? new Date(payment.serviceStartDate) : pDate);

    // Validate: serviceStartDate >= paymentDate
    const pDateOnly = new Date(pDate.getFullYear(), pDate.getMonth(), pDate.getDate()).getTime();
    const sDateOnly = new Date(sDate.getFullYear(), sDate.getMonth(), sDate.getDate()).getTime();
    if (status === 'SUCCESS' && sDateOnly < pDateOnly) {
      return res.status(400).json({ success: false, message: 'Validation Error: Service start date cannot be earlier than payment date.' });
    }

    if (status === 'SUCCESS') {
      const effectiveBase = isExcl ? (effectiveAmount / 1.18) : effectiveAmount;
      if (effectiveBase > 0) {
        const feeSummary = await getClientFyFeeSummary(payment.clientId, tenantId, dynamicDb);
        if (feeSummary.isQuotaFull || (feeSummary.totalBasePaid + effectiveBase > feeSummary.maxBaseFeeCap)) {
          return res.status(400).json({
            success: false,
            code: 'SEBI_FEE_CAP_EXCEEDED',
            message: `SEBI Annual Fee Limit Exceeded: Verifying this payment of ₹${effectiveAmount} would exceed client's annual limit of ₹1,51,000 (+ GST) in ${feeSummary.fyLabel}. Total already paid: ₹${feeSummary.totalBasePaid.toLocaleString('en-IN')}, Remaining quota: ₹${feeSummary.remainingBaseQuota.toLocaleString('en-IN')}.`,
            feeSummary
          });
        }
      }
    }

    const isL2Required = Boolean(tenantDoc?.l2ApprovalEnabled === true);

    const isGstActive = resolvedGstEnabled;
    const finalAmount = effectiveAmount;
    let finalBaseAmount = finalAmount;
    let finalGstAmount = 0;
    let finalGstRate = 0;

    if (isGstActive) {
      finalGstRate = 18;
      finalBaseAmount = parseFloat((finalAmount / 1.18).toFixed(2));
      finalGstAmount = parseFloat((finalAmount - finalBaseAmount).toFixed(2));
    }

    const paymentUpdatePayload: any = {
      status: isL2Required && status === 'SUCCESS' ? 'PENDING' : status,
      approvalStatus: isL2Required && status === 'SUCCESS' ? 'L2_PENDING' : (status === 'SUCCESS' ? 'DIRECT_APPROVED' : 'REJECTED'),
      paymentDate: pDate,
      serviceStartDate: sDate,
      remarks: effectiveRemarks,
      verifiedByStaffId: req.user!.id,
      amount: finalAmount,
      baseAmount: finalBaseAmount,
      gstAmount: finalGstAmount,
      gstRate: finalGstRate,
      planValidityDays: effectiveValidityDays,
      couponId: finalCouponId,
      couponCode: finalCouponCode,
      discountApplied: effectiveDiscount,
      discount: effectiveDiscount,
      gstEnabled: resolvedGstEnabled,
      gstCalculationType: resolvedGstCalculationType
    };

    const userDoc: any = await dynamicDb.User.findById(req.user!.id).lean();
    const verifierName = userDoc ? `${userDoc.firstName || ''} ${userDoc.lastName || ''}`.trim() || userDoc.name || userDoc.email : (req.user?.email || 'Staff');

    if (isL2Required && status === 'SUCCESS') {
      paymentUpdatePayload.assignedByStaffName = verifierName;
      paymentUpdatePayload.l1Details = {
        submittedBy: req.user!.id,
        submittedByName: verifierName,
        planId: payment.planId,
        planName: plan?.name || 'Assigned Plan',
        categoryId: plan?.categoryId,
        amount: finalAmount,
        baseAmount: finalBaseAmount,
        gstAmount: finalGstAmount,
        validityDays: effectiveValidityDays,
        discount: effectiveDiscount,
        paymentDate: pDate,
        serviceStartDate: sDate,
        remarks: effectiveRemarks,
        submittedAt: new Date()
      };
    }

    if (transactionRef && typeof transactionRef === 'string' && transactionRef.trim()) {
      paymentUpdatePayload.transactionRef = transactionRef.trim();
    }

    const updatedPayment = await dynamicDb.Payment.findByIdAndUpdate(
      paymentId,
      { $set: paymentUpdatePayload },
      { returnDocument: 'after', lean: true }
    );

    if (status === 'SUCCESS' && isL2Required) {
      return res.status(200).json({
        success: true,
        message: 'Payment verified by L1. Queued for final L2 Approval.',
        isL2Queued: true,
        data: updatedPayment
      });
    }

    if (status === 'SUCCESS') {
      if (plan) {
        const client: any = await dynamicDb.Client.findById(payment.clientId).lean();
        if (client) {
          if (effectiveAmount > 151000) {
            await dynamicDb.Client.findByIdAndUpdate(client._id || client.id, {
              $set: { category: 'NON_INDIVIDUAL' }
            });
          }
          if (payment.paymentMode !== 'ONLINE_RAZORPAY' && effectiveAmount >= 50000) {
            await dynamicDb.ComplianceAlert.create({
              tenantId,
              alertType: 'COMPLIANCE_PENDING',
              severity: 'HIGH',
              description: `FIU ALERT: Cash/Manual payment of ${effectiveAmount} received from Client ${client.name} (PAN: ${client.pan}). High risk case logged.`
            });
          }
        }

        // Check if there is an existing active subscription for this client and category/plan (sequential queueing)
        let matchingPlanIds = [plan._id || plan.id];
        if (plan.categoryId) {
          const categoryPlans = await dynamicDb.Plan.find({ categoryId: plan.categoryId }).select('_id').lean();
          if (categoryPlans.length > 0) matchingPlanIds = categoryPlans.map((p: any) => p._id);
        }
        const existingSub: any = await dynamicDb.Subscription.findOne({
          clientId: payment.clientId,
          planId: { $in: matchingPlanIds },
          status: 'ACTIVE',
          endDate: { $gt: new Date() }
        }).sort({ endDate: -1 }).lean();

        let startDate = new Date();
        if (existingSub) {
          // Starts sequentially right after the existing active plan expires
          startDate = new Date(existingSub.endDate);
        } else if (payment.paymentDate) {
          const parsed = new Date(payment.paymentDate);
          if (!isNaN(parsed.getTime())) startDate = parsed;
        }

        const validityDays = effectiveValidityDays;
        const endDate = new Date(startDate.getTime() + validityDays * 24 * 60 * 60 * 1000);

        const amountTotal = Number(effectiveAmount || 0);
        const amountBase = amountTotal / 1.18;
        const amountGst = amountTotal - amountBase;

        const sub = await dynamicDb.Subscription.create({
          clientId: payment.clientId,
          planId: plan._id || plan.id,
          startDate,
          endDate,
          status: 'ACTIVE',
          amountTotal: parseFloat(amountTotal.toFixed(2)),
          amountBase: parseFloat(amountBase.toFixed(2)),
          amountGst: parseFloat(amountGst.toFixed(2))
        });

        await dynamicDb.Payment.findByIdAndUpdate(payment._id || payment.id, {
          $set: { subscriptionId: sub._id }
        });

        // Generate invoice PDF in background
        generateInvoicePdf(String(payment._id || payment.id)).catch(() => {});

        const isKycDone = Boolean(client?.kraVerified === true || client?.kycStatus === 'VERIFIED' || client?.kycStatus === 'APPROVED');
        const agreement = await dynamicDb.Agreement.findOne({
          $or: [{ clientId: payment.clientId }, { clientId: client?.userId }]
        }).lean();
        const isAgreementDone = Boolean(client?.agreementSigned === true || (agreement && (agreement.status === 'SIGNED' || agreement.status === 'ACTIVE')));
        const isCompliant = isKycDone && isAgreementDone;

        const newClientStatus = isCompliant ? 'ACTIVE' : (isKycDone ? 'AGREEMENT_PENDING' : 'KYC_PENDING');

        await dynamicDb.Client.findByIdAndUpdate(payment.clientId, {
          $set: { status: newClientStatus }
        });

        // Send instant in-app alert notification to client
        try {
          const recipientId = client?.userId?.toString() || client?.email || payment.clientId.toString();
          await dynamicDb.NotificationLog.create({
            tenantId,
            recipient: recipientId,
            channel: 'INAPP',
            title: `✅ Payment Approved: ${plan.name}`,
            message: isCompliant
              ? `Your payment for "${plan.name}" has been approved and your subscription is active!`
              : `Your payment of ₹${payment.amount} for "${plan.name}" has been approved! Please complete your mandatory Identity KYC & Legal Agreement to activate trade recommendations.`,
            type: 'alert',
            isRead: false,
            status: 'SENT',
            data: {
              action: isCompliant ? 'SUBSCRIPTION_ACTIVE' : 'COMPLETE_KYC_AGREEMENT',
              planId: plan._id?.toString() || plan.id,
              paymentId: payment._id?.toString() || payment.id
            }
          });
        } catch (notifErr: any) {
          console.warn('[verifyManualPayment] Error creating client notification:', notifErr.message);
        }

        if (payment.couponId) {
          await dynamicDb.Coupon.findByIdAndUpdate(payment.couponId, {
            $inc: { usedCount: 1 }
          }).catch(() => { });
        }
      }
    }

    await logAudit({
      tenantId,
      userId: req.user!.id,
      action: 'UPDATE',
      module: 'PAYMENTS',
      newValue: updatedPayment,
      ipAddress: req.ip
    });

    logActivity({
      tenantId,
      actorType: 'ADMIN',
      actorId: req.user?.id,
      actorName: `${(req.user as any)?.firstName || ''} ${(req.user as any)?.lastName || ''}`.trim() || 'Admin',
      actorEmail: req.user?.email || undefined,
      targetClientId: payment.clientId,
      category: 'PAYMENT',
      action: status === 'SUCCESS' ? 'PAYMENT_VERIFIED' : 'PAYMENT_REJECTED',
      title: status === 'SUCCESS' ? 'QR / Manual Payment Verified' : 'Manual Payment Rejected',
      description: status === 'SUCCESS'
        ? `Payment verified. Amount Received: Rs.${receivedAmount || payment.amount}. Status: ${status}`
        : `Payment rejected. Reason: ${remarks || 'Verification Failed'}`,
      status: status === 'SUCCESS' ? 'SUCCESS' : 'FAILED',
      metadata: {
        paymentId: payment._id?.toString() || payment.id,
        receivedAmount,
        approvalMode,
        discountApplied
      },
      req
    }).catch(() => {});

    return res.status(200).json({
      success: true,
      message: `Manual payment verification processed as ${status}.`,
      data: updatedPayment
    });
  } catch (error: any) {
    return res.status(500).json({ success: false, errors: [error.message] });
  }
};

export const getResolvedTenant = async (tenantId?: string | null, userId?: string | null): Promise<any> => {
  let tid = tenantId;
  if (!tid && userId) {
    const clientDoc: any = await dynamicDb.Client.findOne({ userId }).lean();
    if (clientDoc?.tenantId) tid = clientDoc.tenantId;
    if (!tid) {
      const userDoc: any = await dynamicDb.User.findById(userId).lean();
      if (userDoc?.tenantId) tid = userDoc.tenantId;
    }
  }

  let tenantObj: any = null;
  if (tid && mongoose.Types.ObjectId.isValid(tid)) {
    tenantObj = await dynamicDb.Tenant.findById(tid).lean();
    if (!tenantObj) {
      tenantObj = await centralModels.Tenant.findById(tid).lean();
    }
  }
  if (!tenantObj && tid) {
    tenantObj = await dynamicDb.Tenant.findOne({ $or: [{ id: tid }, { tenantId: tid }] }).lean();
  }
  if (!tenantObj && tid) {
    tenantObj = await centralModels.Tenant.findOne({ $or: [{ _id: tid }, { id: tid }, { tenantId: tid }] }).lean();
  }
  if (!tenantObj && tid) {
    tenantObj = await centralModels.AllCompany.findOne({ $or: [{ _id: tid }, { tenantId: tid }] }).lean();
  }
  if (!tenantObj) {
    tenantObj = await dynamicDb.Tenant.findOne({ deletedAt: null }).lean();
  }
  if (!tenantObj) {
    tenantObj = await centralModels.Tenant.findOne({ deletedAt: null }).lean();
  }
  if (!tenantObj) {
    tenantObj = await centralModels.AllCompany.findOne({ deletedAt: null }).lean();
  }

  // If active gateway credentials are missing on matched tenantObj, look up the matching central tenant/AllCompany
  if (tenantObj) {
    const matchOr: any[] = [];
    if (tid && mongoose.Types.ObjectId.isValid(tid)) matchOr.push({ _id: tid });
    if (tid) matchOr.push({ id: tid }, { tenantId: tid });
    if (tenantObj._id && mongoose.Types.ObjectId.isValid(String(tenantObj._id))) matchOr.push({ _id: tenantObj._id });
    if (tenantObj.id) matchOr.push({ id: tenantObj.id });
    if (tenantObj.tenantId) matchOr.push({ tenantId: tenantObj.tenantId });

    const missingCashfree = !tenantObj.cashfreeAppId || !tenantObj.cashfreeSecretKey;
    const missingRazorpay = !tenantObj.razorpayKeyId || !tenantObj.razorpayKeySecret;
    const missingCcavenue = !tenantObj.ccavenueMerchantId || !tenantObj.ccavenueAccessCode || !tenantObj.ccavenueWorkingKey;
    const missingStripe = !tenantObj.stripePublishableKey || !tenantObj.stripeSecretKey;

    if ((missingCashfree || missingRazorpay || missingCcavenue || missingStripe) && matchOr.length > 0) {
      const altTenant: any =
        await centralModels.Tenant.findOne({ $or: matchOr }).lean() ||
        await centralModels.AllCompany.findOne({ $or: matchOr }).lean();
      if (altTenant) {
        if (!tenantObj.razorpayKeyId && altTenant.razorpayKeyId) tenantObj.razorpayKeyId = altTenant.razorpayKeyId;
        if (!tenantObj.razorpayKeySecret && altTenant.razorpayKeySecret) tenantObj.razorpayKeySecret = altTenant.razorpayKeySecret;
        if (!tenantObj.cashfreeAppId && altTenant.cashfreeAppId) tenantObj.cashfreeAppId = altTenant.cashfreeAppId;
        if (!tenantObj.cashfreeSecretKey && altTenant.cashfreeSecretKey) tenantObj.cashfreeSecretKey = altTenant.cashfreeSecretKey;
        if (!tenantObj.ccavenueMerchantId && altTenant.ccavenueMerchantId) tenantObj.ccavenueMerchantId = altTenant.ccavenueMerchantId;
        if (!tenantObj.ccavenueAccessCode && altTenant.ccavenueAccessCode) tenantObj.ccavenueAccessCode = altTenant.ccavenueAccessCode;
        if (!tenantObj.ccavenueWorkingKey && altTenant.ccavenueWorkingKey) tenantObj.ccavenueWorkingKey = altTenant.ccavenueWorkingKey;
        if (!tenantObj.stripePublishableKey && altTenant.stripePublishableKey) tenantObj.stripePublishableKey = altTenant.stripePublishableKey;
        if (!tenantObj.stripeSecretKey && altTenant.stripeSecretKey) tenantObj.stripeSecretKey = altTenant.stripeSecretKey;
      }
    }

    // Legacy single-tenant Razorpay fallback (preserve existing behavior)
    if (!tenantObj.razorpayKeyId || !tenantObj.razorpayKeySecret) {
      const altTenant: any = await centralModels.Tenant.findOne({
        razorpayKeyId: { $ne: null }
      }).lean() || await centralModels.AllCompany.findOne({
        razorpayKeyId: { $ne: null }
      }).lean();
      if (altTenant) {
        if (!tenantObj.razorpayKeyId && altTenant.razorpayKeyId) tenantObj.razorpayKeyId = altTenant.razorpayKeyId;
        if (!tenantObj.razorpayKeySecret && altTenant.razorpayKeySecret) tenantObj.razorpayKeySecret = altTenant.razorpayKeySecret;
      }
    }

    // Also mirror Cashfree & payment/QR toggle settings if tenant has CASHFREE selected and credentials live on another record in this tenant DB
    if (!tenantObj.cashfreeAppId || !tenantObj.cashfreeSecretKey) {
      const cfAlt: any =
        await dynamicDb.Tenant.findOne({ deletedAt: null, cashfreeAppId: { $ne: null }, cashfreeSecretKey: { $ne: null } }).lean() ||
        await centralModels.Tenant.findOne({ deletedAt: null, cashfreeAppId: { $ne: null }, cashfreeSecretKey: { $ne: null } }).lean() ||
        await centralModels.AllCompany.findOne({ deletedAt: null, cashfreeAppId: { $ne: null }, cashfreeSecretKey: { $ne: null } }).lean();
      if (cfAlt && (tenantObj.activePaymentGateway || '').toUpperCase() === 'CASHFREE') {
        if (!tenantObj.cashfreeAppId && cfAlt.cashfreeAppId) tenantObj.cashfreeAppId = cfAlt.cashfreeAppId;
        if (!tenantObj.cashfreeSecretKey && cfAlt.cashfreeSecretKey) tenantObj.cashfreeSecretKey = cfAlt.cashfreeSecretKey;
        if (cfAlt.paymentGatewayEnabled !== undefined) tenantObj.paymentGatewayEnabled = cfAlt.paymentGatewayEnabled;
        if (cfAlt.upiQrEnabled !== undefined) tenantObj.upiQrEnabled = cfAlt.upiQrEnabled;
        if (cfAlt.upiId !== undefined) tenantObj.upiId = cfAlt.upiId;
        if (cfAlt.upiPayeeName !== undefined) tenantObj.upiPayeeName = cfAlt.upiPayeeName;
        if (cfAlt.upiQrImageUrl !== undefined) tenantObj.upiQrImageUrl = cfAlt.upiQrImageUrl;
        if (cfAlt.upiInstructions !== undefined) tenantObj.upiInstructions = cfAlt.upiInstructions;
      }
    }
  }

  return tenantObj;
};

export const getRelatedTenantIds = async (tenantId?: string | null, userId?: string | null): Promise<mongoose.Types.ObjectId[]> => {
  const ids = new Set<string>();
  if (tenantId) ids.add(String(tenantId));

  if (userId) {
    const clientDoc: any = await dynamicDb.Client.findOne({ userId }).lean();
    if (clientDoc?.tenantId) ids.add(String(clientDoc.tenantId));
    const userDoc: any = await dynamicDb.User.findById(userId).lean();
    if (userDoc?.tenantId) ids.add(String(userDoc.tenantId));
  }

  const allTenants: any[] = await centralModels.Tenant.find({ deletedAt: null }).lean().catch(() => []);
  const allCompanies: any[] = await centralModels.AllCompany.find({ deletedAt: null }).lean().catch(() => []);

  allTenants.forEach((t: any) => {
    if (t._id) ids.add(String(t._id));
    if (t.id) ids.add(String(t.id));
    if (t.tenantId) ids.add(String(t.tenantId));
  });

  allCompanies.forEach((c: any) => {
    if (c._id) ids.add(String(c._id));
    if (c.id) ids.add(String(c.id));
    if (c.tenantId) ids.add(String(c.tenantId));
  });

  return Array.from(ids)
    .filter(id => mongoose.Types.ObjectId.isValid(id))
    .map(id => new mongoose.Types.ObjectId(id));
};

export const getPlans = async (req: AuthenticatedRequest, res: Response) => {
  try {
    const tenantObj: any = await getResolvedTenant(req.user?.tenantId, req.user?.id);
    const relatedTenantIds = await getRelatedTenantIds(req.user?.tenantId, req.user?.id);

    // Find active categories
    const activeCategories = await dynamicDb.PlanCategory.find({
      $or: [
        { tenantId: { $in: relatedTenantIds } },
        { tenantId: null }
      ],
      status: 'ACTIVE'
    }).lean();
    const activeCatIds = activeCategories.map((c: any) => c._id || c.id);

    const plans = await dynamicDb.Plan.find({
      $and: [
        {
          $or: [
            { tenantId: { $in: relatedTenantIds } },
            { tenantId: null }
          ]
        },
        { deletedAt: null },
        { status: 'ACTIVE' },
        {
          $or: [
            { categoryId: null },
            { categoryId: { $in: activeCatIds } }
          ]
        }
      ]
    })
      .populate('categoryId')
      .sort({ createdAt: -1 })
      .lean();

    const formatted = plans.map((p: any) => {
      const catObj = p.categoryId && typeof p.categoryId === 'object' ? p.categoryId : null;
      const catIdStr = catObj ? String(catObj._id || catObj.id) : (p.categoryId ? String(p.categoryId) : '');
      return {
        ...p,
        id: String(p._id || p.id),
        categoryId: catIdStr,
        category: catObj ? {
          ...catObj,
          id: String(catObj._id || catObj.id)
        } : (p.category ? p.category : null)
      };
    });

    return res.status(200).json({
      success: true,
      data: formatted,
      gstCalculationType: tenantObj?.gstCalculationType || 'EXCLUSIVE',
      gstEnabled: tenantObj?.gstEnabled !== false
    });
  } catch (error: any) {
    return res.status(500).json({ success: false, errors: [error.message] });
  }
};

export const getClientProfile = async (req: AuthenticatedRequest, res: Response) => {
  try {
    const client: any = await dynamicDb.Client.findOne({ userId: req.user!.id }).lean() || await dynamicDb.Client.findById(req.user!.id).lean();
    if (!client) {
      return res.status(404).json({ success: false, message: 'Client profile not found.' });
    }

    const clientId = client._id || client.id;
    const userRecord: any = await dynamicDb.User.findById(req.user!.id).lean();
    const profile = await dynamicDb.ClientProfile.findOne({ $or: [{ clientId }, { clientId: client.userId }] }).lean();
    const subscriptions = await dynamicDb.Subscription.find({
      $or: [{ clientId }, { clientId: client.userId }, { clientId: req.user!.id }]
    }).populate('planId').lean();
    const agreements = await dynamicDb.Agreement.find({
      $or: [{ clientId }, { clientId: client.userId }, { clientId: req.user!.id }]
    }).lean();
    const consents = await dynamicDb.Consent.find({
      $or: [{ clientId }, { clientId: client.userId }, { clientId: req.user!.id }]
    }).lean();

    const tenantObj: any = await getResolvedTenant(req.user?.tenantId, req.user?.id);

    let isPaymentGatewayConfigured = false;
    let tenantFormatted = null;

    if (tenantObj) {
      const activeGateway = (tenantObj.activePaymentGateway || 'RAZORPAY').toUpperCase();
      if (activeGateway === 'RAZORPAY') {
        isPaymentGatewayConfigured = !!(tenantObj.razorpayKeyId && tenantObj.razorpayKeySecret && tenantObj.razorpayKeyId.trim() && tenantObj.razorpayKeySecret.trim());
      } else if (activeGateway === 'CCAVENUE') {
        isPaymentGatewayConfigured = !!(tenantObj.ccavenueMerchantId && tenantObj.ccavenueAccessCode && tenantObj.ccavenueWorkingKey && tenantObj.ccavenueMerchantId.trim() && tenantObj.ccavenueWorkingKey.trim());
      } else if (activeGateway === 'CASHFREE') {
        isPaymentGatewayConfigured = !!(tenantObj.cashfreeAppId && tenantObj.cashfreeSecretKey && tenantObj.cashfreeAppId.trim() && tenantObj.cashfreeSecretKey.trim());
      } else if (activeGateway === 'STRIPE') {
        isPaymentGatewayConfigured = !!(tenantObj.stripePublishableKey && tenantObj.stripeSecretKey && tenantObj.stripePublishableKey.trim() && tenantObj.stripeSecretKey.trim());
      }

      tenantFormatted = {
        _id: tenantObj._id || tenantObj.id,
        id: String(tenantObj._id || tenantObj.id),
        companyName: tenantObj.companyName,
        sebiRegistration: tenantObj.sebiRegistration,
        address: tenantObj.address,
        email: tenantObj.companyEmail || tenantObj.email,
        mobile: tenantObj.mobile,
        agreementContent: tenantObj.agreementContent,
        activePaymentGateway: tenantObj.activePaymentGateway || 'RAZORPAY',
        razorpayKeyId: tenantObj.razorpayKeyId || null,
        ccavenueMerchantId: tenantObj.ccavenueMerchantId || null,
        kycFirst: tenantObj.kycFirst !== false,
        gstCalculationType: tenantObj.gstCalculationType || 'EXCLUSIVE',
        isPaymentGatewayConfigured,
        hasDigioConfigured: Boolean(tenantObj.digioClientId && tenantObj.digioClientSecret),
        telegramTradeEnabled: Boolean(tenantObj.telegramTradeEnabled),
        telegramBotUsername: tenantObj.telegramBotUsername ? String(tenantObj.telegramBotUsername).trim().replace(/^@/, '') : null,
        telegramJoinRule: tenantObj.telegramJoinRule || 'ACTIVE_PLAN_ONLY',
        smsTradeEnabled: Boolean(tenantObj.smsTradeEnabled)
      };


    }

    const nameParts = (client.name || '').trim().split(' ');
    const formatted = {
      ...client,
      id: String(clientId),
      profile,
      tenant: tenantFormatted,
      isTelegramTradeEnabled: client.isTelegramTradeEnabled !== false,
      telegramChatId: client.telegramChatId || null,
      telegramUsername: client.telegramUsername || null,
      isSmsTradeEnabled: client.isSmsTradeEnabled !== false,
      subscriptions: subscriptions.map((s: any) => ({
        ...s,
        id: String(s._id || s.id),
        plan: s.planId ? {
          ...s.planId,
          id: String(s.planId._id || s.planId.id)
        } : null
      })),
      agreements,
      consents,
      user: {
        id: req.user!.id,
        email: userRecord?.email || req.user!.email,
        firstName: userRecord?.firstName || nameParts[0] || '',
        lastName: userRecord?.lastName || nameParts.slice(1).join(' ') || '',
        name: client.name || `${userRecord?.firstName || ''} ${userRecord?.lastName || ''}`.trim(),
        mobile: userRecord?.mobile || client.mobile,
        role: req.user!.role,
        tenant: tenantFormatted
      }
    };

    return res.status(200).json({ success: true, data: formatted });
  } catch (error: any) {
    return res.status(500).json({ success: false, errors: [error.message] });
  }
};

export const updateClientProfile = async (req: AuthenticatedRequest, res: Response) => {
  const { addressLine1, address, city, state, zipCode, mobile, dob, name, firstName, lastName } = req.body;
  try {
    const client: any = await dynamicDb.Client.findOne({ userId: req.user!.id });
    if (!client) return res.status(404).json({ success: false, message: 'Client not found.' });

    const finalAddress = addressLine1 || address;
    const clientId = client._id || client.id;
    const profileUpdate: any = {};
    if (finalAddress !== undefined) profileUpdate.addressLine1 = finalAddress;
    if (city !== undefined) profileUpdate.city = city;
    if (state !== undefined) profileUpdate.state = state;
    if (zipCode !== undefined) profileUpdate.zipCode = zipCode;
    if (dob !== undefined) profileUpdate.dob = dob;

    const profile = await dynamicDb.ClientProfile.findOneAndUpdate(
      { clientId },
      { $set: profileUpdate },
      { upsert: true, returnDocument: 'after', lean: true }
    );

    const clientUpdate: any = {};
    if (finalAddress !== undefined) clientUpdate.address = finalAddress;
    if (mobile && mobile !== client.mobile) clientUpdate.mobile = mobile;
    if (dob && dob !== client.dob) clientUpdate.dob = dob;
    if (name && name !== client.name && !client.kraVerified) clientUpdate.name = name;

    if (Object.keys(clientUpdate).length > 0) {
      await dynamicDb.Client.findByIdAndUpdate(clientId, { $set: clientUpdate });
      if (clientUpdate.mobile) {
        await dynamicDb.User.findByIdAndUpdate(req.user!.id, { $set: { mobile: clientUpdate.mobile } });
      }
    }

    if (!client.kraVerified && (firstName || lastName)) {
      const userUpdate: any = {};
      if (firstName) userUpdate.firstName = firstName;
      if (lastName) userUpdate.lastName = lastName;
      await dynamicDb.User.findByIdAndUpdate(req.user!.id, { $set: userUpdate });
    }

    return res.status(200).json({ success: true, data: profile });
  } catch (error: any) {
    return res.status(500).json({ success: false, errors: [error.message] });
  }
};

export const deleteClientAccount = async (req: AuthenticatedRequest, res: Response) => {
  try {
    const client: any = await dynamicDb.Client.findOne({ userId: req.user!.id });
    if (!client) return res.status(404).json({ success: false, message: 'Client not found.' });

    await dynamicDb.Client.findByIdAndUpdate(client._id || client.id, { $set: { status: 'DELETED' } });
    await dynamicDb.User.findByIdAndUpdate(req.user!.id, { $set: { status: 'DELETED' } });

    return res.status(200).json({ success: true, message: 'Account scheduled for deletion.' });
  } catch (error: any) {
    return res.status(500).json({ success: false, errors: [error.message] });
  }
};

export const uploadClientDocument = async (req: AuthenticatedRequest, res: Response) => {
  const { documentType } = req.body;
  if (!req.file) return res.status(400).json({ success: false, message: 'No file uploaded.' });

  try {
    const client: any = await dynamicDb.Client.findOne({ userId: req.user!.id }).lean();
    if (!client) return res.status(404).json({ success: false, message: 'Client not found.' });

    const doc = await dynamicDb.ClientDocument.create({
      clientId: client._id || client.id,
      docType: documentType || 'OTHER',
      fileUrl: `/uploads/documents/${req.file.filename}`,
      fileName: req.file.originalname,
      status: 'VERIFIED'
    });

    return res.status(201).json({ success: true, data: doc });
  } catch (error: any) {
    return res.status(500).json({ success: false, errors: [error.message] });
  }
};

export const downloadInvoice = async (req: AuthenticatedRequest, res: Response) => {
  const paymentId = req.params.id || req.params.paymentId;
  try {
    if (!paymentId) {
      return res.status(400).json({ success: false, message: 'Payment ID is required' });
    }

    let payment: any = null;
    if (mongoose.Types.ObjectId.isValid(paymentId)) {
      payment = await dynamicDb.Payment.findById(paymentId).lean();
    }
    if (!payment) {
      payment = await dynamicDb.Payment.findOne({ transactionRef: paymentId }).lean();
    }

    const isClientRole = req.user?.role === 'CLIENT';
    if (isClientRole && payment && payment.invoiceStatus === 'PENDING_AGREEMENT') {
      return res.status(400).json({
        success: false,
        message: 'Tax Invoice will be generated automatically once your Service Agreement is completed and signed.'
      });
    }

    const pdfBuffer = await generateInvoicePdf(paymentId);

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="Invoice_${paymentId}.pdf"`);
    return res.send(pdfBuffer);
  } catch (error: any) {
    console.error("Download Invoice Error:", error);
    return res.status(404).json({ success: false, message: error.message || 'Invoice record not found' });
  }
};

export const initiateRazorpayPayment = async (req: AuthenticatedRequest, res: Response) => {
  const { planId, couponCode } = req.body;
  try {
    const client: any = await dynamicDb.Client.findOne({ userId: req.user!.id }).lean() || await dynamicDb.Client.findById(req.user!.id).lean();
    if (!client) return res.status(404).json({ success: false, message: 'Client not found' });

    const tenantObj: any = await getResolvedTenant(req.user?.tenantId, req.user?.id);
    const tenantId = tenantObj?._id || tenantObj?.id || req.user?.tenantId;

    if (!tenantObj || !tenantObj.razorpayKeyId || !tenantObj.razorpayKeySecret || !tenantObj.razorpayKeyId.trim() || !tenantObj.razorpayKeySecret.trim()) {
      return res.status(400).json({
        success: false,
        isConfigured: false,
        message: 'Payment gateway is not configured by the administrator. To purchase this plan, please contact the administrator.'
      });
    }

    const kycRequired = tenantObj?.kycFirst !== false;
    const isClientKycDone = Boolean(client.kraVerified === true || client.status === 'VERIFIED' || client.status === 'APPROVED' || client.status === 'PAYMENT_PENDING' || client.status === 'ACTIVE');
    if (kycRequired && !isClientKycDone) {
      return res.status(403).json({
        success: false,
        requiresKyc: true,
        message: 'KYC Verification is required before purchasing a plan. Please complete your KYC verification first.'
      });
    }

    const limitCheck = await checkPartTimeClientLimit(tenantObj, client, dynamicDb);
    if (!limitCheck.allowed) {
      return res.status(400).json({
        success: false,
        code: 'PART_TIME_CLIENT_LIMIT_REACHED',
        message: limitCheck.message
      });
    }

    const plan: any = await dynamicDb.Plan.findById(planId).lean();
    if (!plan) return res.status(404).json({ success: false, message: 'Plan not found' });

    let finalPrice = plan.amount || plan.price;
    let appliedCouponId = null;

    if (couponCode) {
      const coupon: any = await dynamicDb.Coupon.findOne({ code: String(couponCode).trim().toUpperCase(), tenantId }).lean();
      if (coupon && coupon.status === 'ACTIVE') {
        if (coupon.minPurchaseValue && finalPrice < coupon.minPurchaseValue) {
          return res.status(400).json({ success: false, message: `Minimum purchase of Rs. ${coupon.minPurchaseValue} required for coupon ${coupon.code}` });
        }
        if (coupon.discountType === 'FLAT' || coupon.discountType === 'FIXED') {
          finalPrice = Math.max(0, finalPrice - coupon.discountValue);
        } else if (coupon.discountType === 'PERCENTAGE') {
          let discount = (finalPrice * coupon.discountValue) / 100;
          if (coupon.percentageType === 'CAPPED' && coupon.maxDiscountValue && discount > coupon.maxDiscountValue) {
            discount = coupon.maxDiscountValue;
          }
          finalPrice = Math.max(0, finalPrice - discount);
        }
        appliedCouponId = coupon._id || coupon.id;
      }
    }

    // SEBI Annual Fee Cap Check
    const feeSummary = await getClientFyFeeSummary(client._id || client.id, tenantId, dynamicDb);
    if (finalPrice > 0 && (feeSummary.isQuotaFull || (feeSummary.totalBasePaid + finalPrice > feeSummary.maxBaseFeeCap))) {
      return res.status(400).json({
        success: false,
        code: 'SEBI_FEE_CAP_EXCEEDED',
        message: `SEBI Annual Limit Reached: You have already paid ₹${feeSummary.totalBasePaid.toLocaleString('en-IN')} base fee in ${feeSummary.fyLabel}. Maximum allowed limit is ₹1,51,000 (+ GST). Remaining quota: ₹${feeSummary.remainingBaseQuota.toLocaleString('en-IN')}. Further plan purchases are disabled under SEBI regulations.`,
        feeSummary
      });
    }

    const isGstActive = tenantObj?.gstEnabled !== false;
    if (isGstActive && tenantObj.gstCalculationType === 'EXCLUSIVE') {
      finalPrice = finalPrice * 1.18;
    }

    const amountInPaise = Math.round(finalPrice * 100);
    const receiptId = 'RCPT_' + Math.floor(10000 + Math.random() * 90000);

    const razorpay = new Razorpay({
      key_id: tenantObj.razorpayKeyId,
      key_secret: tenantObj.razorpayKeySecret
    });

    const orderOptions = {
      amount: amountInPaise,
      currency: 'INR',
      receipt: receiptId,
      notes: {
        clientId: String(client._id || client.id),
        planId: String(plan._id || plan.id),
        couponId: appliedCouponId ? String(appliedCouponId) : '',
        tenantId: String(tenantId)
      }
    };

    const order: any = await razorpay.orders.create(orderOptions as any);

    return res.status(200).json({
      success: true,
      orderId: order.id,
      amount: order.amount,
      currency: order.currency,
      keyId: tenantObj.razorpayKeyId
    });

  } catch (error: any) {
    console.error('Razorpay Initiate Error:', error);
    return res.status(500).json({ success: false, errors: [error.message] });
  }
};

export const verifyRazorpayPayment = async (req: AuthenticatedRequest, res: Response) => {
  const { razorpay_payment_id, razorpay_order_id, razorpay_signature, planId, couponCode } = req.body;
  try {
    const client: any = await dynamicDb.Client.findOne({ userId: req.user!.id }).lean() || await dynamicDb.Client.findById(req.user!.id).lean();
    if (!client) return res.status(404).json({ success: false, message: 'Client not found' });

    const tenantObj: any = await getResolvedTenant(req.user?.tenantId, req.user?.id);
    if (!tenantObj || !tenantObj.razorpayKeySecret) {
      return res.status(400).json({ success: false, message: 'Razorpay configuration error' });
    }

    const tenantId = tenantObj._id || tenantObj.id || req.user?.tenantId;

    const body = razorpay_order_id + '|' + razorpay_payment_id;
    const expectedSignature = crypto.createHmac('sha256', tenantObj.razorpayKeySecret).update(body.toString()).digest('hex');

    if (expectedSignature !== razorpay_signature) {
      return res.status(400).json({ success: false, message: 'Invalid payment signature' });
    }

    const plan: any = await dynamicDb.Plan.findById(planId).lean();
    if (!plan) return res.status(404).json({ success: false, message: 'Plan not found' });

    let discountAmount = 0;
    let appliedCouponId: any = null;

    if (couponCode) {
      const coupon: any = await dynamicDb.Coupon.findOne({ code: String(couponCode).trim().toUpperCase(), tenantId }).lean();
      if (coupon && coupon.status === 'ACTIVE') {
        const rawPlanPrice = Number(plan.amount || plan.price || 0);
        if (coupon.minPurchaseValue && rawPlanPrice < coupon.minPurchaseValue) {
          return res.status(400).json({ success: false, message: `Minimum purchase of Rs. ${coupon.minPurchaseValue} required for coupon ${coupon.code}` });
        }
        if (coupon.discountType === 'FLAT' || coupon.discountType === 'FIXED') {
          discountAmount = coupon.discountValue;
        } else if (coupon.discountType === 'PERCENTAGE') {
          discountAmount = (rawPlanPrice * coupon.discountValue) / 100;
          if (coupon.percentageType === 'CAPPED' && coupon.maxDiscountValue && discountAmount > coupon.maxDiscountValue) {
            discountAmount = coupon.maxDiscountValue;
          }
        }
        if (discountAmount > rawPlanPrice) discountAmount = rawPlanPrice;
        appliedCouponId = coupon._id || coupon.id;

        await dynamicDb.Coupon.findByIdAndUpdate(coupon._id || coupon.id, {
          $inc: { usedCount: 1 }
        });
      }
    }

    let finalPrice = (plan.amount || plan.price) - discountAmount;
    let amountBase = finalPrice;
    let amountGst = 0;
    const isExclusive = tenantObj.gstCalculationType === 'EXCLUSIVE';
    if (isExclusive) {
      amountGst = finalPrice * 0.18;
      finalPrice = finalPrice * 1.18;
    } else {
      amountBase = finalPrice / 1.18;
      amountGst = finalPrice - amountBase;
    }

    const clientProfile = await dynamicDb.ClientProfile.findOne({ clientId: client._id || client.id }).lean();

    const payment = await dynamicDb.Payment.create({
      tenantId,
      clientId: client._id || client.id,
      planId: plan._id || plan.id,
      amount: finalPrice,
      couponId: appliedCouponId,
      discountApplied: discountAmount,
      paymentMode: 'ONLINE_RAZORPAY',
      transactionRef: razorpay_payment_id,
      status: 'SUCCESS',
      clientCity: clientProfile?.city || client.city || null,
      clientState: clientProfile?.state || client.state || null,
      tenantState: tenantObj?.state || null,
      paymentDate: new Date()
    });

    let matchingPlanIds = [plan._id || plan.id];
    if (plan.categoryId) {
      const categoryPlans = await dynamicDb.Plan.find({ categoryId: plan.categoryId }).select('_id').lean();
      if (categoryPlans.length > 0) matchingPlanIds = categoryPlans.map((p: any) => p._id);
    }
    const existingSub: any = await dynamicDb.Subscription.findOne({
      clientId: client._id || client.id,
      planId: { $in: matchingPlanIds },
      status: 'ACTIVE',
      endDate: { $gt: new Date() }
    }).sort({ endDate: -1 }).lean();

    let startDate = new Date();
    if (existingSub) startDate = new Date(existingSub.endDate);
    const duration = plan.durationMonths || plan.duration || 1;
    const endDate = new Date(startDate.getTime() + duration * 30 * 24 * 60 * 60 * 1000);

    const subscription = await dynamicDb.Subscription.create({
      clientId: client._id || client.id,
      planId: plan._id || plan.id,
      startDate,
      endDate,
      status: 'ACTIVE',
      amountBase,
      amountGst,
      amountTotal: finalPrice,
      isGstInclusive: !isExclusive
    });

    await dynamicDb.Payment.findByIdAndUpdate(payment._id || payment.id, {
      $set: { subscriptionId: subscription._id }
    });

    await dynamicDb.Client.findByIdAndUpdate(client._id || client.id, {
      $set: { status: 'ACTIVE' }
    });

    return res.status(200).json({ success: true, message: 'Payment verified successfully', subscription });

  } catch (error: any) {
    console.error('Razorpay Verify Error:', error);
    return res.status(500).json({ success: false, errors: [error.message] });
  }
};

export const initiateCashfreePayment = async (req: AuthenticatedRequest, res: Response) => {
  const { planId, couponCode } = req.body;
  try {
    const client: any = await dynamicDb.Client.findOne({ userId: req.user!.id }).lean() || await dynamicDb.Client.findById(req.user!.id).lean();
    if (!client) return res.status(404).json({ success: false, message: 'Client not found' });

    const tenantObj: any = await getResolvedTenant(req.user?.tenantId, req.user?.id);
    const tenantId = tenantObj?._id || tenantObj?.id || req.user?.tenantId;

    if (!tenantObj || !tenantObj.cashfreeAppId || !tenantObj.cashfreeSecretKey || !tenantObj.cashfreeAppId.trim() || !tenantObj.cashfreeSecretKey.trim()) {
      return res.status(400).json({
        success: false,
        isConfigured: false,
        message: 'Cashfree payment gateway is not configured by the administrator. To purchase this plan, please contact the administrator.'
      });
    }

    const kycRequired = tenantObj?.kycFirst !== false;
    const isClientKycDone = Boolean(client.kraVerified === true || client.status === 'VERIFIED' || client.status === 'APPROVED' || client.status === 'PAYMENT_PENDING' || client.status === 'ACTIVE');
    if (kycRequired && !isClientKycDone) {
      return res.status(403).json({
        success: false,
        requiresKyc: true,
        message: 'KYC Verification is required before purchasing a plan. Please complete your KYC verification first.'
      });
    }

    const limitCheck = await checkPartTimeClientLimit(tenantObj, client, dynamicDb);
    if (!limitCheck.allowed) {
      return res.status(400).json({
        success: false,
        code: 'PART_TIME_CLIENT_LIMIT_REACHED',
        message: limitCheck.message
      });
    }

    const plan: any = await dynamicDb.Plan.findById(planId).lean();
    if (!plan) return res.status(404).json({ success: false, message: 'Plan not found' });

    let finalPrice = plan.amount || plan.price;
    let appliedCouponId = null;

    if (couponCode) {
      const coupon: any = await dynamicDb.Coupon.findOne({ code: String(couponCode).trim().toUpperCase(), tenantId }).lean();
      if (coupon && coupon.status === 'ACTIVE') {
        if (coupon.minPurchaseValue && finalPrice < coupon.minPurchaseValue) {
          return res.status(400).json({ success: false, message: `Minimum purchase of Rs. ${coupon.minPurchaseValue} required for coupon ${coupon.code}` });
        }
        if (coupon.discountType === 'FLAT' || coupon.discountType === 'FIXED') {
          finalPrice = Math.max(0, finalPrice - coupon.discountValue);
        } else if (coupon.discountType === 'PERCENTAGE') {
          let discount = (finalPrice * coupon.discountValue) / 100;
          if (coupon.percentageType === 'CAPPED' && coupon.maxDiscountValue && discount > coupon.maxDiscountValue) {
            discount = coupon.maxDiscountValue;
          }
          finalPrice = Math.max(0, finalPrice - discount);
        }
        appliedCouponId = coupon._id || coupon.id;
      }
    }

    // SEBI Annual Fee Cap Check
    const feeSummary = await getClientFyFeeSummary(client._id || client.id, tenantId, dynamicDb);
    if (finalPrice > 0 && (feeSummary.isQuotaFull || (feeSummary.totalBasePaid + finalPrice > feeSummary.maxBaseFeeCap))) {
      return res.status(400).json({
        success: false,
        code: 'SEBI_FEE_CAP_EXCEEDED',
        message: `SEBI Annual Limit Reached: You have already paid ₹${feeSummary.totalBasePaid.toLocaleString('en-IN')} base fee in ${feeSummary.fyLabel}. Maximum allowed limit is ₹1,51,000 (+ GST). Remaining quota: ₹${feeSummary.remainingBaseQuota.toLocaleString('en-IN')}. Further plan purchases are disabled under SEBI regulations.`,
        feeSummary
      });
    }

    const isGstActive = tenantObj?.gstEnabled !== false;
    if (isGstActive && tenantObj.gstCalculationType === 'EXCLUSIVE') {
      finalPrice = finalPrice * 1.18;
    }

    const formattedAmount = Number(finalPrice.toFixed(2));
    const cashfreeOrderId = 'CF_' + Date.now() + '_' + Math.floor(1000 + Math.random() * 9000);

    const isSandbox = tenantObj.cashfreeAppId.toLowerCase().includes('test') || tenantObj.cashfreeSecretKey.toLowerCase().includes('test');
    const cashfreeBaseUrl = isSandbox ? 'https://sandbox.cashfree.com/pg' : 'https://api.cashfree.com/pg';

    const origin = req.get('origin') || req.get('referer') || 'http://localhost:3000';
    const cleanOrigin = origin.replace(/\/$/, '');

    let returnUrl: string | null = null;
    if (cleanOrigin.startsWith('https://')) {
      returnUrl = `${cleanOrigin}/client?payment=cashfree&order_id={order_id}`;
    }

    let phone = (client.mobile || '').replace(/[^0-9]/g, '');
    if (phone.length > 10) phone = phone.slice(-10);
    if (phone.length < 10) phone = '9999999999';

    const orderPayload: any = {
      order_id: cashfreeOrderId,
      order_amount: formattedAmount,
      order_currency: 'INR',
      customer_details: {
        customer_id: String(client._id || client.id).replace(/[^a-zA-Z0-9_-]/g, ''),
        customer_name: (client.name || 'Client User').slice(0, 100),
        customer_email: client.email || 'client@example.com',
        customer_phone: phone
      },
      order_note: `Plan purchase: ${plan.name || 'Subscription'}`,
      order_tags: {
        planId: String(plan._id || plan.id),
        couponCode: couponCode ? String(couponCode).trim() : ''
      }
    };

    if (returnUrl) {
      orderPayload.order_meta = {
        return_url: returnUrl
      };
    }

    const cfRes = await axios.post(`${cashfreeBaseUrl}/orders`, orderPayload, {
      headers: {
        'x-client-id': tenantObj.cashfreeAppId.trim(),
        'x-client-secret': tenantObj.cashfreeSecretKey.trim(),
        'x-api-version': '2023-08-01',
        'Content-Type': 'application/json'
      },
      timeout: 10000
    });

    return res.status(200).json({
      success: true,
      orderId: cfRes.data.order_id,
      paymentSessionId: cfRes.data.payment_session_id,
      amount: formattedAmount,
      currency: 'INR',
      isSandbox
    });

  } catch (error: any) {
    console.error('Cashfree Initiate Error:', error.response?.data || error.message);
    const msg = error.response?.data?.message || error.message || 'Failed to initiate Cashfree payment';
    return res.status(500).json({ success: false, errors: [msg], message: msg });
  }
};

export const verifyCashfreePayment = async (req: AuthenticatedRequest, res: Response) => {
  const { order_id, planId, couponCode } = req.body;
  try {
    const client: any = await dynamicDb.Client.findOne({ userId: req.user!.id }).lean() || await dynamicDb.Client.findById(req.user!.id).lean();
    if (!client) return res.status(404).json({ success: false, message: 'Client not found' });

    const tenantObj: any = await getResolvedTenant(req.user?.tenantId, req.user?.id);
    if (!tenantObj) return res.status(404).json({ success: false, message: 'Tenant not found' });
    const tenantId = tenantObj._id || tenantObj.id || req.user?.tenantId;

    if (!order_id) {
      return res.status(400).json({ success: false, message: 'Cashfree order ID is required' });
    }

    const isSandbox = tenantObj.cashfreeAppId?.toLowerCase().includes('test') || tenantObj.cashfreeSecretKey?.toLowerCase().includes('test');
    const cashfreeBaseUrl = isSandbox ? 'https://sandbox.cashfree.com/pg' : 'https://api.cashfree.com/pg';

    const cfOrderRes = await axios.get(`${cashfreeBaseUrl}/orders/${order_id}`, {
      headers: {
        'x-client-id': tenantObj.cashfreeAppId.trim(),
        'x-client-secret': tenantObj.cashfreeSecretKey.trim(),
        'x-api-version': '2023-08-01'
      },
      timeout: 10000
    });

    const orderData = cfOrderRes.data;
    if (orderData.order_status !== 'PAID') {
      return res.status(400).json({
        success: false,
        message: `Cashfree order is not paid yet. Current status: ${orderData.order_status}`
      });
    }

    // Check if this payment was already recorded
    const existingPayment = await dynamicDb.Payment.findOne({ transactionRef: order_id }).lean();
    if (existingPayment) {
      return res.status(200).json({ success: true, message: 'Payment already verified', payment: existingPayment });
    }

    let effectivePlanId = planId || orderData.order_tags?.planId;
    let effectiveCouponCode = couponCode || orderData.order_tags?.couponCode;

    if (!effectivePlanId) {
      // Fallback: match by price or first plan
      const candidatePlan = await dynamicDb.Plan.findOne({ tenantId, amount: orderData.order_amount }).lean();
      if (candidatePlan) effectivePlanId = candidatePlan._id || candidatePlan.id;
    }

    const plan: any = await dynamicDb.Plan.findById(effectivePlanId).lean();
    if (!plan) return res.status(404).json({ success: false, message: 'Plan not found for this order' });

    let discountAmount = 0;
    let appliedCouponId: any = null;

    if (effectiveCouponCode) {
      const coupon: any = await dynamicDb.Coupon.findOne({ code: String(effectiveCouponCode).trim().toUpperCase(), tenantId }).lean();
      if (coupon && coupon.status === 'ACTIVE') {
        const rawPlanPrice = Number(plan.amount || plan.price || 0);
        if (coupon.minPurchaseValue && rawPlanPrice < coupon.minPurchaseValue) {
          return res.status(400).json({ success: false, message: `Minimum purchase of Rs. ${coupon.minPurchaseValue} required for coupon ${coupon.code}` });
        }
        if (coupon.discountType === 'FLAT' || coupon.discountType === 'FIXED') {
          discountAmount = coupon.discountValue;
        } else if (coupon.discountType === 'PERCENTAGE') {
          discountAmount = (rawPlanPrice * coupon.discountValue) / 100;
          if (coupon.percentageType === 'CAPPED' && coupon.maxDiscountValue && discountAmount > coupon.maxDiscountValue) {
            discountAmount = coupon.maxDiscountValue;
          }
        }
        if (discountAmount > rawPlanPrice) discountAmount = rawPlanPrice;
        appliedCouponId = coupon._id || coupon.id;

        await dynamicDb.Coupon.findByIdAndUpdate(coupon._id || coupon.id, {
          $inc: { usedCount: 1 }
        });
      }
    }

    let finalPrice = (plan.amount || plan.price) - discountAmount;
    let amountBase = finalPrice;
    let amountGst = 0;
    const isExclusive = tenantObj.gstCalculationType === 'EXCLUSIVE';
    if (isExclusive) {
      amountGst = finalPrice * 0.18;
      finalPrice = finalPrice * 1.18;
    } else {
      amountBase = finalPrice / 1.18;
      amountGst = finalPrice - amountBase;
    }

    const clientProfile = await dynamicDb.ClientProfile.findOne({ clientId: client._id || client.id }).lean();

    const payment = await dynamicDb.Payment.create({
      tenantId,
      clientId: client._id || client.id,
      planId: plan._id || plan.id,
      amount: finalPrice,
      couponId: appliedCouponId,
      discountApplied: discountAmount,
      paymentMode: 'ONLINE_CASHFREE',
      transactionRef: order_id,
      status: 'SUCCESS',
      clientCity: clientProfile?.city || client.city || null,
      clientState: clientProfile?.state || client.state || null,
      tenantState: tenantObj?.state || null,
      paymentDate: new Date()
    });

    let matchingPlanIds = [plan._id || plan.id];
    if (plan.categoryId) {
      const categoryPlans = await dynamicDb.Plan.find({ categoryId: plan.categoryId }).select('_id').lean();
      if (categoryPlans.length > 0) matchingPlanIds = categoryPlans.map((p: any) => p._id);
    }
    const existingSub: any = await dynamicDb.Subscription.findOne({
      clientId: client._id || client.id,
      planId: { $in: matchingPlanIds },
      status: 'ACTIVE',
      endDate: { $gt: new Date() }
    }).sort({ endDate: -1 }).lean();

    let startDate = new Date();
    if (existingSub) startDate = new Date(existingSub.endDate);
    const duration = plan.durationMonths || plan.duration || 1;
    const endDate = new Date(startDate.getTime() + duration * 30 * 24 * 60 * 60 * 1000);

    const subscription = await dynamicDb.Subscription.create({
      clientId: client._id || client.id,
      planId: plan._id || plan.id,
      startDate,
      endDate,
      status: 'ACTIVE',
      amountBase,
      amountGst,
      amountTotal: finalPrice,
      isGstInclusive: !isExclusive
    });

    await dynamicDb.Payment.findByIdAndUpdate(payment._id || payment.id, {
      $set: { subscriptionId: subscription._id }
    });

    await dynamicDb.Client.findByIdAndUpdate(client._id || client.id, {
      $set: { status: 'ACTIVE' }
    });

    return res.status(200).json({ success: true, message: 'Cashfree payment verified successfully', subscription });

  } catch (error: any) {
    console.error('Cashfree Verify Error:', error.response?.data || error.message);
    const msg = error.response?.data?.message || error.message || 'Payment verification failed';
    return res.status(500).json({ success: false, errors: [msg], message: msg });
  }
};

export const initiateCCAvenuePayment = async (req: AuthenticatedRequest, res: Response) => {
  const { planId, couponCode } = req.body;
  try {
    const client: any = await dynamicDb.Client.findOne({ userId: req.user!.id }).lean() || await dynamicDb.Client.findById(req.user!.id).lean();
    if (!client) return res.status(404).json({ success: false, message: 'Client not found' });

    const tenantObj: any = await getResolvedTenant(req.user?.tenantId, req.user?.id);
    const tenantId = tenantObj?._id || tenantObj?.id || req.user?.tenantId;

    if (!tenantObj || !tenantObj.ccavenueMerchantId || !tenantObj.ccavenueAccessCode || !tenantObj.ccavenueWorkingKey || !tenantObj.ccavenueMerchantId.trim() || !tenantObj.ccavenueWorkingKey.trim()) {
      return res.status(400).json({
        success: false,
        isConfigured: false,
        message: 'Payment gateway is not configured by the administrator. To purchase this plan, please contact the administrator.'
      });
    }

    const kycRequired = tenantObj?.kycFirst !== false;
    const isClientKycDone = Boolean(client.kraVerified === true || client.status === 'VERIFIED' || client.status === 'APPROVED' || client.status === 'PAYMENT_PENDING' || client.status === 'ACTIVE');
    if (kycRequired && !isClientKycDone) {
      return res.status(403).json({
        success: false,
        requiresKyc: true,
        message: 'KYC Verification is required before purchasing a plan. Please complete your KYC verification first.'
      });
    }

    const limitCheck = await checkPartTimeClientLimit(tenantObj, client, dynamicDb);
    if (!limitCheck.allowed) {
      return res.status(400).json({
        success: false,
        code: 'PART_TIME_CLIENT_LIMIT_REACHED',
        message: limitCheck.message
      });
    }

    const plan: any = await dynamicDb.Plan.findById(planId).lean();
    if (!plan) return res.status(404).json({ success: false, message: 'Plan not found' });

    let finalPrice = plan.amount || plan.price;
    let appliedCouponId: any = null;

    if (couponCode) {
      const coupon: any = await dynamicDb.Coupon.findOne({ code: String(couponCode).trim().toUpperCase(), tenantId }).lean();
      if (coupon && coupon.status === 'ACTIVE') {
        if (coupon.minPurchaseValue && finalPrice < coupon.minPurchaseValue) {
          return res.status(400).json({ success: false, message: `Minimum purchase of Rs. ${coupon.minPurchaseValue} required for coupon ${coupon.code}` });
        }
        if (coupon.discountType === 'FLAT' || coupon.discountType === 'FIXED') {
          finalPrice = Math.max(0, finalPrice - coupon.discountValue);
        } else if (coupon.discountType === 'PERCENTAGE') {
          let discount = (finalPrice * coupon.discountValue) / 100;
          if (coupon.percentageType === 'CAPPED' && coupon.maxDiscountValue && discount > coupon.maxDiscountValue) {
            discount = coupon.maxDiscountValue;
          }
          finalPrice = Math.max(0, finalPrice - discount);
        }
        appliedCouponId = coupon._id || coupon.id;
      }
    }

    if (tenantObj.gstCalculationType === 'EXCLUSIVE') {
      finalPrice = finalPrice * 1.18;
    }

    const orderId = 'TXN-' + Math.floor(100000 + Math.random() * 900000);
    const amount = finalPrice.toFixed(2);

    const origin = req.headers.origin || 'http://localhost:3000';
    const redirectUrl = `${req.protocol}://${req.get('host')}/api/v1/payment/ccavenue/response?tenantId=${tenantObj._id || tenantObj.id || tenantId}`;
    const cancelUrl = `${origin}/client`;

    let merchantData = `merchant_id=${tenantObj.ccavenueMerchantId}&order_id=${orderId}&currency=INR&amount=${amount}&redirect_url=${redirectUrl}&cancel_url=${cancelUrl}&language=EN`;
    merchantData += `&billing_name=${encodeURIComponent(client.name)}&billing_email=${encodeURIComponent(client.email)}&billing_tel=${encodeURIComponent(client.pan)}`;
    merchantData += `&merchant_param1=${client._id || client.id}&merchant_param2=${plan._id || plan.id}&merchant_param3=${appliedCouponId || ''}&merchant_param4=${origin}`;

    const encRequest = encryptCCAvenue(merchantData, tenantObj.ccavenueWorkingKey);

    return res.status(200).json({
      success: true,
      encRequest,
      accessCode: tenantObj.ccavenueAccessCode,
      url: 'https://test.ccavenue.com/transaction/transaction.do?command=initiateTransaction'
    });

  } catch (error: any) {
    return res.status(500).json({ success: false, errors: [error.message] });
  }
};

export const handleCCAvenueResponse = async (req: Request, res: Response) => {
  const { encResp } = req.body;
  const tenantId = req.query.tenantId as string;
  if (!encResp || !tenantId) return res.status(400).send('Invalid response');

  try {
    const tenantObj: any = await getResolvedTenant(tenantId);
    if (!tenantObj || !tenantObj.ccavenueWorkingKey) return res.status(400).send('Tenant configuration error');

    const decryptedStr = decryptCCAvenue(encResp, tenantObj.ccavenueWorkingKey);
    const parsedData = querystring.parse(decryptedStr);

    const status = parsedData.order_status;
    const clientId = parsedData.merchant_param1 as string;
    const planId = parsedData.merchant_param2 as string;
    const appliedCouponId = parsedData.merchant_param3 as string;
    const origin = (parsedData.merchant_param4 as string) || 'http://localhost:3000';

    if (status === 'Success') {
      const client: any = await dynamicDb.Client.findById(clientId).lean();
      const plan: any = await dynamicDb.Plan.findById(planId).lean();

      if (client && plan) {
        const clientProfile = await dynamicDb.ClientProfile.findOne({ clientId }).lean();
        const payment = await dynamicDb.Payment.create({
          tenantId: tenantObj._id || tenantObj.id || tenantId,
          clientId,
          planId,
          amount: parseFloat(parsedData.amount as string) || 0,
          couponId: appliedCouponId || null,
          paymentMode: 'ONLINE_CCAVENUE',
          transactionRef: (parsedData.tracking_id as string) || (parsedData.order_id as string),
          status: 'SUCCESS',
          clientCity: clientProfile?.city || client.city || null,
          clientState: clientProfile?.state || client.state || null,
          tenantState: tenantObj?.state || null,
          paymentDate: new Date()
        });

        const existingSub: any = await dynamicDb.Subscription.findOne({
          clientId,
          planId,
          status: 'ACTIVE',
          endDate: { $gt: new Date() }
        }).sort({ endDate: -1 }).lean();

        let startDate = new Date();
        if (existingSub) startDate = new Date(existingSub.endDate);
        const duration = plan.durationMonths || plan.duration || 1;
        const endDate = new Date(startDate.getTime() + duration * 30 * 24 * 60 * 60 * 1000);

        const subscription = await dynamicDb.Subscription.create({
          clientId,
          planId,
          startDate,
          endDate,
          status: 'ACTIVE',
          amountTotal: parseFloat(parsedData.amount as string) || 0
        });

        await dynamicDb.Payment.findByIdAndUpdate(payment._id || payment.id, {
          $set: { subscriptionId: subscription._id }
        });

        await dynamicDb.Client.findByIdAndUpdate(clientId, {
          $set: { status: 'ACTIVE' }
        });

        if (appliedCouponId) {
          await dynamicDb.Coupon.findByIdAndUpdate(appliedCouponId, {
            $inc: { usedCount: 1 }
          });
        }
      }
      return res.redirect(`${origin}/client?payment=success`);
    } else {
      return res.redirect(`${origin}/client?payment=failed`);
    }
  } catch (error: any) {
    console.error('CCAvenue Response Error', error);
    return res.status(500).send('Internal Server Error');
  }
};

export const getPaymentGatewayStatus = async (req: AuthenticatedRequest, res: Response) => {
  try {
    const tenantObj: any = await getResolvedTenant(req.user?.tenantId, req.user?.id);

    if (!tenantObj) {
      return res.status(200).json({
        success: true,
        isConfigured: false,
        activeGateway: 'RAZORPAY',
        message: 'Administrator has not configured a payment gateway. Please contact admin to buy this plan.',
        adminContact: {
          companyName: 'Service Administration',
          email: null,
          mobile: null,
          sebiRegistration: null,
          address: null,
          website: null,
          bankDetails: null
        }
      });
    }

    const activeGateway = (tenantObj.activePaymentGateway || 'RAZORPAY').toUpperCase();
    let isConfigured = false;

    if (activeGateway === 'RAZORPAY') {
      isConfigured = !!(tenantObj.razorpayKeyId && tenantObj.razorpayKeySecret && tenantObj.razorpayKeyId.trim() && tenantObj.razorpayKeySecret.trim());
    } else if (activeGateway === 'CCAVENUE') {
      isConfigured = !!(tenantObj.ccavenueMerchantId && tenantObj.ccavenueAccessCode && tenantObj.ccavenueWorkingKey && tenantObj.ccavenueMerchantId.trim() && tenantObj.ccavenueWorkingKey.trim());
    } else if (activeGateway === 'CASHFREE') {
      isConfigured = !!(tenantObj.cashfreeAppId && tenantObj.cashfreeSecretKey && tenantObj.cashfreeAppId.trim() && tenantObj.cashfreeSecretKey.trim());
    } else if (activeGateway === 'STRIPE') {
      isConfigured = !!(tenantObj.stripePublishableKey && tenantObj.stripeSecretKey && tenantObj.stripePublishableKey.trim() && tenantObj.stripeSecretKey.trim());
    } else {
      isConfigured = false;
    }

    const adminContact = {
      companyName: tenantObj.companyName || 'Service Team',
      email: tenantObj.companyEmail || tenantObj.email || null,
      mobile: tenantObj.mobile || null,
      sebiRegistration: tenantObj.sebiRegistration || null,
      address: tenantObj.address || null,
      website: tenantObj.website || null,
      bankDetails: (tenantObj.bankAccountNo && tenantObj.bankIfsc) ? {
        bankAccountName: tenantObj.bankAccountName || tenantObj.companyName,
        bankAccountNo: tenantObj.bankAccountNo,
        bankAccountType: tenantObj.bankAccountType || 'Current',
        bankIfsc: tenantObj.bankIfsc,
        bankName: tenantObj.bankName,
        bankBranch: tenantObj.bankBranch
      } : null
    };

    const isGatewayEnabled = Boolean(tenantObj.paymentGatewayEnabled !== false && isConfigured);
    const isUpiQrEnabled = Boolean(tenantObj.upiQrEnabled && (tenantObj.upiId || tenantObj.upiQrImageUrl));

    const upiQr = {
      enabled: isUpiQrEnabled,
      upiId: tenantObj.upiId || null,
      payeeName: tenantObj.upiPayeeName || tenantObj.companyName || null,
      qrImageUrl: tenantObj.upiQrImageUrl || null,
      instructions: tenantObj.upiInstructions || null
    };

    return res.status(200).json({
      success: true,
      isConfigured: isGatewayEnabled,
      activeGateway,
      paymentGatewayEnabled: tenantObj.paymentGatewayEnabled !== false,
      gateway: {
        enabled: isGatewayEnabled,
        activeGateway,
        isConfigured
      },
      upiQr,
      adminContact,
      message: isGatewayEnabled
        ? `Payment gateway (${activeGateway}) is ready.`
        : (isUpiQrEnabled
          ? 'Payment gateway is disabled. Please pay using QR / UPI.'
          : `Payment methods are currently offline. Please contact administrator to purchase this plan.`)
    });
  } catch (error: any) {
    console.error('Payment gateway status error:', error);
    return res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * PUT /api/v1/client/telegram
 * Allows a client to update their own Telegram trade alert preferences, Chat ID, and Telegram username.
 */
export const updateClientTelegramPreferences = async (req: AuthenticatedRequest, res: Response) => {
  try {
    const userId = req.user?.id;
    const client: any = await dynamicDb.Client.findOne({ userId }) || await dynamicDb.Client.findById(userId);
    if (!client) {
      return res.status(404).json({ success: false, message: 'Client profile not found.' });
    }

    const { isTelegramTradeEnabled, telegramChatId, telegramUsername } = req.body;

    const tenantObj: any = await getResolvedTenant(req.user?.tenantId, req.user?.id);
    const telegramJoinRule = tenantObj?.telegramJoinRule || 'ACTIVE_PLAN_ONLY';

    // If client is attempting to link or enable Telegram alerts, enforce requirements
    if (telegramChatId && telegramChatId.trim()) {
      const now = new Date();
      const activeSub = await dynamicDb.Subscription.findOne({
        $or: [{ clientId: client._id }, { clientId: client.userId }, { clientId: userId }],
        status: 'ACTIVE',
        endDate: { $gte: now }
      }).lean();

      if (!activeSub) {
        return res.status(400).json({
          success: false,
          message: 'An active paid subscription plan is required to connect Telegram trade alerts.'
        });
      }

      if (telegramJoinRule === 'KYC_AGREEMENT_VERIFIED') {
        const isKraVerified = Boolean(
          client.kraVerified === true ||
          client.kycStatus === 'VERIFIED' ||
          client.kycStatus === 'APPROVED'
        );
        const signedAgreement = await dynamicDb.Agreement.findOne({
          $or: [{ clientId: client._id }, { clientId: client.userId }, { clientId: userId }],
          status: { $in: ['SIGNED', 'ACTIVE'] }
        }).lean();

        if (!isKraVerified || !signedAgreement) {
          return res.status(400).json({
            success: false,
            message: 'Under SEBI regulations, DigiLocker KYC and SEBI Service Agreement must be verified before connecting Telegram trade alerts.'
          });
        }
      }
    }

    const updateFields: any = {};
    if (isTelegramTradeEnabled !== undefined) {
      updateFields.isTelegramTradeEnabled = isTelegramTradeEnabled === true || isTelegramTradeEnabled === 'true';
    }
    if (telegramChatId !== undefined) {
      updateFields.telegramChatId = telegramChatId ? String(telegramChatId).trim() : null;
    }
    if (telegramUsername !== undefined) {
      updateFields.telegramUsername = telegramUsername ? String(telegramUsername).trim().replace(/^@/, '') : null;
    }

    const updated: any = await dynamicDb.Client.findByIdAndUpdate(client._id, { $set: updateFields }, { new: true }).lean();

    return res.status(200).json({
      success: true,
      message: 'Telegram settings updated successfully.',
      data: {
        isTelegramTradeEnabled: updated.isTelegramTradeEnabled,
        telegramChatId: updated.telegramChatId,
        telegramUsername: updated.telegramUsername
      }
    });
  } catch (error: any) {
    console.error('Error updating client telegram preferences:', error);
    return res.status(500).json({ success: false, message: error.message || 'Server error' });
  }
};

/**
 * POST /api/v1/client/telegram/test-ping
 * Sends a live test ping message to the client's linked Telegram chat.
 */
export const testClientTelegramPing = async (req: AuthenticatedRequest, res: Response) => {
  try {
    const userId = req.user?.id;
    const client: any = await dynamicDb.Client.findOne({ userId }) || await dynamicDb.Client.findById(userId);
    if (!client) {
      return res.status(404).json({ success: false, message: 'Client profile not found.' });
    }

    const tenantObj: any = await getResolvedTenant(req.user?.tenantId, req.user?.id);
    const botToken = tenantObj?.telegramBotToken;

    if (!botToken) {
      return res.status(400).json({
        success: false,
        message: 'Telegram Bot is not configured by the administrator yet.'
      });
    }

    const chatId = client.telegramChatId;
    if (!chatId) {
      return res.status(400).json({
        success: false,
        message: 'Your Telegram Chat ID is not linked yet. Please click "Connect Telegram Bot" or enter your Chat ID.'
      });
    }

    const pingMessage = `🔔 <b>Test Notification from ${tenantObj.companyName || 'SEBI Registered Research Analyst'}</b>
━━━━━━━━━━━━━━━━━━━━
✅ <b>Connection Successful!</b>
👋 Hello <b>${client.name}</b>, your Telegram channel is active and verified.

You will receive live trade alerts here whenever a recommendation matching your active plan is dispatched!

🕒 Time: ${new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })}`;

    const sendRes = await sendTelegramMessage({
      botToken,
      chatId,
      text: pingMessage,
      parseMode: 'HTML'
    });

    if (sendRes.success) {
      return res.status(200).json({
        success: true,
        message: 'Test message sent successfully to your Telegram account! Please check your Telegram app.'
      });
    } else {
      return res.status(400).json({
        success: false,
        message: sendRes.error || 'Failed to deliver message to Telegram. Please make sure you have started the bot in Telegram.'
      });
    }
  } catch (error: any) {
    console.error('Error sending client telegram test ping:', error);
    return res.status(500).json({ success: false, message: error.message || 'Error sending test message' });
  }
};



export const getClientFeeSummaryForSelf = async (req: AuthenticatedRequest, res: Response) => {
  try {
    const tenantObj: any = await getResolvedTenant(req.user?.tenantId, req.user?.id);
    const tenantId = tenantObj?._id || tenantObj?.id || req.user?.tenantId;
    const client: any = await dynamicDb.Client.findOne({ userId: req.user!.id }).lean() || await dynamicDb.Client.findById(req.user!.id).lean();
    if (!client) return res.status(404).json({ success: false, message: 'Client not found' });
    const summary = await getClientFyFeeSummary(client._id || client.id, tenantId, dynamicDb);
    return res.json({ success: true, data: summary });
  } catch (err: any) {
    return res.status(500).json({ success: false, message: err.message });
  }
};
