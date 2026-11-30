# 📋 Complete SEBI KYC & Client Onboarding API Documentation

> **Platform:** Research Analyst Governance & Compliance Platform (RAGCP)  
> **Target Scope:** New User / Client Onboarding, DigiLocker KYC, CAMS KRA, Video KYC (V-CIP/IPV), Agreement eSign, Risk Profiling & Admin Verification.

---

## 📌 Executive Summary & Lifecycle Architecture

SEBI (Research Analysts) Regulations ke mutabik kisi bhi naye investor/client ko research services provide karne se pehle **Complete KYC & Onboarding** anivarya (mandatory) hai. 

Is platform me client onboarding **9 Sequential Stages** me divided hai:

```mermaid
flowchart TD
    A["1. Client Registration & Login"] --> B["2. Client Profile Setup"]
    B --> C["3. DigiLocker KYC (Digio SDK)"]
    C --> D{"KRA Status Check"}
    D -->|"Direct KRA"| E["4. CAMS KRA Record Fetch"]
    D -->|"Manual Documents"| F["5. Client Document Uploads"]
    E --> G["6. Video KYC / IPV (V-CIP)"]
    F --> G
    G --> H["7. SEBI Service Agreement eSign"]
    H --> I["8. Risk Profiling & SEBI Consent"]
    I --> J["9. Admin Verification & Active Client"]
```

---

## 📑 Complete KYC API Catalog (Quick Reference)

| # | Stage | Method | Endpoint | Auth | Purpose |
|---|---|---|---|---|---|
| **1** | Registration | `POST` | `/api/v1/client/register` | Public / Admin | Naya client account create karna |
| **2** | Login | `POST` | `/api/v1/auth/login` | Public | Credentials verify karke JWT token lena |
| **3** | Profile Fetch | `GET` | `/api/v1/client/profile` | `Bearer (CLIENT)` | Current KYC & onboarding progress check karna |
| **4** | Profile Update | `PUT` | `/api/v1/client/profile` | `Bearer (CLIENT)` | Personal details aur Risk Profile update karna |
| **5** | DigiLocker Init | `POST` | `/api/v1/client/kyc/initiate-digio` | `Bearer (CLIENT)` | Digio DigiLocker session initiate karna |
| **6** | DigiLocker Status | `POST` | `/api/v1/client/kyc/status` | `Bearer (CLIENT)` | DigiLocker callback data & verified PAN/Aadhaar save karna |
| **7** | KRA Verify | `POST` | `/api/v1/client/kyc/verify` | `Bearer (CLIENT)` | KRA database check & verification verify karna |
| **8** | CAMS KRA Fetch | `POST` | `/api/v1/client/cams-kra/fetch-pan` | `Bearer (CLIENT)` | CAMS KRA API se live PAN/Aadhaar status fetch karna |
| **9** | Document Upload | `POST` | `/api/v1/client/documents` | `Bearer (CLIENT)` | Manual PAN, Aadhaar, Cheque proof upload karna |
| **10**| Video KYC Session | `POST` | `/api/v1/video-kyc/create-session` | `Bearer (ANY)` | Live Video KYC / IPV meeting link & session create karna |
| **11**| Video KYC Details | `GET` | `/api/v1/video-kyc/session/:sessionId` | Public / Token | Video KYC session status, client details & consent lena |
| **12**| Video KYC OTP | `POST` | `/api/v1/video-kyc/verify-otp` | Public / Token | 4-Digit Live OTP verify karna |
| **13**| Video KYC Upload | `POST` | `/api/v1/video-kyc/upload/:sessionId` | Public / Token | Live Video recording, PAN photo & Face photo upload karna |
| **14**| Agreement Init | `POST` | `/api/v1/client/agreement/initiate` | `Bearer (CLIENT)` | Digio eSign agreement session initiate karna |
| **15**| Agreement eSign | `POST` | `/api/v1/client/esign` | `Bearer (CLIENT)` | Service agreement sign karna & PDF generate karna |
| **16**| Consent Submit | `POST` | `/api/v1/client/consent` | `Bearer (CLIENT)` | Terms & Conditions aur SEBI risk disclosures accept karna |
| **17**| Admin Review Video | `POST` | `/api/v1/video-kyc/review/:sessionId` | `Bearer (ADMIN)` | Admin dwara Video KYC Approve ya Reject karna |
| **18**| Admin Reset KYC | `POST` | `/api/v1/admin/clients/reset-kyc` | `Bearer (ADMIN)` | Galat KYC ko reject karke re-KYC allow karna |

