/**
 * Runs the whole SOS -> push -> SMS flow against the real routes, fully in memory.
 * No MongoDB, no internet, no real SMS or push is used.
 *   pnpm --filter backend test:flow
 */
process.env.NODE_ENV = "test";
process.env.AUTH_ENFORCE = "true";
process.env.AUTH_SECRET = "test-auth-secret";
process.env.SMS_ENC_KEY = Buffer.alloc(32, 7).toString("base64");
process.env.SMS_GATEWAY_TOKEN = "test-gateway-token";
process.env.SMS_MAX_AGE_MIN = "30";
process.env.SMS_PROVIDER = "console";
process.env.PUSH_DRY_RUN = "true";
process.env.SOS_VOLUNTEER_DELAY_SEC = "1";

import type { AddressInfo } from "node:net";

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

async function main(): Promise<void> {
  const { default: app } = await import("../app");
  const { runFlowChecks } = await import("./flowChecks");

  const server = app.listen(0);
  const { port } = server.address() as AddressInfo;
  const base = `http://127.0.0.1:${port}`;
  let failures = 0;

  const check = (name: string, ok: boolean, detail = ""): void => {
    console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? " - " + detail : ""}`);
    if (!ok) failures++;
  };

  const api = async (
    method: string,
    path: string,
    token?: string,
    body?: unknown,
    headers: Record<string, string> = {}
  ) => {
    const res = await fetch(base + path, {
      method,
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...headers,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    let json: any = null;
    try {
      json = JSON.parse(text);
    } catch {
      json = null;
    }
    return { status: res.status, json };
  };

  const openStream = async (path: string) => {
    const abort = new AbortController();
    const res = await fetch(base + path, { signal: abort.signal });
    let collected = "";
    if (res.status === 200 && res.body) {
      void (async () => {
        try {
          const reader = res.body!.getReader();
          const dec = new TextDecoder();
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            collected += dec.decode(value);
          }
        } catch {
          // closed
        }
      })();
    } else {
      void res.body?.cancel();
    }
    return { status: res.status, text: () => collected, close: () => abort.abort() };
  };

  await runFlowChecks({ api, openStream, check, sleep, gatewayToken: "test-gateway-token" });

  server.close();
  console.log(failures === 0 ? "\nALL FLOW CHECKS PASSED" : `\n${failures} CHECK(S) FAILED`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
