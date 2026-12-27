import { describe, expect, it } from "vitest";
import { cliModelName, cliProviderForModel, isCliModel } from "./cliProviders";

describe("subscription CLI model ids", () => {
  it.each([
    ["codex-subscription/default", "codex-subscription", "default"],
    ["claude-subscription/sonnet", "claude-subscription", "sonnet"],
  ])("recognizes %s", (id, provider, model) => {
    expect(isCliModel(id)).toBe(true);
    expect(cliProviderForModel(id)).toBe(provider);
    expect(cliModelName(id)).toBe(model);
  });

  it("does not classify hosted models as CLI models", () => {
    expect(isCliModel("gpt-6-astra")).toBe(false);
    expect(cliProviderForModel("gpt-6-astra")).toBeUndefined();
  });
});