---

## 🛠️ Detailed API Specifications

---

### STAGE 1: Client Registration & Authentication

#### 1.1 Client Registration
Naye client ka account create karta hai (`User` + `Client` + `ClientProfile` records banata hai).

* **Method:** `POST`
* **Endpoint:** `http://localhost:5000/api/v1/client/register`
* **Auth Required:** No (Public endpoint ya Admin dwara callable)
* **Headers:**
  ```http
  Content-Type: application/json
  x-tenant-id: <TENANT_ID>
  ```
* **Request Body:**
  ```json
  {
    "name": "Rahul Sharma",
    "email": "rahul.sharma@example.com",
    "mobile": "9876543210",
    "password": "Password@123",
    "pan": "ABCDE1234F",
    "aadhaar": "987654321012",
    "category": "INDIVIDUAL",
    "occupation": "SALARIED",
    "addressLine1": "Flat 402, Sunshine Heights",
    "city": "Mumbai",
    "state": "Maharashtra",
    "zipCode": "400001"
  }
  ```
* **Success Response (`201 Created`):**
  ```json
  {
    "success": true,
    "message": "Client registered successfully. Please complete KYC and Agreement.",
    "client": {
      "id": "6747209a8f4c...",
      "name": "Rahul Sharma",
      "email": "rahul.sharma@example.com",
      "mobile": "9876543210",
      "pan": "ABCDE1234F",
      "status": "ACTIVE",
      "kycStatus": "PENDING",
      "kraVerified": false,
      "agreementSigned": false
    },
    "token": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9..."
  }
  ```
* **DB Changes:**
  - `User`: Creates user with `role: CLIENT`.
  - `Client`: Creates client with `kycStatus: 'PENDING'`, `kraVerified: false`, `agreementSigned: false`.
  - `ClientProfile`: Initializes blank profile.

---

#### 1.2 Client Login
Client portal me access karne ke liye JWT Authentication token generate karta hai.

* **Method:** `POST`
* **Endpoint:** `http://localhost:5000/api/v1/auth/login`
* **Auth Required:** No
* **Headers:**
  ```http
  Content-Type: application/json
  ```
* **Request Body:**
  ```json
  {
    "username": "rahul.sharma@example.com",
    "password": "Password@123"
  }
  ```
* **Success Response (`200 OK`):**
  ```json
  {
    "success": true,
    "token": "eyJhbGciOiJIUzI1NiIsInR5cCI6...",
    "user": {
      "id": "6747209a8f4c...",
      "firstName": "Rahul",
      "lastName": "Sharma",
      "email": "rahul.sharma@example.com",
      "role": "CLIENT"
    }
  }
  ```

---

### STAGE 2: Client Profile & Status Verification

#### 2.1 Get Client Profile & KYC Progress
Frontend onboarding wizard is API se check karta hai ki user ka kaun sa step bacha hai.

* **Method:** `GET`
* **Endpoint:** `http://localhost:5000/api/v1/client/profile`
* **Auth Required:** Yes (`Bearer <TOKEN>`, Role: `CLIENT`)
* **Headers:**
  ```http
  Authorization: Bearer <TOKEN>
  ```
