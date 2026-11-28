# Smart Faculty Attendance System

Two Android apps (React Native + TypeScript) sharing one Node.js/Express backend and a MongoDB database.

| Module | Folder | Purpose |
|---|---|---|
| Faculty Attendance App | `faculty-app/` | Face registration, face identification, active liveness, QR scan |
| QR Display App | `qr-display-app/` | Admin login, session control, full-screen QR rotating every 5 s, faculty approvals |
| Backend | `backend/` | REST API, token signing, biometric matching, attendance records |
| Tools | `tools/` | Face-match threshold calibration script |

## Honest status

| Area | State |
|---|---|
| Backend (all APIs in the spec) | Built. **61 automated tests pass** against a MongoDB-compatible server (FerretDB). Not yet run against MongoDB Atlas itself. |
| Both apps | Built, **type-check cleanly, and bundle with Metro** (including both `.tflite` models). Pure logic is unit-tested (faculty app: 25 tests; QR app: timing tests). |
| Android builds / APKs | **Not built here.** This environment has no Android SDK. Build instructions are below. |
| Camera, face recognition, liveness, QR scanning on a real phone | **Not run here.** The code follows the libraries' own documented APIs, but it must be verified on real devices. Use *Camera diagnostics* (below) first. |
| Face-match threshold, spoof detection accuracy | **Not calibrated.** Defaults are conservative placeholders. Calibrate with your own people and phones, and test with printed photos and screen replays, before relying on them. |

Please treat the first phone run as a debugging session, not a finished product. The most likely things to need adjusting are the three calibration constants in `faculty-app/src/config.ts`.

## How a check-in works

1. **Identify**: front camera, ML Kit finds the face, MobileFaceNet makes a 192-d embedding, the backend matches it 1:N against approved faculty (threshold + a margin over the runner-up, so look-alikes are rejected as ambiguous). The backend returns a signed, short-lived *identity ticket*.
2. **Liveness**: the backend issues a random 3-step challenge (blink, turn left/right, look up/down). The phone streams per-frame head angles, eye-open probabilities and an anti-spoof live score. **The backend replays the trace against its secret challenge**, checks timing plausibility, requires the anti-spoof score, and checks the same face is present throughout. Each challenge allows one attempt. Success returns a signed *liveness ticket*.
3. **QR**: the app switches to the rear camera and scans the classroom QR. The backend verifies the signature, the 5-second window (+2 s grace), that the session is active, and the classroom. The QR is not consumed, so many faculty can use the same code.
4. **Attendance**: created server-side with the server clock. Face/liveness/QR flags are set only by the server. The liveness ticket is spent atomically and a unique index on `facultyId + sessionId` prevents duplicates, including from two phones at once.

The phone is never trusted for yes/no results. It supplies evidence; the server decides.

### Check-out (out time)

The same face + liveness + QR process is used for departure, in the same apps:

- In the **QR Display app**, choose *Check-out (departure)* in Session setup. The display is labelled **CHECK-OUT SESSION**. Run it at the end of the day, in addition to (not instead of) the morning check-in session.
- In the **Faculty app**, tap **Check-out**, then identify, pass liveness and scan the check-out QR. Success shows "Check-out Successfully Marked!" with the out time and time on campus.
- Server rules: a check-out QR is refused by *Mark Attendance* and a check-in QR is refused by *Check-out* (`QR_WRONG_SESSION_TYPE`); check-out needs a check-in the same local day (`NO_CHECKIN`, 409); the out time is written onto that day's attendance record; repeating it returns "Check-out Already Marked." and keeps the first time. Simultaneous requests are decided by a unique claim (`CheckOutClaim`, one per faculty per day).
- Limitation: one check-out per faculty per day; leaving and re-entering the same day is not modelled. If the claim is written but the server crashes before the out time is saved, that day's check-out is blocked until an admin removes the `CheckOutClaim` row.

## Repository layout

