"use client";

import { useEffect, useState } from "react";
import { PillButtonUI } from "@mike/ui";
import { SettingsDescription, SettingsLabel } from "./SettingsText";
import {
  getSubscriptionCliStatus,
  startSubscriptionCliLogin,
  type SubscriptionCliStatus,
} from "@/app/lib/mikeApi";
import { reportFault } from "@/app/lib/userFacingError";

/** Uses the official local CLIs. Mike never receives their OAuth tokens. */
export function SubscriptionCliSettings() {
  const [status, setStatus] = useState<SubscriptionCliStatus | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  useEffect(() => {
    void getSubscriptionCliStatus().then(setStatus).catch((error) => reportFault(error, { operation: "settings.keys" }));
  }, []);
  const login = async (provider: keyof SubscriptionCliStatus) => {
    setBusy(provider);
    try {
      await startSubscriptionCliLogin(provider);
    } catch (error) {
      reportFault(error, { operation: "settings.keys" });
    } finally {
      setBusy(null);
    }
  };
  return (
    <section aria-labelledby="subscription-cli-heading" className="space-y-3">
      <div>
        <div id="subscription-cli-heading"><SettingsLabel>Subscription sign-in</SettingsLabel></div>
        <SettingsDescription>
          Mike uses the official Codex or Claude Code CLI. OAuth credentials stay in that CLI’s secure account store.
        </SettingsDescription>
      </div>
      <div className="grid grid-cols-1 gap-3 @min-[32rem]:grid-cols-2">
        {(["codex-subscription", "claude-subscription"] as const).map((provider) => {
          const name = provider === "codex-subscription" ? "ChatGPT / Codex" : "Claude Code";
          return (
            <div key={provider} className="flex items-center justify-between gap-3 rounded-xl border border-gray-200 bg-white/60 px-4 py-3">
              <div className="min-w-0"><SettingsLabel>{name}</SettingsLabel><p className="text-xs text-gray-500">{status?.[provider] ? "CLI detected" : "CLI not detected"}</p></div>
              <PillButtonUI tone="blue" size="sm" disabled={!status?.[provider] || busy !== null} onClick={() => void login(provider)}>
                {busy === provider ? "Opening…" : "Sign in"}
              </PillButtonUI>
            </div>
          );
        })}
      </div>
    </section>
  );
}