* **Success Response (`200 OK`):**
  ```json
  {
    "success": true,
    "client": {
      "_id": "6747209a8f4c...",
      "name": "Rahul Sharma",
      "pan": "ABCDE1234F",
      "panName": "RAHUL SHARMA",
      "aadhaar": "XXXXXXXX1012",
      "kycStatus": "PENDING",
      "kraVerified": false,
      "kraStatus": null,
      "videoKycStatus": "PENDING",
      "agreementSigned": false,
      "profile": {
        "riskProfile": "MODERATE",
        "netWorth": 2500000,
        "investmentLimit": 500000,
        "isDigiLockerLocked": false
      },
      "documents": [],
      "agreements": []
    }
  }
  ```

---

#### 2.2 Update Client Profile & Risk Profile
User ki personal details, annual income, net worth aur investment horizon update karta hai.

* **Method:** `PUT`
* **Endpoint:** `http://localhost:5000/api/v1/client/profile`
* **Auth Required:** Yes (`Bearer <TOKEN>`, Role: `CLIENT`)
* **Headers:**
  ```http
  Content-Type: application/json
  Authorization: Bearer <TOKEN>
  ```
* **Request Body:**
  ```json
  {
    "fatherName": "Ramesh Sharma",
    "dob": "1992-08-15",
    "gender": "MALE",
    "addressLine1": "Flat 402, Sunshine Heights",
    "city": "Mumbai",
    "state": "Maharashtra",
    "zipCode": "400001",
    "riskProfile": "GROWTH",
    "netWorth": 3500000,
    "investmentLimit": 1000000,
    "investmentPeriod": 12
  }
  ```
* **Success Response (`200 OK`):**
  ```json
  {
    "success": true,
    "message": "Profile updated successfully."
  }
  ```

---

### STAGE 3: DigiLocker KYC Integration (Digio)

#### 3.1 Initiate DigiLocker KYC
Digio gateway par request bhej kar client ke liye secure DigiLocker KYC session create karta hai.

* **Method:** `POST`
* **Endpoint:** `http://localhost:5000/api/v1/client/kyc/initiate-digio`
* **Alternate Endpoint:** `POST /api/v1/client/kyc/initiate`
* **Auth Required:** Yes (`Bearer <TOKEN>`, Role: `CLIENT`)
* **Headers:**
  ```http
  Authorization: Bearer <TOKEN>
  ```
* **Success Response (`200 OK`):**
  ```json
  {
    "success": true,
    "message": "Digio KYC initiated successfully.",
    "kycId": "KID261128123456789",
    "customerIdentifier": "rahul.sharma@example.com",
    "environment": "PRODUCTION",
    "gatewayUrl": "https://ext.digio.in/#/gateway/login/KID261128123456789/..."
  }
  ```
* **Process:** Client ke browser me Digio popup open hota hai jahan user apna Aadhaar/DigiLocker login karta hai aur OTP authenticate karta hai.

---

#### 3.2 Update DigiLocker KYC Status (Webhook / Callback)
DigiLocker session complete hone ke baad frontend ya Digio webhook se callback data receive karta hai aur verified details ko DB me **Lock** kar deta hai.

* **Method:** `POST`
* **Endpoint:** `http://localhost:5000/api/v1/client/kyc/status`
* **Alternate Endpoint:** `POST /api/v1/client/kyc-agreement/status`
* **Auth Required:** Yes (`Bearer <TOKEN>`, Role: `CLIENT`)
* **Headers:**
  ```http
  Content-Type: application/json
  Authorization: Bearer <TOKEN>
  ```
* **Request Body:**
  ```json
  {
    "type": "KYC",
    "status": "COMPLETED",
    "kycId": "KID261128123456789",
    "digioKycId": "KID261128123456789",
    "digioResponse": {
      "id": "KID261128123456789",
      "status": "success",
      "customer_identifier": "rahul.sharma@example.com",
      "actions": [
        {
          "type": "DIGILOCKER",
          "status": "completed",
          "details": {
            "pan": {
              "id_number": "ABCDE1234F",
              "name": "RAHUL SHARMA"
            },
            "aadhaar": {
              "id_number": "XXXXXXXX1012",
              "name": "RAHUL SHARMA",
              "dob": "15-08-1992",
              "gender": "M",
              "address": "Flat 402 Sunshine Heights Mumbai 400001"
            }
          }
        }
      ]
    }
  }
  ```
