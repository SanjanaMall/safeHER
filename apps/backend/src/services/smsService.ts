import { config } from "../config";
import { formatE164 } from "../utils/phone";

export interface SmsSendResult {
  ok: boolean;
  providerId?: string;
  error?: string;
}

export interface SmsProvider {
  name: string;
  send(toPhone: string, text: string): Promise<SmsSendResult>;
}

/** Logs instead of sending. Default for development and tests. */
export class ConsoleSmsProvider implements SmsProvider {
  name = "console";
  sent: Array<{ to: string; text: string; at: Date }> = [];

  async send(toPhone: string, text: string): Promise<SmsSendResult> {
    const to = formatE164(toPhone) || toPhone;
    this.sent.push({ to, text, at: new Date() });
    if (this.sent.length > 500) this.sent.shift();
    console.log(`[sms:console] to ${to}: ${text}`);
    return { ok: true, providerId: `console_${Date.now()}` };
  }
}

/**
 * Sends through the "SMS Gateway for Android" app running on a spare phone
 * (local server or cloud mode). Check the app's API docs for the exact send path
 * and set SMS_GATEWAY_SEND_PATH if it differs from the default.
 */
export class GatewayPhoneSmsProvider implements SmsProvider {
  name = "gateway";

  async send(toPhone: string, text: string): Promise<SmsSendResult> {
    const { gatewayUrl, gatewayUser, gatewayPass, gatewaySendPath } = config.smsProvider;
    if (!gatewayUrl) return { ok: false, error: "SMS_GATEWAY_URL is not set" };

    const to = formatE164(toPhone);
    if (!to) return { ok: false, error: "invalid phone number" };

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
      const headers: Record<string, string> = { "Content-Type": "application/json" };
      if (gatewayUser) {
        headers.Authorization =
          "Basic " + Buffer.from(`${gatewayUser}:${gatewayPass}`).toString("base64");
      }
      const res = await fetch(`${gatewayUrl}${gatewaySendPath}`, {
        method: "POST",
        headers,
        body: JSON.stringify({ message: text, phoneNumbers: [to] }),
        signal: controller.signal,
      });
      const raw = await res.text();
      if (!res.ok) return { ok: false, error: `gateway HTTP ${res.status}: ${raw.slice(0, 200)}` };
      let id: string | undefined;
      try {
        id = JSON.parse(raw)?.id;
      } catch {
        id = undefined;
      }
      return { ok: true, providerId: id };
    } catch (err: any) {
      return { ok: false, error: err?.name === "AbortError" ? "gateway timeout" : String(err?.message || err) };
    } finally {
      clearTimeout(timer);
    }
  }
}

let provider: SmsProvider | null = null;

export function getSmsProvider(): SmsProvider {
  if (provider) return provider;
  provider = config.smsProvider.kind === "gateway" ? new GatewayPhoneSmsProvider() : new ConsoleSmsProvider();
  return provider;
}

/** For tests. */
export function setSmsProvider(next: SmsProvider | null): void {
  provider = next;
}
