# Mobile app security (`key: mobile`)

Reference module for the `mobile` vertical: React Native / Expo / native (Swift/Kotlin) client
surfaces. Five sections in the `_TEMPLATE.md` order. Honesty rule (`docs/DESIGN.md` §"Statically
provable vs. inferred"): only statically-`provable` findings may be `fatal`; runtime / build-config /
device-dependent risks are `needs-check`, capped at `serious`.

Evidence string is the pinned schema verbatim: `"<path>:<line> — <one-line description>"` plus a
`confidence: confirmed | needs-check` flag. Output target: finding rows that consolidate into the mapped **display dimension** in `scan-report.json` `dimensions[]` (SKILL.md Step 2.4 closed table). Findings object is **closed** (`id / severity / confidence / evidence /
rule / fix` only) — no separate "explanation" field; the "why it matters" goes in `evidence`, the
copy-pasteable remediation in `fix`, both at the Q5 comm level.

**The mobile threat model, in one sentence: the app binary is in the attacker's hands.** Unlike a
server, the shipped IPA/APK can be pulled off any device, unzipped, and decompiled. Every string,
constant, and `EXPO_PUBLIC_`/`react-native-config` value in the JS bundle (Hermes bytecode included —
Hermes is trivially disassembled) is **public**. Every client-side check (a biometric boolean, a
role flag, an `isPremium` field) runs on hardware the attacker controls and can be patched or hooked
(Frida/objection). So the single organizing principle is: **the client is untrusted — secrets and
authority live on the server, the client only holds a session token.**

**Scope vs `secrets` and `auth` (ownership matrix, SKILL.md Step 4):**
- **`secrets` owns credential MATERIAL.** A live third-party secret key (`sk_live_`, an OpenAI key,
  an AWS secret) bundled into the app is **exposed credential material — `secrets` emits it**, at its
  table's severity. This module **DETECTS** the bundling for the mobile-context narrative
  ("extractable from the IPA/APK") but emits **no** `findings[]` row for the key value itself; it
  cross-references the `secrets` finding `id`. **The mobile-specific finding this module DOES own is
  M2: the architectural absence of a backend proxy** — the app calls a secret-requiring third-party
  API *directly from the device* — which is a design fact `secrets` does not carry.
  - Boundary: `EXPO_PUBLIC_`/`react-native-config`/`app.config.js` `extra` values are **public by
    design** (baked into the bundle). A *public/publishable* key there (a Firebase web config, a
    Stripe **publishable** `pk_`, a public Mapbox token) is **not a finding** on its own — note as
    context. A **secret** value under that prefix is a `secrets` finding (misuse of a public prefix
    for a secret); this module cross-references it and owns the proxy-absence angle (M2).
- **`auth` owns endpoint/object-level authorization and datastore rules.** When the mobile client
  trusts a client-sent user id / role (M6), the *server-side* missing-ownership/role check is
  `auth`'s (B3/C/F5) — this module flags the **client-side** anti-pattern (sending identity from the
  device, gating UI on a client role) and cross-references `auth` for the server verdict. A mobile app
  talking straight to Supabase/Firebase with open rules is an **`auth`** finding (A/D); this module
  points at it, does not re-parse rules.

**Canonical owner here:** this vertical IS the canonical owner of (1) **insecure on-device token /
secret storage** (AsyncStorage/plaintext vs Keychain/Keystore/SecureStore — M1), (2) **no-backend-proxy
architecture for secret-requiring third-party calls** (M2), (3) **deep-link / universal-link input
validation** (M4), (4) **certificate pinning absence** (M5), and (5) the **client-trusted-identity
client-side anti-pattern** (M6, server side → auth). Emit those here.

---

## 1. Applies when

Applies when a **mobile client surface is detected and used** in non-dead code — a React Native /
Expo app, or a native iOS/Android app. A signal counts only if the dependency is **imported AND used**
(referenced in shipped app code), not merely present in a manifest. When ambiguous (a manifest lists
`react-native` but the only entrypoint is a web build), the vertical **applies** and findings are
`needs-check` — bias toward auditing.