* **Success Response (`200 OK`):**
  ```json
  {
    "success": true,
    "message": "KYC status updated successfully.",
    "client": {
      "id": "6747209a8f4c...",
      "name": "RAHUL SHARMA",
      "pan": "ABCDE1234F",
      "panName": "RAHUL SHARMA",
      "aadhaar": "XXXXXXXX1012",
      "kycStatus": "VERIFIED",
      "status": "AGREEMENT_PENDING"
    }
  }
  ```
* **DB Changes:**
  - `Client.pan` = Verified PAN number.
  - `Client.panName` = Name on PAN.
  - `Client.aadhaar` = Masked Aadhaar.
  - `Client.kycStatus` = `'VERIFIED'`.
  - `Client.status` = `'AGREEMENT_PENDING'`.
  - `ClientProfile.isDigiLockerLocked` = `true` (Preventing client from manually modifying verified identity).

---

### STAGE 4: KRA Database Verification (CAMS KRA)

#### 4.1 Fetch & Verify PAN via CAMS KRA
Directly checks if the investor is already registered in SEBI KRA (CVL, NDML, DOTEX, CAMS KRA, Karvy).

* **Method:** `POST`
* **Endpoint:** `http://localhost:5000/api/v1/client/cams-kra/fetch-pan`
* **Auth Required:** Yes (`Bearer <TOKEN>`, Role: `CLIENT`)
* **Headers:**
  ```http
  Content-Type: application/json
  Authorization: Bearer <TOKEN>
  ```
* **Request Body:**
  ```json
  {
    "pan": "ABCDE1234F",
    "dob": "1992-08-15"
  }
  ```
* **Success Response (`200 OK`):**
  ```json
  {
    "success": true,
    "message": "PAN verified successfully via CAMS KRA.",
    "data": {
      "pan": "ABCDE1234F",
      "name": "RAHUL SHARMA",
      "kraStatus": "KYC_VERIFIED",
      "agency": "CAMS",
      "panStatus": "EXISTING_VALID",
      "pdfUrl": "/uploads/kyc/cams_kra_ABCDE1234F.pdf"
    }
  }
  ```
* **DB Changes:**
  - `Client.kraVerified` = `true`
  - `Client.kraStatus` = `'KYC_VERIFIED'`
  - `Client.camsKraData` = Complete raw payload from KRA.

---

#### 4.2 Verify KRA Status (Manual / Dual Verify)
* **Method:** `POST`
* **Endpoint:** `http://localhost:5000/api/v1/client/kyc/verify`
* **Auth Required:** Yes (`Bearer <TOKEN>`, Role: `CLIENT`)
* **Request Body:**
  ```json
  {
    "pan": "ABCDE1234F",
    "aadhaar": "XXXXXXXX1012",
    "statusInput": "KYC_VERIFIED"
  }
  ```
* **Success Response (`200 OK`):**
  ```json
  {
    "success": true,
    "message": "KRA KYC verification recorded."
  }
  ```

---

### STAGE 5: Manual Document Upload (Fallback / Proofs)

#### 5.1 Upload Client KYC Documents
Agar automated DigiLocker/KRA me koi document pending ho, toh user yahan scan copy upload karta hai.

* **Method:** `POST`
* **Endpoint:** `http://localhost:5000/api/v1/client/documents`
* **Auth Required:** Yes (`Bearer <TOKEN>`, Role: `CLIENT`)
* **Headers:**
  ```http
  Content-Type: multipart/form-data
  Authorization: Bearer <TOKEN>
  ```