```
smart-faculty-attendance/
├── backend/            Express API, models, services, tests
│   ├── src/{config,middleware,models,routes,services,utils}
│   ├── scripts/seed-admin.js
│   └── tests/          unit.test.js, api.test.js, phase1.test.js
├── faculty-app/        React Native (TypeScript)
│   ├── assets/models/  face_embedding.tflite, anti_spoof.tflite (+ README)
│   └── src/{api,components,ml,navigation,screens,state,device}
├── qr-display-app/     React Native (TypeScript)
├── tools/calibrate_threshold.py
└── README.md
```

## 1. Backend setup

Requires Node 18+ and MongoDB (Atlas recommended).

```bash
cd backend
npm install
cp .env.example .env
# generate each secret (JWT_SECRET, QR_SIGNING_SECRET, BIOMETRIC_ENC_KEY must all differ):
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Fill `.env` (`MONGODB_URI` = your Atlas string; allow your server's IP in Atlas *Network Access*), then create the first administrator and start:

```bash
ADMIN_PASSWORD='choose-a-strong-password' node scripts/seed-admin.js admin1 "" superadmin
npm start            # or: npm run dev
curl http://localhost:4000/api/health     # expect "database": "connected"
```

**Keep `BIOMETRIC_ENC_KEY` safe and backed up.** If it is lost, every stored face template becomes unreadable and everyone must re-register. Rotating it also requires re-encrypting templates.

Important settings (all in `.env.example`): `QR_TOKEN_TTL_SECONDS` (5), `FACE_MATCH_THRESHOLD`, `FACE_MATCH_MARGIN`, `ANTI_SPOOF_REQUIRED` (leave `true`), retention periods, `TIMEZONE`.

### HTTPS

Production must be HTTPS: the API rejects plain HTTP when `NODE_ENV=production`, and release builds of both apps refuse non-HTTPS URLs. Put the backend behind a TLS-terminating host (Render, Railway, Fly, or Nginx + Let's Encrypt) that sets `X-Forwarded-Proto`.

### Onboarding faculty (admin workflow)

Registration is **not** open to the public. For each faculty member:

1. In the QR Display app: *Add faculty / registration code* → enter ID, name, department → a one-time **registration code** is shown once. Give it to them privately.
2. They register in the faculty app with details that match exactly plus the code, and capture their face.
3. The registration appears under *Faculty approvals*. **Approve only after confirming the person in front of you is that faculty member.** (Without this step, whoever holds the code could enrol their own face under someone else's ID.)

## 2. Pointing the apps at the backend

Edit `API_BASE_URL` in `faculty-app/src/config.ts` and `qr-display-app/src/config.ts`.

- Emulator → computer: `http://10.0.2.2:4000` (debug builds only)
- Physical phone on the same Wi-Fi: `http://<computer-LAN-IP>:4000` (debug builds only)
- Pilot/production: your `https://…` URL (release builds)

## 3. Building and running the apps

Install Android Studio (SDK 36, NDK 27.1.12297006, JDK 17), then for each app:

```bash
cd faculty-app            # and again for qr-display-app
npm install --legacy-peer-deps
npx react-native run-android          # debug build on a connected phone / emulator
```

Use a **physical phone** for the faculty app (it needs real front/rear cameras). Android 8.0+ (minSdk 26).

### Release APKs

Create a signing key once (keep it and its passwords safe; never commit it):

```bash
keytool -genkeypair -v -storetype PKCS12 -keystore sfa-release.keystore -alias sfa -keyalg RSA -keysize 2048 -validity 10000
```

Add the keystore path/passwords to `~/.gradle/gradle.properties` and a `release` signing config in `android/app/build.gradle` (the template currently signs release with the debug key, which is **not** acceptable for distribution). Then:

```bash
cd android && ./gradlew assembleRelease
# APK: android/app/build/outputs/apk/release/app-release.apk
```

Build both apps. They install independently.

## 4. First run on a phone: Camera diagnostics (do this first)

ML Kit's angle signs and the face-box coordinate space vary between phone models. On the faculty app's Welcome screen, **long-press the title for 1.5 s** to open *Camera diagnostics*, then check:

