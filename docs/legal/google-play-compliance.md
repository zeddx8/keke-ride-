# Google Play Store Compliance Documentation — Keke Ride

**Developer / Company:** Zeddx Tech Developers  
**App Name:** Keke Ride (`com.kekeride.app`)  
**Privacy Policy URL:** `https://keke-ride.online/privacy-policy`  
**Terms of Service URL:** `https://keke-ride.online/terms`  
**Account Deletion URL:** `https://keke-ride.online/account-deletion`  
**Contact Email:** `[OFFICIAL_SUPPORT_EMAIL]`

---

## 1. Google Play Data Safety Form Answers

Use these exact answers when filling out **App content → Data safety** in Google Play Console:

### Overview Questions
- **Does your app collect or share any of the required user data types?** → **Yes**
- **Is all of the user data collected by your app encrypted in transit?** → **Yes** *(All API traffic uses `https://api.keke-ride.online` and WebSockets use `wss://reverb.keke-ride.online` over TLS.)*
- **Do you provide a way for users to request that their data is deleted?** → **Yes** *(Both in-app via Account → Delete Account and via web URL `https://keke-ride.online/account-deletion`.)*

### Data Types Collected (Exact Codebase Mapping)

| Category | Data Type | Collected? | Shared? | Ephemeral? | Required or Optional? | Purpose |
| :--- | :--- | :---: | :---: | :---: | :--- | :--- |
| **Location** | **Approximate location** | Yes | Yes *(with trip participant / live share link)* | No *(stored for trip pickup/dropoff & driver dispatch)* | Required *(for core ride/delivery matching)* | App functionality, Fraud prevention & security |
| **Location** | **Precise location** | Yes | Yes *(assigned rider/passenger during active trip)* | No | Required *(for pickup pin, route calculation & tracking)* | App functionality, Fraud prevention & security |
| **Personal info** | **Name** | Yes | Yes *(passenger sees driver name; driver sees recipient name on delivery)* | No | Required | App functionality, Account management |
| **Personal info** | **Email address** | Yes | No | No | Optional | Account management |
| **Personal info** | **Phone number** | Yes | Yes *(assigned driver/passenger & recipient phone)* | No | Required | App functionality, Account management, Fraud prevention & security |
| **Personal info** | **User IDs** | Yes | No | No | Required | App functionality, Account management |
| **Personal info** | **Address** *(Saved places / pickup & dropoff labels)* | Yes | Yes *(between trip participants)* | No | Required *(for trip booking)* | App functionality |
| **Personal info** | **Other personal info** *(Driver Ghana Card number, Driver's Licence number, Vehicle plate)* | Yes | No *(Admin KYC review only)* | No | Required *(for Drivers only)* | Fraud prevention, security, and compliance |
| **Financial info** | **Purchase history / Payment info** *(Trip fares, payment method, wallet transaction logs)* | Yes | No | No | Required *(for paid trips)* | App functionality |
| **Photos and videos** | **Photos** *(Profile avatar, Driver's Licence image, Ghana Card image, Identity selfie)* | Yes | No *(Admin KYC review only)* | No | Optional *(Avatar)* / Required *(Drivers KYC)* | App functionality, Account management, Fraud prevention & security |
| **Messages** | **Other in-app messages** *(Support messages, trip incident reports, landmark/delivery notes)* | Yes | Yes *(landmark/delivery notes shared with assigned Driver)* | No | Optional | App functionality |
| **App activity** | **App interactions / User-generated content** *(Trip ratings & comments)* | Yes | No *(aggregated driver rating average)* | No | Optional | App functionality |
| **Device or other IDs** | **Device or other IDs** *(Firebase Cloud Messaging push token for Drivers)* | Yes | Yes *(sent to Google Firebase for push delivery)* | No | Optional *(Drivers)* | App functionality |

> [!NOTE]
> **Third-Party Sharing Note:** Google Play defines sending data to third-party APIs (like Google Maps Routes/Places or Hubtel SMS) for core app functionality as "service provider" processing rather than third-party "sharing" when strictly used to deliver the app's service—however, sharing pickup/dropoff/live location with another user (Driver, Passenger, or Live Trip Share recipient) **does** count as sharing in Play Console, which is accurately reflected above.

---

## 2. Location Permissions Justification (Prominent Disclosure & Play Console)

### Permissions Declared in `AndroidManifest.xml`
- `android.permission.ACCESS_FINE_LOCATION`
- `android.permission.ACCESS_COARSE_LOCATION`

### Prominent In-App Disclosure Copy (Already Active in `LocationDisclosureModal.tsx`)
> *"Keke Ride collects location data to enable trip dispatch, precise driver arrival tracking, and fair route calculations. When you are on an active trip, location coordinates may be collected to ensure your safety and compute accurate travel distance."*

### Google Play Console Review Justification Text
> **Foreground Location (`ACCESS_FINE_LOCATION` / `ACCESS_COARSE_LOCATION`):**  
> Keke Ride is a ride-hailing and local parcel delivery app. Passengers use foreground location to automatically set their pickup pin on the map, search nearby destinations, and receive accurate road-route fare quotes. Drivers use location while online and during active trips to receive nearby trip requests, display live arrival progress to the passenger, and navigate to pickup and drop-off points.

*(Note: If you later add `ACCESS_BACKGROUND_LOCATION` / `FOREGROUND_SERVICE_LOCATION` for locked-screen driver tracking, you will also submit a short screen-recording video in Play Console showing the Prominent Disclosure dialog -> Permission prompt -> Live trip tracking in action.)*

---

## 3. Content Rating & Safety Guidelines Summary

### Age & Target Audience
- **Minimum Age:** **18+** (`Adults only`). Keke Ride involves real-world passenger transportation, financial transactions, and driver KYC verification (Ghana Card & Driver’s Licence).
- **Google Play Content Rating Questionnaire:**
  - Violence / Sexual Content / Profanity / Gambling: **No**
  - User-to-User Interaction: **Yes** *(Passengers and Drivers exchange phone contact/trip notes and submit trip ratings/incident reports)*
  - Shares User Location with Other Users: **Yes** *(Live trip tracking & optional Live Trip Share links)*
  - Digital Purchases / Financial Transactions: **Yes** *(Ride fares paid in Cash, Wallet, or Mobile Money)*
  - Expected IARC Rating: **Rated for 3+ / Everyone** (with **18+** eligibility enforced in Terms of Service and Target Audience set to **18+** in Play Console so the "Not designed for children" badge applies cleanly).

### Rider & Driver Safety Policy Highlights
1. **100% Driver KYC Screening:** Every Keke driver must pass manual Admin verification of their **Ghana Card**, **Driver’s Licence**, and **Vehicle Plate Number** before they can go online.
2. **4-Digit Trip & Delivery PINs:** Rides and package deliveries use 4-digit verification PINs to prevent wrong-passenger pickups and unverified parcel drop-offs.
3. **Live Trip Sharing & Trusted Contacts:** Passengers can share a temporary encrypted live-tracking link (`12-hour` auto-expiry, auto-revoked on trip completion) and send SMS trip snapshots to a saved Trusted Contact.
4. **One-Tap Emergency Dialer (`112`):** Integrated directly into active trip safety controls.
5. **Incident Reporting & Admin Audit Trail:** Both Passengers and Drivers can report safety incidents directly from active trips or history; Operations/Support Admins track SLA response times, add internal investigation notes, and suspend offending accounts immediately.