* **Form-Data Fields:**
  - `file`: `[Binary PDF / JPG / PNG File]` (Max 10MB)
  - `documentType`: `'PAN'` | `'AADHAAR'` | `'ADDRESS_PROOF'` | `'CANCELLED_CHEQUE'` | `'INCOME_PROOF'`
* **Success Response (`201 Created`):**
  ```json
  {
    "success": true,
    "message": "Document uploaded successfully.",
    "document": {
      "id": "67472301...",
      "clientId": "6747209a...",
      "docType": "PAN",
      "fileUrl": "/uploads/documents/17921345678_PAN.pdf",
      "fileName": "PAN_Card.pdf",
      "status": "VERIFIED"
    }
  }
  ```

---

### STAGE 6: Video KYC & In-Person Verification (IPV / V-CIP)

SEBI guidelines require In-Person Verification (IPV) for high-risk, non-KRA verified, or newly onboarded clients.

#### 6.1 Create Video KYC Session
Session link generate karta hai jo client ko SMS/Email par bheja jata hai.

* **Method:** `POST`
* **Endpoint:** `http://localhost:5000/api/v1/video-kyc/create-session`
* **Auth Required:** Yes (`Bearer <TOKEN>`)
* **Headers:**
  ```http
  Content-Type: application/json
  Authorization: Bearer <TOKEN>
  ```
* **Request Body:**
  ```json
  {
    "clientId": "6747209a8f4c...",
    "scheduleType": "INSTANT",
    "customConsentText": "I, {{clientName}}, confirm that I am subscribing to Research Advisory and my PAN is {{pan}}."
  }
  ```
* **Success Response (`201 Created`):**
  ```json
  {
    "success": true,
    "sessionId": "VKYC-MV7R3JP0-576",
    "videoKycUrl": "http://localhost:3000/video-kyc/VKYC-MV7R3JP0-576",
    "otpCode": "8492",
    "expiresAt": "2026-11-29T16:25:00.000Z"
  }
  ```

---

#### 6.2 Get Video KYC Session Details
Client ke video call screen load hote waqt details fetch karta hai.

* **Method:** `GET`
* **Endpoint:** `http://localhost:5000/api/v1/video-kyc/session/:sessionId`
* **Auth Required:** No (Direct sessionId token access)
* **Success Response (`200 OK`):**
  ```json
  {
    "success": true,
    "session": {
      "sessionId": "VKYC-MV7R3JP0-576",
      "status": "REQUESTED",
      "scheduleType": "INSTANT",
      "consentText": "I, RAHUL SHARMA, confirm that I am subscribing...",
      "clientName": "RAHUL SHARMA",
      "pan": "ABCDE1234F"
    }
  }
  ```

---

#### 6.3 Verify Live 4-Digit OTP
Camera start hone se pehle live OTP enter karke spoofing prevent karta hai.

* **Method:** `POST`
* **Endpoint:** `http://localhost:5000/api/v1/video-kyc/verify-otp`
* **Auth Required:** No
* **Request Body:**
  ```json
  {
    "sessionId": "VKYC-MV7R3JP0-576",
    "otpCode": "8492"
  }
  ```
* **Success Response (`200 OK`):**
  ```json
  {
    "success": true,
    "message": "OTP verified successfully. You can now start the video recording."
  }
  ```

---

#### 6.4 Upload Video KYC Recording & Snapshots
Live video recording (WebM), Physical PAN snapshot aur Live Face snapshot upload karta hai.

* **Method:** `POST`
* **Endpoint:** `http://localhost:5000/api/v1/video-kyc/upload/:sessionId`
* **Auth Required:** No (SessionId validated)
* **Headers:**
  ```http
  Content-Type: multipart/form-data
  ```
* **Form-Data Fields:**
  - `recording`: `[Binary WebM Video File]`
  - `durationSeconds`: `22`
  - `panSnapshot`: `data:image/jpeg;base64,...` (Live captured photo of physical PAN card)
  - `clientFaceSnapshot`: `data:image/jpeg;base64,...` (Live captured photo of user)
  - `geoData`: `{"latitude": 19.0760, "longitude": 72.8777, "city": "Mumbai", "ip": "103.21.xxx.xxx"}`
