# What changed compared with the original zip

New backend files: `middleware/auth.ts`, `middleware/gatewayAuth.ts`, services (`sosService`, `fanoutService`,
`deliveryStore`, `pushStore`, `webPushService`, `expoPushService`, `smsService`, `smsCredentialStore`,
`smsInboundStore`, `volunteerLocationStore`, `alertEvents`, `secretCrypto`, `rateLimiter`), controllers (`push`,
`smsWebhook`, `smsCredential`, `volunteer`, `metrics`), routes for each, six Mongoose models, and scripts
(`test-flow`, `flowChecks`, `gen-vapid`, `make-sms`).

Changed backend files: `app.ts`, `config.ts`, `controllers/sos.controller.ts` (now a thin layer over `sosService`),
`routes/sos.routes.ts`, `routes/location.routes.ts`, `routes/auth.routes.ts` (guardian and profile routes need login),
`models/sos.model.ts`, `services/sosLocationStore.ts` (types and field mapping), `package.json`.

Web: `public/sw.js`, `lib/pushClient.ts`, `components/EnableAlertsButton.tsx`, `components/SosDeliveryStatus.tsx`;
`lib/auth.ts` sends the login token on every API call; guardian, volunteer and user pages and
`GuardianLiveLocation` use them.

New package: `packages/sms-protocol`. Removed: `mobile_backup`, `package-lock.json`, the committed `tsbuildinfo`.