Signals (any one, used):
- **React Native / Expo:** `react-native`, `expo`, `expo-router` in `package.json` **and** a mobile
  entrypoint used (`App.tsx`/`App.js` importing `react-native`, `index.js` `registerRootComponent`/
  `AppRegistry.registerComponent`); `app.json`/`app.config.js`/`app.config.ts` with an `expo` /
  `ios` / `android` block; `metro.config.js`; `eas.json`.
- **Native iOS:** `*.xcodeproj`/`*.xcworkspace`, `Info.plist`, `*.swift`/`*.m`/`*.mm`, `Podfile`.
- **Native Android:** `AndroidManifest.xml`, `build.gradle`(`.kts`) with an `android { }` block,
  `*.kt`/`*.java` under `app/src/main`.
- **Hybrid:** Capacitor (`@capacitor/*` + `capacitor.config.*`), Cordova (`config.xml` + `cordova`),
  Flutter (`pubspec.yaml` + `lib/*.dart`) — apply the same principles (bundle is public, storage,
  deep links, pinning); flag storage/pinning findings `needs-check` where the plugin API isn't RN.

**Reachability ("imported AND used"):** *entrypoints* = the shipped app graph reachable from the
mobile root component / native `Application`/`AppDelegate`, EXCLUDING `__tests__/`, `*.test.*`, `e2e/`,
`.storybook/`, `examples/`, `fixtures/`, generated files, and any web-only bundle. A symbol behind a
`Platform.OS` branch or a dynamic import whose reachability can't be resolved → treat as used → the
vertical **applies**, finding `needs-check`. A hit only in an excluded path must NOT upgrade the tier.

**N/A wording (emit verbatim when no signal fires):**
> `N/A — No mobile app surface detected (no React Native / Expo / native iOS / native Android entrypoint in shipped code); mobile app security not applicable.`

