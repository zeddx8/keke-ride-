# Privacy Policy — Keke Ride

**Effective Date:** `[EFFECTIVE_DATE]`  
**Last Updated:** `[LAST_UPDATED_DATE]`  
**Operated by:** **Zeddx Tech Developers** ("Zeddx Tech", "we", "our", or "us")  
**Website:** `https://keke-ride.online`  
**Contact Email:** `[OFFICIAL_SUPPORT_EMAIL]` | **Privacy / DPO Email:** `[OFFICIAL_PRIVACY_EMAIL]`  
**Registered Physical Address:** `[PHYSICAL_OFFICE_ADDRESS, CITY, REGION, GHANA]`  
**Data Protection Commission (DPC) Registration No.:** `[DPC_REGISTRATION_NUMBER]`

---

## 1. Introduction & Regulatory Compliance

Zeddx Tech Developers operates **Keke Ride**, a mobile and web technology platform connecting passengers and parcel senders with independent tricycle ("Keke") drivers across Ghana.

We are committed to protecting your personal data in strict accordance with the **Data Protection Act, 2012 (Act 843)** of the Republic of Ghana and the regulatory guidelines of the **Data Protection Commission (DPC)**, specifically upholding the eight statutory data protection principles:
1. **Accountability**
2. **Lawfulness of processing**
3. **Specification of purpose**
4. **Compatibility of further processing with purpose of collection**
5. **Quality of information**
6. **Openness**
7. **Data security safeguards**
8. **Data subject participation**

By creating an account or using Keke Ride, you acknowledge that you have read and understood this Privacy Policy.

---

## 2. Personal Data We Collect

### A. Account & Profile Information
- **All Users (Passengers & Drivers):** Full name, first and last name, mobile phone number, email address (where provided), hashed password, role (`passenger` or `rider`), preferred language, and optional profile avatar photo.
- **Trusted Safety Contacts (Passengers):** Name and phone number of an optional trusted emergency contact you choose to save for trip-sharing.

### B. Driver Identity & Vehicle Verification Documents (KYC)
To verify driver eligibility and maintain passenger safety, Drivers must provide:
- **Ghana Card** number and photographed image of the Ghana Card.
- **Driver’s Licence** number, photographed image, and expiry date.
- **Vehicle & Regulatory Details:** Tricycle/vehicle plate number, make, model, color, insurance expiry, vehicle papers expiry, and roadworthy certificate expiry.
- **Identity Selfie:** Verification selfie photo where submitted.

### C. Location Information (GPS)
- **Foreground Location:** Precise and approximate GPS coordinates collected while the Keke Ride app is open on screen to detect your pickup location, display nearby Keke drivers, compute road distance/fare estimates, and navigate routes.
- **Driver Online Location:** While a Driver toggles their status to **Online** or is on an active trip, periodic GPS coordinates are sent to our servers so nearby ride requests can be dispatched and passengers can track arrival on the map.
- **Public Live Trip Sharing (Optional):** When a Passenger explicitly generates a Live Trip Share link, recipients of that temporary link can view the trip route and the assigned driver's live coordinates until the trip ends, the link is revoked, or the 12-hour link expires.

### D. Trip, Delivery & Safety Records
- Pickup and drop-off addresses/coordinates, landmark notes, estimated distance, fare, and road route geometry.
- **Package Delivery Details:** Package category, package description, recipient name, recipient phone number, delivery instructions, and 4-digit delivery handover PIN.
- **Ratings, Support & Incident Reports:** Trip star ratings/comments, support messages, safety incident reports, and admin resolution notes.

### E. Payment & Financial Transaction References
- Selected payment method (`cash`, `wallet`, or `mobile_money`), cash payment confirmation timestamps, Keke Wallet balance, wallet transaction logs, and Mobile Money / withdrawal account references (for driver payouts).
- *Note:* We do **not** store raw Mobile Money PINs or full payment card numbers on our servers.

### F. Device & Technical Data
- Firebase Cloud Messaging (FCM) device push tokens (for Drivers to receive incoming trip alerts), authentication tokens (Sanctum), IP addresses, and server error/security logs.

---

## 3. Purpose & Lawful Basis for Processing (Act 843)

We process personal data only for specific, explicit, and lawful purposes:
- **Contract Performance:** Registering your account, matching passengers with nearby drivers, calculating fares, verifying delivery PINs, and facilitating trip completion.
- **Safety & Identity Verification:** Screening driver Ghana Cards, licences, and vehicle roadworthiness; investigating safety incidents; and supporting emergency 112/trusted-contact alerts.
- **Legal & Regulatory Compliance:** Fulfilling statutory obligations under Ghanaian tax, transport, cybersecurity, and data protection laws, and responding to lawful requests from competent Ghanaian authorities.
- **Service Improvement & Fraud Prevention:** Rate-limiting abuse, preventing duplicate or fraudulent accounts, and maintaining audit logs.

---

## 4. How We Share Your Information

