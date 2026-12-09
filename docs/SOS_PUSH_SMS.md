# SOS trigger, push and SMS flow

## Endpoints

| Method and path | Who | Purpose |
|---|---|---|
| `POST /api/sos/trigger` | person in danger | Start an SOS. Body: `latitude`, `longitude`, `address`, `clientAlertId`, `triggeredAtClient`. Retrying the same `clientAlertId` never creates a duplicate |
| `POST /api/sos/ack` | guardian / volunteer | Confirm they have seen it. Body: `alertId` |
| `POST /api/sos/cancel`, `/resolve`, `/dispatch-helpline` | person in danger | End the alert / dispatch the 112 helpline step |
| `GET /api/sos/delivery/:alertId` | person, guardian | Per-channel delivery status |
| `GET /api/sos/active/:userId`, `/history/:userId` | self, linked guardian, volunteer during an SOS | Read alert data |
| `GET /api/sos/nearby`, `/nearby/stream` | volunteer | Active alerts |
| `GET /api/push/vapid-public-key` | anyone | Web push public key |
| `POST /api/push/web-subscribe`, `/expo-register`, `/unsubscribe`, `/test` | logged in | Register or remove a device |
| `POST /api/push/receipt` | service worker | Proves a push reached the device (signed per delivery) |
| `PUT /api/volunteer/location` | volunteer | Report position for nearby matching |
| `POST /api/sms/provision` | user | Get the offline-SMS secret (shown once; calling again rotates it) |
| `POST /webhooks/sms-inbound` | SMS gateway | Incoming SMS (needs the gateway token) |
| `GET /api/sms/inbound`, `/api/metrics/sos` | operator | Inbound SMS log and latency statistics (gateway token) |

Login-protected routes take `Authorization: Bearer <token>`. Streams take `?token=` because
`EventSource` cannot set headers.

## Offline SMS format

```
SH1|<smsId>|<lat>,<lng>|<unixMinutes>|<counter>|<mac>
```

`mac` is the first 8 hex characters of HMAC-SHA256 over everything before it, keyed with the
user's secret from `/api/sms/provision`. The server rejects unknown ids, bad signatures, messages
older than `SMS_MAX_AGE_MIN`, and any counter that is not higher than the last accepted one.
Texts that do not start with `SH1|` are never stored.

## What the timings mean (`GET /api/metrics/sos`)

All values are milliseconds on the server clock, measured from "trigger received".

| Metric | From | To |
|---|---|---|
| `triggerToSseBroadcastMs` | trigger received | alert written to open dashboards |
| `triggerToFirstGuardianPushSentMs` | trigger received | push service accepted the first guardian push |
| `triggerToFirstGuardianPushDeliveredMs` | trigger received | first device confirmed receipt through the service worker |
| `triggerToFirstGuardianSmsSentMs` | trigger received | SMS provider accepted the first guardian SMS |
| `triggerToFirstAckMs` | trigger received | first acknowledgement |
| `smsComposedToServerReceivedMs` | phone composed the SMS (minute precision) | webhook received it |

For your "under 5 seconds" claim, report the median and 95th percentile of the broadcast and
push-delivered metrics over at least 30 trials on a stable connection. For the SMS "under 15 seconds"
claim, measure on the phone: log the time just before sending and compare with the server's receive time,
because the minute in the message is too coarse.

## Limits to state honestly

- Push delivery depends on the browser vendor's push service and the device's power state; SMS is the guaranteed channel.
- Web push needs HTTPS (localhost is allowed). On iPhone it only works for a web app added to the home screen.
- Live dashboards use Server-Sent Events held in one server process. Running several server instances needs a shared broker.
- Phone-number login has no OTP yet, so tokens prove "someone who knows the number", not identity.