A **pure web project** (Next.js / Vite / SvelteKit site, no RN/native entrypoint) skips this module
entirely — do not invent mobile findings for a web app. If `react-native-web` is present but the only
built target is the web bundle, this module is N/A (web sinks are `input-data-safety`'s). If a mobile
entrypoint IS present but no analyzable storage/network/deep-link code is found, the module **applies**
and fires **M7** (`needs-check`) — never produce zero findings for a confirmed mobile app.

## 2. What to look for

Each pattern is `provable` (confirmable from a static read → may reach `fatal`) or `needs-check`
(build config / device / runtime-dependent → capped at `serious`). Search method given so the run is
mechanical. Match against **shipped app code** only (reachability rule above).

### M1. Insecure on-device token / secret storage — `provable`

The canonical mobile mistake: writing an auth token, refresh token, or secret to unencrypted
persistent storage. `AsyncStorage` is a **plaintext** file (`RKStorage` SQLite / a JSON file on disk),
readable on any rooted/jailbroken device or a `adb`/backup extraction. The secure stores encrypt via
the OS keystore.

| # | Pattern | Tag | Search method |
| --- | --- | --- | --- |
| M1a | An **auth/refresh/session token or secret** written to `AsyncStorage`/`@react-native-async-storage`, `localStorage` (RN web-shim), `expo-file-system`, or a plain SQLite/MMKV-without-encryption store | `provable` | Grep `AsyncStorage.setItem`, `localStorage.setItem`, `MMKV(` (no `encryptionKey`), `FileSystem.writeAsStringAsync`; **fire only when the value is a token/secret** — the key or value matches `token`, `auth`, `jwt`, `session`, `refresh`, `access_token`, `password`, `secret`, `apiKey`, `credential`. A non-sensitive value (a theme pref, a cached list) is NOT a finding. |
| M1b | Native iOS: token written to `NSUserDefaults`/`UserDefaults` (unencrypted plist) | `provable` | Grep `UserDefaults`/`NSUserDefaults` `.set(...forKey:` where the key/value is token/credential-named; Keychain (`SecItemAdd`/`kSecClass`) is the safe form. |
| M1c | Native Android: token written to `SharedPreferences` (not `EncryptedSharedPreferences`) | `provable` | Grep `getSharedPreferences(` + `.putString(` with a token/credential-named key; `EncryptedSharedPreferences`/`MasterKey`/Keystore is safe. |
| M1d | Storage helper wraps AsyncStorage and the token flows through it (one in-repo hop) | `needs-check` | If the `setItem` is inside an in-repo `storage.ts`/`tokenStore` helper and the token flows in from the caller, follow one hop; unresolved provenance → `needs-check`. |

**Safe forms (exonerate):** `expo-secure-store` (`SecureStore.setItemAsync`), `react-native-keychain`
(`Keychain.setGenericPassword`/`setInternetCredentials`), `react-native-encrypted-storage`, iOS
Keychain (`SecItemAdd`, `kSecClassGenericPassword`), Android `EncryptedSharedPreferences` /
`MasterKey`, MMKV constructed **with** an `encryptionKey`.

### M2. No backend proxy for secret-requiring third-party calls — `provable` (this module's own finding)

**Ownership vs `ai-integration` B1:** on a mobile surface this module owns the no-proxy row even
when the destination is an AI provider (api.openai.com etc.) — `ai-integration` B1 emits only for
web clients and cross-references `mobile-m2-<anchor>` here. One call site, one row.

The app calls a third-party API that requires a **secret** key **directly from the device**, so the
key must be in the bundle → extractable. The fix is architectural: proxy through your own backend.
This is the design fact `secrets` does not carry (it owns the *key value*; this module owns *the app
talks to the secret API directly*).

| # | Pattern | Tag | Search method |
| --- | --- | --- | --- |
| M2 | A `fetch`/`axios` (or SDK) call from app code to a **secret-requiring** third-party host, with an `Authorization: Bearer`/`x-api-key` sourced from a bundled constant or `EXPO_PUBLIC_`/`react-native-config`/`app.config` `extra` | `provable` | Grep app-code outbound calls to hosts like `api.openai.com`, `api.anthropic.com`, `*.googleapis.com` (paid APIs), `api.stripe.com` (server keys), `api.sendgrid.com`, `api.twilio.com`, `api.resend.com`, AWS SDK with static creds, `api.replicate.com`, `api.elevenlabs.io`; the auth header value resolves to a bundled string / public-prefixed env. Fire when the destination needs a **server** secret. |

**Exonerate:** the call goes to **your own backend** (a first-party host / relative path / an env base
URL you control), which then holds the key; OR the third-party endpoint is genuinely public / uses a
publishable key by design (Stripe `pk_`, a public analytics beacon, a public Maps tile token). A
**session token** (`Authorization: Bearer ${userSessionToken}`) to your own API is the correct shape.

### M3. Secret material baked into the bundle — DETECT, defer value to `secrets`

Covered so the mobile narrative is complete, but **not emitted here** as a `findings[]` row.

| # | Pattern | Tag | Search method |
| --- | --- | --- | --- |
| M3 | A **live/secret** key present in bundled app code or a public-prefixed env (`EXPO_PUBLIC_*`, `react-native-config`, `app.config` `extra`, `Info.plist`, `strings.xml`) that ends up in the JS bundle / binary | `provable` (detect) | Decode / grep as in `secrets` Stages 1–4. **Owned by `secrets`** (exposed credential material). DETECT for the "anything in the bundle is public" context, emit **no** `findings[]` row here, cross-reference the `secrets` finding `id`. A **public/publishable** key under these prefixes is public-by-design → not a finding (note as context). |

### M4. Unvalidated deep links / universal links — `provable` when the param reaches a sink

Deep links (`myapp://path?x=…`), Universal Links (iOS `applinks:`), and Android App Links can be fired
by **any** app or web page. The handler's params are **untrusted input** (same trust class as
`req.query`). Two distinct risks: (a) the param drives a dangerous action; (b) a redirect target /
WebView URL is attacker-controlled (open-redirect / arbitrary content load).