We do **not** sell or rent your personal data to third parties. We share data strictly as necessary:
- **Between Trip Participants:** When a driver accepts your trip, the Passenger sees the driver's name, phone number, and live location; the Driver sees the pickup/drop-off locations, landmark note, and (for deliveries) recipient contact details.
- **Third-Party Infrastructure & API Providers:**
  - **Google Maps Platform (Maps, Places, Routes):** Receives coordinates/search queries to render maps, search addresses, and calculate road routes.
  - **Hubtel / SMS Gateway:** Receives phone numbers and OTP verification codes to deliver SMS verification messages.
  - **Firebase Cloud Messaging (Google):** Receives driver device push tokens to deliver incoming ride notifications.
  - **Cloud Hosting (DigitalOcean):** Stores encrypted database records and private verification documents in secure datacenters.
- **Law Enforcement & Regulatory Bodies:** Where required by a valid court order, warrant, subpoena, or lawful directive under Ghanaian law (including the Ghana Police Service, Data Protection Commission, Cyber Security Authority, or courts of competent jurisdiction).

---

## 5. Data Security Safeguards

In line with Section 28 of the Data Protection Act, 2012 (Act 843), Zeddx Tech Developers implements technical and organizational safeguards:
- **Encryption in Transit:** All API, web, and WebSocket (`wss://`) communications are encrypted using TLS/HTTPS.
- **Password & Token Security:** Passwords and 6-digit OTPs are one-way hashed (bcrypt/Hash); share tokens are SHA-256 hashed.
- **Private Document Storage:** Driver Ghana Cards, licences, selfies, and profile avatars are stored on private non-public storage disks and served only via short-lived, cryptographically signed URLs (15-minute expiry).
- **Access Control & Audit Logging:** Administrative access is restricted by role (`super_admin`, `operations`, `support`) and administrative actions are recorded in immutable audit logs.

---

## 6. Data Retention

We retain personal data only as long as necessary for the purposes described above:
- **Active Accounts:** Retained for as long as your account remains active.
- **Driver KYC Documents:** Retained while the driver account is active and for up to `[RETENTION_YEARS, e.g., 5 years]` after deactivation to satisfy safety, fraud-prevention, and regulatory obligations.
- **Trip, Payment & Incident Records:** Retained for `[RETENTION_YEARS, e.g., 6 years]` as required for Ghanaian financial/tax record-keeping, dispute resolution, and safety audits.
- **OTPs & Live Share Tokens:** OTPs expire after 5 minutes; live trip share tokens expire automatically upon trip completion, cancellation, manual revocation, or after 12 hours.

---

## 7. Your Rights Under Ghana's Data Protection Act (Act 843)

As a data subject in Ghana, you have the right to:
1. **Access & Confirmation:** Request confirmation of whether we hold your personal data and obtain a copy of your data (also available in-app via **Account Settings → Export Personal Data**).
2. **Correction / Rectification:** Update or correct inaccurate personal details via **Account Settings → Edit Profile** or by contacting `[OFFICIAL_PRIVACY_EMAIL]`.
3. **Objection & Restriction:** Object to processing on compelling legitimate grounds or disable optional push notifications and location sharing.
4. **Erasure / Account Deletion:** Request deletion of your account and personal data as detailed in Section 8 below.
5. **Complaint to the DPC:** Lodge a complaint with the **Data Protection Commission of Ghana** (`https://dataprotection.org.gh`) if you believe your rights under Act 843 have been infringed.

---

## 8. Account & Data Deletion (In-App & Web)

You may request permanent deletion of your Keke Ride account at any time:

### Option 1: In-App Deletion
1. Open the **Keke Ride** app and tap the **Menu (☰)** icon to open **Account**.
2. Go to **App Settings / Privacy** → **Delete Account Permanently**.
3. Confirm deletion. Your authentication tokens are revoked and eligible personal profile data and avatar images are permanently deleted.

### Option 2: Web Deletion Request
Visit our dedicated Account Deletion page at **`https://keke-ride.online/account-deletion`** or email **`[OFFICIAL_PRIVACY_EMAIL]`** with the subject *"Account Deletion Request — [Your Registered Phone Number]"*.

*Note:* Accounts with an active trip in progress must complete or cancel the trip first. Where statutory retention applies (such as completed financial transactions, tax records, or unresolved safety incidents), minimal transactional records may be retained securely in accordance with Ghanaian law while your profile access is permanently terminated.

---

## 9. Children's Privacy

Keke Ride is intended strictly for individuals aged **18 years and older**. We do not knowingly collect personal data from minors under 18. If we learn that a minor has registered, we will promptly deactivate the account and delete their personal data.

---

## 10. Contact Us

For any privacy questions, data access requests, or complaints:
- **Company:** Zeddx Tech Developers
- **Address:** `[PHYSICAL_OFFICE_ADDRESS, CITY, REGION, GHANA]`
- **Privacy Officer Email:** `[OFFICIAL_PRIVACY_EMAIL]`
- **Support Email:** `[OFFICIAL_SUPPORT_EMAIL]`
- **Support Phone:** `[OFFICIAL_SUPPORT_PHONE]`