| Action | Expected | If wrong |
|---|---|---|
| Turn head to **your own left** | `yaw` goes **positive** | flip `YAW_SIGN` in `faculty-app/src/config.ts` |
| Look **up** | `pitch` goes **positive** | flip `PITCH_SIGN` |
| Face centred | `box width/frame` ≈ 0.4–0.6, quality "Hold still…" | if the box is horizontally offset, flip `FACE_BOX_IS_MIRRORED` |
| Real face | `live score` high (>0.8) | check lighting; test the anti-spoof model |
| Printed photo / another phone's screen | `live score` low | if it stays high, the anti-spoof model is not good enough for you |
| `analysis fps` | roughly 5–15 | if very low, test on a faster phone |

## 5. Calibrating face matching

`FACE_MATCH_THRESHOLD` (cosine similarity, default 0.6) is a **conservative placeholder**. Too high rejects real faculty in poor light; too low risks look-alikes. Calibrate:

```bash
pip install ai-edge-litert opencv-python-headless numpy pillow
python3 tools/calibrate_threshold.py PHOTO_DIR    # PHOTO_DIR/<person>/<photos>, 20+ people, 5+ photos each
```

It prints same-person vs different-person similarity distributions and thresholds for target false-accept rates. Set `FACE_MATCH_THRESHOLD` in the backend `.env` accordingly. Use photos from the phones and lighting you will actually use. `--selftest` checks the script on synthetic data only.

## 6. Testing

### Automated

```bash
cd backend
npm test        # unit tests; API tests are SKIPPED if no database is reachable
```

For the full API suite, run a real MongoDB-compatible server and **fail loudly if it is missing**:

```bash
REQUIRE_DB=1 MONGODB_TEST_URI=mongodb://127.0.0.1:27017 npm test
```

(`DISABLE_TTL_INDEXES=true` exists only for test stand-ins that lack TTL indexes, e.g. FerretDB 1.x; never set it on Atlas.)

```bash
cd faculty-app && npx jest        # ML helpers, liveness recorder, parity with backend
cd qr-display-app && npx jest     # QR timing
```

The faculty-app tests include a **400-case parity check** that the on-phone liveness recorder accepts exactly what the backend accepts.

### Spec scenarios

| # | Scenario | Backend test | On a real phone |
|---|---|---|---|
| 1 | New faculty registration | ✅ | register + 5-angle capture |
| 2 | Duplicate registration | ✅ | register the same ID again |
| 3 | Registered faculty identified | ✅ (synthetic faces) | **real faces: required** |
| 4 | Unregistered rejected | ✅ | have an unregistered colleague try |
| 5 | Liveness success | ✅ (simulated trace) | complete the challenge |
| 6 | Liveness failure | ✅ | do the wrong action / stay still |
| 7 | Photo spoof | ✅ (simulated low score) | **hold a printed photo: required** |
| 8 | Video replay | ✅ (replayed trace fails new random challenge) | **play a recorded video: required** |
| 9 | Valid QR | ✅ | scan the display |
| 10 | Expired QR | ✅ | photograph the QR, scan it 10 s later |
| 11 | Reused QR | ✅ | scan twice |
| 12 | Several faculty, same QR | ✅ | two people scan together |
| 13 | Same faculty, two phones | ✅ (concurrent: exactly one record) | try on two phones |
| 14 | Duplicate rejected | ✅ (also DB index) | |
| 15 | Ended session | ✅ | end session, then scan |
| 16 | Internet loss | n/a | airplane mode mid-flow: apps show a retryable message |
| 17 | Camera permission denied | n/a | deny permission: screen offers *Open Settings* |

"Simulated" means the backend test feeds synthetic data; it proves the server logic, **not** the real models. Rows marked "required" must be checked on real devices.

### Postman / curl quick check