| # | Pattern | Tag | Search method |
| --- | --- | --- | --- |
| M4a | A deep-link param flows into a **dangerous sink** with no validation: a redirect/navigation target, a `WebView` `source={{uri}}`, `Linking.openURL(param)`, a `fetch` host, an `eval`, or a destructive action (delete/pay/change-password) | `provable` | Identify the handler: `Linking.addEventListener('url')`, `Linking.getInitialURL`, `expo-linking` `useURL`/`parse`, `expo-router` route params from a scheme, RN Navigation `linking` config, native `application(_:open:)` / `onNewIntent`. Trace the parsed param → sink. Param → `Linking.openURL`/`WebView uri` with no allowlist = open-redirect / content-injection; param → destructive action with no confirm = CSRF-style abuse. |
| M4b | A deep-link handler present but the param's flow crosses an unresolved boundary (stored then read, dispatched through a nav library, handled natively) | `needs-check` | Handler exists, param provenance to the sink not fully visible → "verify the deep-link param `<name>` is validated before `<sink>`." |
| M4c | Scheme/App-Link **verification** config: Android `autoVerify="true"` + `assetlinks.json`, iOS `applinks:` + AASA — absence means link-hijacking by another app | `needs-check` | Grep `AndroidManifest.xml` intent-filters for `autoVerify`; `app.json` `associatedDomains`. Absence → "unverified App Links can be claimed by a malicious app — confirm `assetlinks.json`/AASA is served." |

**Exonerate M4a:** the param is validated against an **allowlist** of known routes/hosts, cast/parsed
to a known shape, or only ever used as a non-dangerous value (a UI tab id switched through a `switch`
with a default). Sensitive data (tokens) passed **in** a deep-link URL is itself a leak — flag it.

### M5. Missing certificate pinning (high-value apps) — `needs-check`

Pinning defends against a network MITM (a user on a hostile Wi-Fi with a trusted-store CA, or a
device with a user-installed proxy CA). Its **absence is not a fatal default** — TLS still protects
the ordinary path — so this is `needs-check`, and it matters only for **high-value** apps (handles
payments, financial/health data, or is an explicit target). Do not flag a hobby/demo app for missing
pinning.

| # | Pattern | Tag | Search method |
| --- | --- | --- | --- |
| M5 | App handles high-value data (payments / financial / health / auth to a sensitive backend) and **no** cert-pinning config is present | `needs-check` | Detect high-value signals (Stripe/Plaid/payment SDK, health/finance domain). Search for pinning: `react-native-ssl-pinning`, `react-native-cert-pinner`, `TrustKit`, OkHttp `CertificatePinner`, iOS `NSPinnedDomains` in `Info.plist`, Android `network_security_config.xml` `<pin-set>`. None found → fire `needs-check`. **Absence alone on a non-high-value app is NOT a finding.** |

### M6. Trusting client-sent identity / role — `provable` (client side); server verdict → `auth`

The device is untrusted, so a **user id, role, tenant, or entitlement sent from the app** cannot be
trusted, and a **client-side gate** (hiding an admin button, an `if (user.isPremium)` in JS) is UX,
not security — it's bypassable by patching the bundle or hooking the runtime.

| # | Pattern | Tag | Search method |
| --- | --- | --- | --- |
| M6a | App sends a **user id / role / tenant / entitlement** in a request body/query/header that the server should derive from the session | `provable` (client anti-pattern) | Grep outbound calls whose body/params include `userId`/`user_id`/`role`/`isAdmin`/`tenantId`/`accountId`/`isPremium` **as an identity/authorization input** (not merely a resource id being fetched under a guarded, ownership-checked route). Fire the **client-side anti-pattern** here; the **server** missing-ownership/role check is `auth` (B3/C/F5) — cross-reference its `id`. |
| M6b | A **security decision** made purely client-side: `if (user.role === 'admin')` gating access to data/actions, an `isPremium`/entitlement check in JS with no server enforcement, feature access decided by a bundled flag | `needs-check` | Grep client role/entitlement branches around a sensitive action; unless a server check on the same action is visible, "client-side gate only — enforce on the server." |
| M6c | Client-side **biometric** boolean as the sole auth gate (`if (biometricSuccess) unlock()`) with no server-side cryptographic challenge | `needs-check` | Grep `expo-local-authentication` `authenticateAsync`/`LocalAuthentication`, `react-native-biometrics` where the boolean result directly unlocks or authorizes, no signed-challenge/server verification. A boolean is Frida-hookable — "back biometrics with a hardware-key signed server challenge." |