* **Success Response (`200 OK`):**
  ```json
  {
    "success": true,
    "message": "Video KYC recording and snapshots uploaded successfully.",
    "status": "COMPLETED",
    "videoUrl": "/uploads/video-kyc/VKYC-MV7R3JP0-576_compressed.webm",
    "panSnapshotUrl": "/uploads/video-kyc/VKYC-MV7R3JP0-576_pan_1791960732640.jpg",
    "clientFaceSnapshotUrl": "/uploads/video-kyc/VKYC-MV7R3JP0-576_face_1791960732647.jpg"
  }
  ```
* **DB Changes:**
  - `VideoKycSession.status` = `'COMPLETED'`.
  - `Client.videoKycStatus` = `'IN_PROGRESS'`.

---

#### 6.5 Admin Review & Approval of Video KYC
Compliance officer / Admin video aur live photo verify karke session Approve karta hai.

* **Method:** `POST`
* **Endpoint:** `http://localhost:5000/api/v1/video-kyc/review/:sessionId`
* **Auth Required:** Yes (`Bearer <TOKEN>`, Role: `ADMIN` / `COMPLIANCE_OFFICER`)
* **Headers:**
  ```http
  Content-Type: application/json
  Authorization: Bearer <TOKEN>
  ```
* **Request Body:**
  ```json
  {
    "status": "APPROVED",
    "adminNotes": "Physical PAN card and live face matched with DigiLocker records."
  }
  ```
* **Success Response (`200 OK`):**
  ```json
  {
    "success": true,
    "message": "Video KYC session approved successfully.",
    "clientVideoKycStatus": "APPROVED"
  }
  ```
* **DB Changes:**
  - `VideoKycSession.status` = `'APPROVED'`.
  - `Client.videoKycStatus` = `'APPROVED'`.

---

### STAGE 7: Service Agreement & Digital eSign

SEBI Research Analyst Regulations mandate that every client must sign a formal Service Agreement before receiving research recommendations.

#### 7.1 Initiate Agreement eSign (Digio)
Digio eSign gateway session initiate karta hai.

* **Method:** `POST`
* **Endpoint:** `http://localhost:5000/api/v1/client/agreement/initiate`
* **Auth Required:** Yes (`Bearer <TOKEN>`, Role: `CLIENT`)
* **Headers:**
  ```http
  Authorization: Bearer <TOKEN>
  ```
* **Success Response (`200 OK`):**
  ```json
  {
    "success": true,
    "message": "Agreement eSign session initiated.",
    "documentId": "DID261128987654321",
    "customerIdentifier": "rahul.sharma@example.com",
    "gatewayUrl": "https://ext.digio.in/#/gateway/login/DID261128987654321/..."
  }
  ```

---

#### 7.2 Digital Sign Agreement & Generate PDF
Service Agreement par signature apply karta hai aur official signed PDF generate karta hai.

* **Method:** `POST`
* **Endpoint:** `http://localhost:5000/api/v1/client/esign`
* **Auth Required:** Yes (`Bearer <TOKEN>`, Role: `CLIENT`)
* **Headers:**
  ```http
  Content-Type: application/json
  Authorization: Bearer <TOKEN>
  ```
* **Request Body:**
  ```json
  {
    "signatureText": "RAHUL SHARMA",
    "documentId": "DID261128987654321",
    "digioResponse": {
      "status": "success",
      "txn_id": "TXN_12345"
    }
  }
  ```
* **Success Response (`200 OK`):**
  ```json
  {
    "success": true,
    "message": "Agreement signed and recorded successfully.",
    "agreement": {
      "id": "6747250...",
      "agreementUrl": "/uploads/agreements/6747209a8f4c_signed_agreement.pdf",
      "version": "1.0",
      "esignMode": "AADHAAR_ESIGN",
      "status": "SIGNED",
      "signedAt": "2026-11-28T16:30:00.000Z"
    }
  }
  ```