```bash
BASE=http://localhost:4000
TOKEN=$(curl -s $BASE/api/admin/login -H 'Content-Type: application/json' \
  -d '{"username":"admin1","password":"<password>"}' | node -pe "JSON.parse(require('fs').readFileSync(0)).token")
curl -s $BASE/api/admin/faculty/pending -H "Authorization: Bearer $TOKEN"
```

## 7. API summary

Faculty: `POST /api/faculty/register`, `POST /api/face/enroll`, `POST /api/face/identify`, `POST /api/face/delete`, `POST /api/liveness/challenge`, `POST /api/liveness/verify`.
Sessions/QR: `POST /api/sessions/{create,start,end}` (create takes `sessionType`: `checkin`/`checkout`), `GET /api/sessions`, `GET /api/qr/current`, `POST /api/qr/verify`.
Attendance: `POST /api/attendance/mark` (body `action`: `checkin` default or `checkout`), `GET /api/attendance/history/:facultyId`, `GET /api/attendance/session/:sessionId`.
Admin: `POST /api/admin/login`, `GET /api/admin/faculty/pending`, `PATCH /api/admin/faculty/:id/{approve,reject}`, `DELETE /api/admin/faculty/:id/biometrics`, `POST|GET /api/admin/authorized-faculty`, `POST|GET /api/admin/classrooms`, `GET /api/admin/attendance`, `GET /api/admin/audit` (super-admin).

`POST /api/liveness/challenge` is an addition to the spec's list: the random challenge must come from the server so a recorded video cannot be prepared in advance.

## 8. Security notes and limits

Implemented: HTTPS enforcement, bcrypt admin passwords with lockout, JWT admin auth, rate limiting, AES-256-GCM encrypted templates bound to the owner's ID (copying a template to another record fails to decrypt), HMAC-signed QR tokens generated only on the server, server-side expiry and revocation on session end, single-use signed tickets, one-attempt liveness challenges, duplicate-face detection across faculty, admin approval, audit log (device ID, IP, outcome), consent capture, self-service and admin biometric deletion, automatic retention sweeps (abandoned registrations, rejected templates, TTL on tokens/challenges/audit logs).

Known limits (do not oversell this to stakeholders):

- **Liveness and anti-spoofing run on the phone.** The backend verifies the trace against its secret challenge and requires the anti-spoof score, which defeats pre-recorded video and simple replays. But a determined attacker who controls a rooted/modified phone could fabricate a trace. This is a strong deterrent for a campus pilot, not a guarantee. Higher assurance needs a server-side anti-spoof model or hardware-backed attestation (e.g. Play Integrity).
- **Blinking is one of three random actions**, never sufficient on its own.
- **QR rotation does not stop live QR sharing**: someone physically away could be sent a live photo of the screen and scan within 5 seconds, **but they still must pass their own face and liveness checks on their own phone**, which is the main protection against proxy attendance. A classroom BLE beacon or location check is a sensible future addition to prove the phone is in the room.
- The face model and thresholds are unvalidated on your population (see Calibrating).
- **MongoDB Atlas encryption at rest** and network access rules are your responsibility to configure; the app-level AES key is an additional layer.
- Biometric data is regulated (e.g. India's DPDP Act). Have the institution's policy, retention period and consent text reviewed by the appropriate authority before the pilot.

## 9. Troubleshooting

| Symptom | Likely cause |
|---|---|
| App says "No internet connection" on a phone | `API_BASE_URL` wrong, backend not reachable from the phone, or debug build calling an HTTPS-only/unreachable host |
| "Faculty Not Registered" for a registered person | Not approved yet, threshold too strict, poor light; run calibration |
| Liveness always fails on one action | Angle sign wrong: use Camera diagnostics |
| `SPOOF_SUSPECTED` for real faces | Poor light, or the anti-spoof model is weak on your cameras; check `live score` in diagnostics |
| Everyone fails liveness with "Anti-spoof scores missing" | The app could not run the anti-spoof model |
| QR "expired" immediately | Phone and server clocks are not the issue (the server judges time), but the network is slow; check latency |