### M7. Mobile app confirmed, no analyzable storage / network / deep-link code — `needs-check`

| # | Pattern | Tag | Search method |
| --- | --- | --- | --- |
| M7 | A mobile entrypoint is present (§1 signal) but no token storage, no third-party outbound call, no deep-link handler, and no identity-in-request found in the read | `needs-check` | Fires only when §1 matched but M1–M6 found nothing analyzable. "Mobile app detected but I couldn't analyze its storage/network/deep-link handling — verify tokens use SecureStore/Keychain, secrets are proxied, and deep-link params are validated." Never produce zero findings for a confirmed mobile app. |

## 3. Per-tier severity table

Cells = `fatal | serious | minor | N-A`. Only `confirmed` (`provable`) rows can be `fatal`; every
`needs-check` row is capped at `serious` at all tiers. Tiers: **Hobby/Demo**, **Launch-ready**,
**Scale/Commercial**.

| Finding | Hobby / Demo | Launch-ready | Scale / Commercial | Confidence |
| --- | --- | --- | --- | --- |
| M1a–c Auth/refresh/session **token** in plaintext storage (AsyncStorage/UserDefaults/SharedPreferences) | minor | **fatal** | **fatal** | confirmed |
| M1a–c Non-token secret (apiKey/credential) in plaintext storage | minor | serious | **fatal** | confirmed |
| M1d Token through a storage helper (one-hop unresolved) | minor | serious | serious | needs-check |
| M2 No backend proxy — app calls a secret-requiring third-party API directly | serious | **fatal** | **fatal** | confirmed |
| M3 Secret key baked into bundle (value → `secrets`; proxy-absence → M2) | *(emit via `secrets`)* | *(emit via `secrets`)* | *(emit via `secrets`)* | confirmed |
| M4a Deep-link param → dangerous sink (open-redirect / WebView / destructive), no validation | minor | serious | **fatal** *(destructive / account-compromise path)* | confirmed |
| M4b Deep-link param flow unresolved | minor | serious | serious | needs-check |
| M4c App Link / Universal Link not verified (`autoVerify`/AASA) | minor | serious | serious | needs-check |
| M5 No certificate pinning (**high-value app only**) | N-A | serious | serious | needs-check |
| M6a Client sends identity/role the server should derive (client anti-pattern; server → auth) | minor | serious | serious | confirmed |
| M6b Security decision made client-side only | minor | serious | serious | needs-check |
| M6c Biometric boolean as sole gate, no server challenge | minor | serious | serious | needs-check |
| M7 Mobile app confirmed, storage/network/deep-link unanalyzable | minor | serious | serious | needs-check |

Notes:
- **Only `provable` rows may reach `fatal`.** `needs-check` rows (M1d, M4b/c, M5, M6b/c, M7) are
  **capped at serious**, reported as "likely / couldn't verify — check X", never a silent hard-cap.
- **M1a token-in-plaintext is fatal at Launch-ready+**: a stolen/extracted token is full account
  takeover, and any real user (a `password`/`session` table, a login flow) forces at least
  Launch-ready even if the user said "hobby" (detect-overrides-calibration).
