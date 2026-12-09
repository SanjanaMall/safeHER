"use client";

import { useEffect, useState } from "react";
import { requestBackendApi } from "../lib/auth";

interface Props {
  active: boolean;
  userId: string;
}

interface Summary {
  guardian?: Record<string, Record<string, number>>;
  volunteer?: Record<string, Record<string, number>>;
}

function count(group: Record<string, Record<string, number>> | undefined, channels: string[], statuses: string[]) {
  let total = 0;
  let matching = 0;
  for (const channel of channels) {
    for (const [status, n] of Object.entries(group?.[channel] || {})) {
      total += n;
      if (statuses.includes(status)) matching += n;
    }
  }
  return { total, matching };
}

/** Shows the person in danger who has actually been reached. Polls while an SOS is active. */
export default function SosDeliveryStatus({ active, userId }: Props) {
  const [summary, setSummary] = useState<Summary | null>(null);
  const [ack, setAck] = useState<string | null>(null);

  useEffect(() => {
    if (!active) {
      setSummary(null);
      setAck(null);
      return;
    }
    let cancelled = false;

    async function poll() {
      const activeRes = await requestBackendApi(`/api/sos/active/${encodeURIComponent(userId)}`);
      const alertId = activeRes.data?.alert?.alertId;
      if (!activeRes.ok || !alertId || cancelled) return;
      const res = await requestBackendApi(`/api/sos/delivery/${encodeURIComponent(alertId)}`);
      if (!res.ok || cancelled) return;
      setSummary(res.data?.summary || {});
      setAck(res.data?.acknowledgedBy || null);
    }

    void poll();
    const id = window.setInterval(poll, 2500);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [active, userId]);

  if (!active || !summary) return null;

  const push = count(summary.guardian, ["WEBPUSH", "EXPO"], ["SENT", "DELIVERED", "ACKED"]);
  const delivered = count(summary.guardian, ["WEBPUSH", "EXPO"], ["DELIVERED", "ACKED"]);
  const sms = count(summary.guardian, ["SMS"], ["SENT", "DELIVERED", "ACKED"]);
  const vols = count(summary.volunteer, ["WEBPUSH", "EXPO", "SMS"], ["SENT", "DELIVERED", "ACKED"]);

  return (
    <div className="panel" style={{ marginTop: 12 }}>
      <h2>Alert delivery</h2>
      <p>
        {ack
          ? `${ack} has seen your alert.`
          : "Waiting for a guardian to confirm they have seen your alert."}
      </p>
      <ul style={{ margin: "8px 0 0", paddingLeft: 18 }}>
        <li>
          Guardian notifications: {push.matching}/{push.total} sent
          {delivered.matching > 0 ? `, ${delivered.matching} received on device` : ""}
        </li>
        <li>
          Guardian SMS: {sms.matching}/{sms.total} sent
        </li>
        <li>Nearby volunteers alerted: {vols.matching}</li>
      </ul>
    </div>
  );
}