* **DB Changes:**
  - `Agreement`: Creates signed agreement record.
  - `Client.agreementSigned` = `true`.
  - `Client.status` = `'ACTIVE'`.
  - Generates legal PDF with digital timestamp and IP tracking in `/uploads/agreements/`.

---

### STAGE 8: Risk Profile & Mandatory SEBI Consent

#### 8.1 Accept Terms & SEBI Risk Consent
Client SEBI mandatory standard risk disclosures, past performance disclaimer aur fee terms accept karta hai.

* **Method:** `POST`
* **Endpoint:** `http://localhost:5000/api/v1/client/consent`
* **Auth Required:** Yes (`Bearer <TOKEN>`, Role: `CLIENT`)
* **Headers:**
  ```http
  Content-Type: application/json
  Authorization: Bearer <TOKEN>
  ```
* **Request Body:**
  ```json
  {
    "consentType": "TERMS_AND_CONDITIONS",
    "version": "2.0",
    "ipAddress": "103.21.xxx.xxx",
    "userAgent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64)"
  }
  ```
* **Success Response (`200 OK`):**
  ```json
  {
    "success": true,
    "message": "Consent recorded with IP timestamp.",
    "consentId": "6747260..."
  }
  ```

---

### STAGE 9: Administrative Management & Audit APIs

#### 9.1 Reset Client KYC (Re-KYC Flow)
Agar kisi client ka wrong PAN/Aadhaar verify ho gaya ho ya fake documents ho, toh Admin unka KYC reset kar sakta hai.

* **Method:** `POST`
* **Endpoint:** `http://localhost:5000/api/v1/admin/clients/reset-kyc`
* **Auth Required:** Yes (`Bearer <TOKEN>`, Role: `ADMIN` / `SUPER_ADMIN`)
* **Headers:**
  ```http
  Content-Type: application/json
  Authorization: Bearer <TOKEN>
  ```
* **Request Body:**
  ```json
  {
    "clientId": "6747209a8f4c...",
    "reason": "Name mismatch between PAN card and Aadhaar card."
  }
  ```
* **Success Response (`200 OK`):**
  ```json
  {
    "success": true,
    "message": "Client KYC and agreement have been reset to PENDING successfully."
  }
  ```
* **DB Changes:**
  - `Client.kycStatus` = `'PENDING'`
  - `Client.kraVerified` = `false`
  - `Client.agreementSigned` = `false`
  - `ClientProfile.isDigiLockerLocked` = `false`

---

#### 9.2 Download CAMS KRA Verified PDF Report
* **Method:** `GET`
* **Endpoint:** `http://localhost:5000/api/v1/admin/cams-kra/pdf/:clientId`
* **Auth Required:** Yes (`Bearer <TOKEN>`, Role: `ADMIN`)
* **Response:** Returns binary PDF stream `Content-Type: application/pdf` of the official CAMS KRA verification certificate.

---

## 🔒 Security & Data Masking Standards

1. **Aadhaar Masking:** Aadhaar number kabhi bhi plain text me database me store nahi hota (`XXXXXXXX1012` format me first 8 digits mask kiye jate hain).
2. **PAN Verification:** Har PAN par unique partial index laga hota hai taaki ek PAN number do alag accounts ke sath bind na ho sake.
3. **Immutability (Locking):** Ek baar DigiLocker se verified hone ke baad `ClientProfile.isDigiLockerLocked = true` ho jata hai, jisse client apna verified name, DOB ya PAN tamper na kar sake.
4. **Audit Trail:** Kisi bhi identity update par `ClientIdentityHistory` collection me log create hota hai jisme purana value, naya value aur modifier user ID record rehti hai.

---

*Document compiled and verified against codebase endpoints in `backend/src/routes/api.ts`, `clientController.ts`, `kycController.ts`, and `videoKycController.ts`.*