- **M2 (no proxy) is serious even at Hobby** and fatal at Launch-ready+ — the same logic as a
  repo-readable secret being serious at Hobby: the bundled secret is extractable by *anyone* who
  installs the app regardless of user count, and the third-party bill/abuse pivots beyond the demo.
  (The key *value* is `secrets`' fatal row; M2 is the architectural proxy-absence, owned here.)
- **M3 is never a `mobile` row** — the exposed secret *value* is `secrets`' finding at `secrets`'
  severity; this module cross-references it and carries the proxy-absence as M2.
- **M4a is fatal at Scale only on a destructive / account-compromise path** (deletes data, changes
  password, moves money, or loads attacker HTML into an authenticated WebView); otherwise serious.
- **M5 is N-A at Hobby** and only ever `serious` (needs-check) — a demo doesn't need pinning, and
  pinning absence is never provable-fatal (TLS still protects the ordinary path).
- **M6 client side is this module's; the server-side missing check is `auth`'s** — never double-count:
  emit the client anti-pattern here, cross-reference the `auth` B3/C/F5 finding `id` for the server
  verdict.

**Needs-check-dominated runs:** if the mobile findings are dominated by `needs-check` (e.g. only
M4b/M5/M6b because storage and network live behind unresolved helpers/native code), the report MUST
lead with the unverifiable surface — *"I couldn't confirm your tokens are stored securely or your
secrets are server-side; on mobile the app binary is in the attacker's hands, so verify this before
launch."* — never a reassuring "go check a setting."

## 4. Calibrated examples (2–3)

**Example 1 — auth token in AsyncStorage (M1a).** Launch-ready, real login.
```ts
// src/auth/session.ts
import AsyncStorage from '@react-native-async-storage/async-storage';
await AsyncStorage.setItem('authToken', jwt);   // session.ts:12  plaintext on disk
```
→ **fatal** (Launch-ready/Scale; minor at Hobby) · `confirmed` (M1a). `AsyncStorage` is an
unencrypted file — on a rooted device or via an `adb` backup the JWT is read in plaintext and replayed
for full account takeover. Only `SecureStore.setItemAsync` / `Keychain.setGenericPassword` exonerate.
The **same line storing a theme preference is not a finding** — M1 fires only on token/secret values.

**Example 2 — OpenAI key called straight from the app, no proxy (M2 + M3).** Launch-ready.
```ts
// src/ai/chat.ts
const r = await fetch('https://api.openai.com/v1/chat/completions', {
  headers: { Authorization: `Bearer ${process.env.EXPO_PUBLIC_OPENAI_KEY}` },  // chat.ts:4
});
```
→ **M2 fatal** (Launch-ready/Scale; serious at Hobby) · `confirmed`, owned **here** (the app talks to a
secret API directly — needs a backend proxy). The **key value itself** is `EXPO_PUBLIC_` → baked into
the bundle → extractable; that exposure is **`secrets`' fatal finding** (M3 detect-only, cross-ref its
`id`). Two facts, two owners, no double-count: `secrets` = the leaked key; `mobile` = the missing
proxy. Fix: call `https://your-api.com/ai/chat` with the user's **session** token; the server holds
the OpenAI key.

**Example 3 — deep-link param straight into `openURL` (M4a).** Launch-ready.
```ts
// App.tsx
Linking.addEventListener('url', ({ url }) => {
  const target = new URL(url).searchParams.get('next');  // App.tsx:20
  Linking.openURL(target);                               // App.tsx:21  open-redirect, no allowlist
});
```
→ **serious** at Launch-ready, **fatal** at Scale (if `next` can load an authenticated WebView or a
destructive route) · `confirmed` (M4a). Any web page can fire `myapp://?next=https://evil.example` —
the deep-link param is untrusted input reaching a navigation sink with no allowlist. Fix: validate
`next` against an allowlist of in-app routes/hosts before navigating; reject external schemes.
**Contrast:** `switch (parse(url).screen) { case 'home': … default: … }` (a fixed route id through a
`switch` with a safe default) is **not a finding**.

## 5. Evidence + fix

Evidence uses the pinned shape verbatim: `"<path>:<line> — <one-line description>"` + the
`confidence` flag. **Never paste a raw secret value** (truncate to prefix + `…`) and never paste a raw
token. The findings object is **closed** (`id / severity / confidence / evidence / rule / fix`) — the
plain-language "why it matters" lives inside `evidence`, the copy-pasteable remediation inside `fix`,
both at the Q5 comm level (senior → terse + exact snippet; non-technical → plain sentence + snippet).

**Deterministic `id` + canonical `rule`.** `id = "mobile-<check>-<normalized-anchor>"` (anchor =
evidence `path:line`, non-alphanumerics → `_`, e.g. `mobile-m1a-session_ts_12`,
`mobile-m2-chat_ts_4`). The `rule` is the canonical one-liner for the finding type — same type ⇒
byte-identical `rule` across runs:

| check | `rule` (canonical one-liner) |
| --- | --- |
| M1 | `Never store auth tokens or secrets in plaintext (AsyncStorage/UserDefaults/SharedPreferences) — use SecureStore/Keychain/EncryptedSharedPreferences` |
| M2 | `Never call a secret-requiring third-party API from the device — proxy it through your backend, which holds the key` |
| M4 | `Treat deep-link/universal-link params as untrusted input — validate against an allowlist before any navigation or action` |
| M5 | `High-value apps should pin certificates to resist network MITM (verify pinning is configured)` |
| M6 | `Never trust client-sent identity/role or a client-side security gate — enforce authorization and entitlements on the server` |
| M7 | `Verify a mobile app's token storage, secret handling, and deep-link validation (unanalyzable statically)` |

Examples (evidence + copy-pasteable fix):

| Finding | Evidence example | Copy-pasteable fix |
| --- | --- | --- |
| M1a token in AsyncStorage | `src/auth/session.ts:12 — auth JWT written to AsyncStorage (plaintext on disk)` · confirmed | `import * as SecureStore from 'expo-secure-store'; await SecureStore.setItemAsync('authToken', jwt);` (Expo) or `react-native-keychain` `Keychain.setGenericPassword(user, jwt)` (bare RN). |
| M1c Android SharedPreferences | `android/.../TokenStore.kt:22 — token in SharedPreferences (unencrypted)` · confirmed | Use `EncryptedSharedPreferences.create(...MasterKey...)` (Jetpack Security) or the Android Keystore. |
| M2 no proxy | `src/ai/chat.ts:4 — app calls api.openai.com directly with a bundled key (no backend proxy)` · confirmed | Add a backend route (`POST /ai/chat`) that holds the OpenAI key; the app calls **your** API with the user's session token: `fetch('https://your-api.com/ai/chat', { headers: { Authorization: 'Bearer ' + sessionToken } })`. |
| M4a deep-link sink | `App.tsx:21 — deep-link param `next` passed to Linking.openURL with no allowlist (open-redirect)` · confirmed | Validate before navigating: `const ok = ALLOWED_ROUTES.includes(target); if (!ok) return;` — allowlist in-app routes/hosts; reject external schemes; never auto-open a param URL. |
| M6a client-sent identity | `src/api/orders.ts:8 — request body includes userId from client for an ownership-scoped read (server must derive it)` · confirmed | Drop `userId` from the body; the server derives the user from the session token and scopes the query (`WHERE user_id = <session.user.id>`). See the `auth` finding for the server-side check. |
| M5 / M4b / M4c / M6b / M6c / M7 needs-check | `<path>:<line> — couldn't verify <X>; check <config/native/server>` · needs-check | One concrete thing to verify (pinning config, App-Link `assetlinks.json`/AASA, server-side entitlement/role check, biometric-backed server challenge, the storage helper's backing store) — phrased as "verify", never asserted. |

Cross-reference rows (emit **no** `mobile` finding; point at the owner's `id`):
- **M3 bundled secret value** → `secrets` finding `id` (exposed credential material). `mobile` carries
  only the proxy-absence (M2).
- **Server-side missing ownership/role check** behind M6 → `auth` finding `id` (B3/C/F5).
- **A mobile app talking to Supabase/Firebase with open rules** → `auth` finding `id` (A/D); `mobile`
  does not re-parse rules.

Non-technical rephrasing (driven by comm_level), e.g. M1a:
> "Your app saves the login token in a plain file on the phone — on a jailbroken or backed-up device
> anyone can read it and sign in as that user. Store it in the phone's encrypted keychain instead:
> `await SecureStore.setItemAsync('authToken', token)`."

And M2:
> "Your app has the OpenAI key built into it, and anyone who installs the app can pull it out and run
> up your bill. Move the key to your own server and have the app call your server instead — the key
> never leaves your backend."
