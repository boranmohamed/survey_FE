import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  confirmSurveyPreference,
  disableSurveyPreference,
  editSurveyPreference,
  listSurveyPreferences,
  MemoryDecisionRequiredError,
  memoryCategoryLabel,
  memoryDecisionCopy,
  memoryDecisionDisplayLabel,
  memorySelectionConflictMessage,
  memoryScopeLabel,
  memoryValueLabel,
  memoryValuesEqual,
  selectedMemoryPayload,
  suggestSurveyPreferences,
  throwIfMemoryDecisionRequired,
} from "./surveyMemory";

test("empty selection preserves the baseline request shape", () => {
  assert.deepEqual(selectedMemoryPayload([]), {});
});

test("Generate Memory capability is omitted when the frontend feature flag is off", () => {
  const source = readFileSync(new URL("./surveyMemory.ts", import.meta.url), "utf8");
  assert.match(source, /if \(!isSurveyMemoryEnabled\(\)\) return \{\};/);
  assert.match(source, /memory_preflight: true/);
});

test("selected memories are deduplicated and bounded", () => {
  const ids = ["a", "a", "b", "c", "d", "e", "f", "g"];
  assert.deepEqual(selectedMemoryPayload(ids), {
    selected_memory_ids: ["a", "b", "c", "d", "e", "f"],
  });
});

test("same-category Memory values have a deterministic conflict UX contract", () => {
  assert.equal(memoryValuesEqual("formal", "formal"), true);
  assert.equal(memoryValuesEqual("formal", "conversational"), false);
  assert.equal(memorySelectionConflictMessage("tone"), "Choose one tone preference for this survey.");
  const dialog = readFileSync(
    new URL("../components/SurveyMemoryDecisionDialog.tsx", import.meta.url),
    "utf8",
  );
  assert.match(dialog, /candidate\.category === memory\.category/);
  assert.match(dialog, /memory-selection-conflict/);
  assert.match(dialog, /role="alert"/);
});

test("suggestion remains advisory and list hides disabled preferences", async () => {
  const originalFetch = globalThis.fetch;
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, init });
    if (url.endsWith("/suggestions")) {
      return new Response(
        JSON.stringify({
          candidates: [
            { category: "tone", value: "formal" },
            { category: "question_type_mix", value: "mostly_closed" },
          ],
          persisted: false,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }
    return new Response(
      JSON.stringify({
        preferences: [
          {
            memory_id: "enabled",
            category: "tone",
            value: "formal",
            enabled: true,
            provenance: "user_confirmed",
            created_at: "now",
            updated_at: "now",
          },
          {
            memory_id: "disabled",
            category: "rating_scale",
            value: "5_point",
            enabled: false,
            provenance: "user_confirmed",
            created_at: "now",
            updated_at: "now",
          },
        ],
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  }) as typeof fetch;

  try {
    assert.deepEqual(
      await suggestSurveyPreferences("Use a formal tone for all future surveys."),
      [
        { category: "tone", value: "formal" },
        { category: "question_type_mix", value: "mostly_closed" },
      ],
    );
    assert.deepEqual((await listSurveyPreferences()).map((item) => item.memory_id), [
      "enabled",
    ]);
    assert.equal(calls[0].init?.method, "POST");
    assert.deepEqual(JSON.parse(String(calls[0].init?.body)), {
      original_request: "Use a formal tone for all future surveys.",
    });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("V1.1 confirmation preserves exact constraint values and scope", async () => {
  const originalFetch = globalThis.fetch;
  let submitted: unknown;
  const candidate = {
    kind: "constraint" as const,
    category: "forbidden_question_types" as const,
    value: ["text_area", "text_field"],
    scope_type: "scoped" as const,
    scope_label: "Parent surveys",
  };
  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    submitted = JSON.parse(String(init?.body));
    return new Response(JSON.stringify({
      preference: {
        ...candidate,
        memory_id: "constraint-id",
        enabled: true,
        provenance: "user_confirmed",
        created_at: "now",
        updated_at: "now",
      },
    }), { status: 200, headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;

  try {
    const saved = await confirmSurveyPreference(candidate);
    assert.deepEqual(submitted, candidate);
    assert.deepEqual(saved.value, ["text_area", "text_field"]);
    assert.equal(memoryCategoryLabel(candidate.category), "Never use");
    assert.equal(memoryValueLabel(candidate.value), "Text area questions, Short text questions");
    assert.equal(memoryScopeLabel(candidate), "Parent surveys");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("required country demographic has a distinct bounded UI contract", () => {
  assert.equal(memoryCategoryLabel("required_demographics"), "Required respondent fields");
  assert.equal(memoryValueLabel(["country"]), "Country");
  const source = readFileSync(new URL("../components/SurveyMemorySuggestionButton.tsx", import.meta.url), "utf8");
  assert.match(source, /candidate\.category === "required_demographics"/);
  assert.match(source, /DEMOGRAPHIC_FIELDS\.map/);
});

test("must-include question memory has localized yes/no display and editor contracts", () => {
  const value = [{
    intent: "whether the respondent has visited Petra",
    answer_format: "yes_no" as const,
    response_required: false,
  }];
  const candidate = {
    kind: "constraint" as const,
    category: "must_include_questions" as const,
    value,
    scope_type: "scoped" as const,
    scope_label: "Surveys about Jordan",
  };
  assert.equal(memoryCategoryLabel(candidate.category), "Required questions");
  assert.equal(memoryValueLabel(value), "Ask whether the respondent has visited Petra (Yes/No)");
  assert.equal(memoryDecisionDisplayLabel(candidate), "Ask whether the respondent has visited Petra (Yes/No)");
  assert.equal(memoryScopeLabel(candidate), "Surveys about Jordan");
  const source = readFileSync(new URL("../components/SurveyMemorySuggestionButton.tsx", import.meta.url), "utf8");
  assert.match(source, /candidate\.category === "must_include_questions"/);
  assert.match(source, /Required question intent/);
  assert.match(source, /Respondent must answer/);
  assert.match(source, /Answer format: Yes \/ No/);
});

test("edit sends only the exact confirmed value and scope and returns backend truth", async () => {
  const originalFetch = globalThis.fetch;
  let requestedUrl = "";
  let requestedMethod = "";
  let submitted: unknown;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    requestedUrl = String(input);
    requestedMethod = String(init?.method);
    submitted = JSON.parse(String(init?.body));
    return new Response(JSON.stringify({
      preference: {
        memory_id: "owned memory/id",
        kind: "constraint",
        category: "max_pages",
        value: 3,
        scope_type: "scoped",
        scope_label: "Employee surveys",
        enabled: true,
        provenance: "user_confirmed",
        created_at: "before",
        updated_at: "after",
      },
    }), { status: 200, headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;

  try {
    const updated = await editSurveyPreference("owned memory/id", {
      value: 3, scope_type: "scoped", scope_label: "Employee surveys",
    });
    assert.match(requestedUrl, /preferences\/owned%20memory%2Fid$/);
    assert.equal(requestedMethod, "PATCH");
    assert.deepEqual(submitted, { value: 3, scope_type: "scoped", scope_label: "Employee surveys" });
    assert.equal(updated.value, 3);
    assert.equal(updated.scope_label, "Employee surveys");
  } finally { globalThis.fetch = originalFetch; }
});

test("disable uses the soft-delete contract and mutation failures reject", async () => {
  const originalFetch = globalThis.fetch;
  const calls: Array<{ url: string; method: string }> = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: String(input), method: String(init?.method) });
    if (String(input).endsWith("/will-fail")) {
      return new Response(JSON.stringify({ detail: { error: { message: "Owned preference was not changed." } } }), {
        status: 409, headers: { "Content-Type": "application/json" },
      });
    }
    return new Response(JSON.stringify({ disabled: true }), {
      status: 200, headers: { "Content-Type": "application/json" },
    });
  }) as typeof fetch;

  try {
    await disableSurveyPreference("owned-id");
    assert.deepEqual(calls[0], { url: calls[0].url, method: "DELETE" });
    assert.match(calls[0].url, /preferences\/owned-id$/);
    await assert.rejects(
      editSurveyPreference("will-fail", { value: "formal" }),
      /Owned preference was not changed/,
    );
  } finally { globalThis.fetch = originalFetch; }
});

test("an expired Memory session produces an actionable message", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () => new Response(JSON.stringify({
    error: { code: "AUTH_INVALID_TOKEN", message: "Invalid or expired token." },
  }), { status: 401, headers: { "Content-Type": "application/json" } })) as typeof fetch;

  try {
    await assert.rejects(
      listSurveyPreferences(),
      /saved Memory session expired.*Restart the local frontend/i,
    );
  } finally { globalThis.fetch = originalFetch; }
});

test("saved-memory manager exposes edit/remove without running semantic discovery", () => {
  const source = readFileSync(new URL("../components/SurveyMemorySuggestionButton.tsx", import.meta.url), "utf8");
  assert.match(source, /aria-label={`Edit \$\{memoryCategoryLabel\(memory\.category\)\}`}/);
  assert.match(source, /aria-label={`Remove \$\{memoryCategoryLabel\(memory\.category\)\}`}/);
  assert.match(source, /saved-memory-edit-form/);
  assert.match(source, /saved-memory-remove-confirmation/);
  assert.match(source, /Manage saved survey Memory/);
  assert.doesNotMatch(source, /suggestSurveyPreferences\(/);
  assert.doesNotMatch(source, /recommendSurveyPreferences\(/);
});

test("one and multiple new suggestions use compact save copy", () => {
  assert.deepEqual(memoryDecisionCopy(1, 0), {
    title: "Remember this?",
    primaryAction: "Save & continue",
    showSections: false,
  });
  assert.deepEqual(memoryDecisionCopy(2, 0), {
    title: "Remember these?",
    primaryAction: "Save & continue",
    showSections: false,
  });
});

test("an existing recommendation uses compact apply copy", () => {
  assert.deepEqual(memoryDecisionCopy(0, 1), {
    title: "Use saved preference?",
    primaryAction: "Use & continue",
    showSections: false,
  });
});

test("new and existing choices remain visibly distinct without explanatory paragraphs", () => {
  assert.deepEqual(memoryDecisionCopy(1, 1), {
    title: "Before we generate",
    primaryAction: "Continue",
    showSections: true,
  });
});

test("decision labels present structured values in human-friendly language", () => {
  const base = { kind: "preference" as const, scope_type: "scoped" as const, scope_label: "Example surveys" };
  assert.equal(memoryDecisionDisplayLabel({ ...base, category: "tone", value: "conversational" }), "Friendly tone");
  assert.equal(memoryDecisionDisplayLabel({ ...base, category: "question_length", value: "concise" }), "Short questions");
  assert.equal(memoryDecisionDisplayLabel({ ...base, category: "demographics_placement", value: "end" }), "Demographics at the end");
  assert.equal(memoryDecisionDisplayLabel({ ...base, kind: "constraint", category: "max_pages", value: 2 }), "Maximum 2 pages");
  assert.equal(memoryDecisionDisplayLabel({ ...base, kind: "constraint", category: "required_demographics", value: ["country"] }), "Ask for country");
  assert.equal(memoryDecisionDisplayLabel({ ...base, kind: "constraint", category: "forbidden_question_types", value: ["text_area", "text_field"] }), "No open-text questions");
  assert.equal(memoryDecisionDisplayLabel({
    ...base,
    kind: "constraint",
    category: "must_include_questions",
    value: [{ intent: "whether the respondent has visited Petra", answer_format: "yes_no", response_required: false }],
  }), "Ask whether the respondent has visited Petra (Yes/No)");
});

test("decision presentation mapping does not mutate backend structured values", () => {
  const candidate = {
    kind: "constraint" as const,
    category: "forbidden_question_types" as const,
    value: ["text_area", "text_field"],
    scope_type: "scoped" as const,
    scope_label: "Middle East surveys",
  };
  const before = structuredClone(candidate);
  assert.equal(memoryDecisionDisplayLabel(candidate), "No open-text questions");
  assert.deepEqual(candidate, before);
});

test("Generate decision dialog keeps behavior safe and the layout compact", () => {
  const source = readFileSync(new URL("../components/SurveyMemoryDecisionDialog.tsx", import.meta.url), "utf8");
  assert.match(source, /useState<Set<number>>\(new Set\(\)\)/);
  assert.match(source, /useState<Set<string>>\(new Set\(\)\)/);
  assert.match(source, /withSelections\s*\? preflight\.suggestions\.filter/);
  assert.match(source, /withSelections \? Array\.from\(recommendationIds\)\.slice\(0, 6\) : \[\]/);
  assert.match(source, /onClick=\{\(\) => void submit\(false\)\}/);
  assert.match(source, />\s*Skip\s*</);
  assert.match(source, /disabled=\{busy \|\| selectedCount === 0\}/);
  assert.match(source, /onOpenChange=\{\(open\) => \{ if \(!open && !busy\) onCancel\(\); \}\}/);
  assert.match(source, /max-h-\[70vh\] w-\[calc\(100vw-2rem\)\] max-w-md/);
  assert.match(source, /overflow-y-auto/);
  assert.match(source, /break-words/);
  assert.match(source, /DialogDescription className="sr-only"/);
  assert.match(source, /<Checkbox/);
  assert.doesNotMatch(source, /Optional choices for this survey/);
  assert.doesNotMatch(source, /Save only the reusable preferences/);
  assert.doesNotMatch(source, /Continue without Memory/);
  assert.doesNotMatch(source, /memoryCategoryLabel|memoryValueLabel/);
});

test("normal planning and approval use one immutable selected-memory snapshot", () => {
  const source = readFileSync(new URL("../pages/ConfigPage.tsx", import.meta.url), "utf8");
  assert.match(source, /const plannedMemoryIdsRef = useRef<string\[\]>\(\[\]\)/);
  assert.match(source, /const promptSnapshot = continuation\?\.promptSnapshot \?\? aiPrompt\.trim\(\)/);
  assert.match(source, /continuation\?\.selectedMemoryIds\.slice\(0, 6\) \?\? \[\]/);
  assert.match(source, /plannedMemoryIdsRef\.current = selectedMemoryIdsForRequest/);
  assert.match(source, /selected_memory_ids: \[\.\.\.plannedMemoryIdsRef\.current\]/);
});

test("stale Generate preflight cannot replace or continue a changed prompt", () => {
  const source = readFileSync(new URL("../pages/ConfigPage.tsx", import.meta.url), "utf8");
  assert.match(source, /if \(aiPrompt\.trim\(\) === promptSnapshot\)/);
  assert.match(source, /continuation && aiPrompt\.trim\(\) !== promptSnapshot/);
  assert.match(source, /setAiPrompt\(e\.target\.value\);\s*setMemoryPreflight\(null\)/);
  assert.match(source, /prompt_fingerprint: continuation\.preflight\.prompt_fingerprint/);
});

test("dialog close restores keyboard focus to the preference trigger", () => {
  const source = readFileSync(new URL("../components/SurveyMemorySuggestionButton.tsx", import.meta.url), "utf8");
  assert.match(source, /const triggerRef = useRef<HTMLButtonElement>\(null\)/);
  assert.match(source, /ref=\{triggerRef\}/);
  assert.match(source, /onCloseAutoFocus=\{\(event\) =>/);
  assert.match(source, /triggerRef\.current\?\.focus\(\)/);
});

test("saved-memory management surfaces sanitized backend errors", () => {
  const source = readFileSync(
    new URL("../components/SurveyMemorySuggestionButton.tsx", import.meta.url),
    "utf8",
  );
  assert.match(source, /setCheckError\(error instanceof Error \? error\.message/);
  assert.match(source, /checkError \|\| "Saved Memory could not be loaded\."/);
  assert.match(source, /Nothing was changed\./);
});

test("decision-required Generate responses are represented by a dedicated non-error UX signal", () => {
  const preflight = {
    prompt_fingerprint: "a".repeat(64),
    suggestions: [],
    recommendations: [],
    persisted: false as const,
    applied: false as const,
    preflight_ms: 1,
  };
  assert.throws(
    () => throwIfMemoryDecisionRequired({ memory_decision_required: true, memory: preflight }),
    (error) => error instanceof MemoryDecisionRequiredError && error.preflight === preflight,
  );
  assert.doesNotThrow(() => throwIfMemoryDecisionRequired({ status: "success" }));
});

test("Generate flow guards rapid submission and keeps decisions request-local", () => {
  const config = readFileSync(new URL("../pages/ConfigPage.tsx", import.meta.url), "utf8");
  const dialog = readFileSync(new URL("../components/SurveyMemoryDecisionDialog.tsx", import.meta.url), "utf8");
  assert.match(config, /const generateInFlightRef = useRef\(false\)/);
  assert.match(config, /if \(generateInFlightRef\.current\) return/);
  assert.match(dialog, /const submittingRef = useRef\(false\)/);
  assert.match(dialog, /busy \|\| submittingRef\.current/);
  assert.doesNotMatch(config, /localStorage\.setItem\([^\n]*selected_memory_ids/);
});

test("saved Memory management requests have a bounded abort and honest timeout copy", () => {
  const source = readFileSync(new URL("./surveyMemory.ts", import.meta.url), "utf8");
  assert.match(source, /const controller = new AbortController\(\)/);
  assert.match(source, /VITE_SURVEY_MEMORY_REQUEST_TIMEOUT_MS/);
  assert.match(source, /signal: controller\.signal/);
  assert.match(source, /clearTimeout\(timer\)/);
  assert.match(source, /outcome is unknown; refresh saved Memory before retrying\./);
});

test("saved Memory management aborts a stalled request and never reports success", async () => {
  const originalFetch = globalThis.fetch;
  const originalSetTimeout = globalThis.setTimeout;
  const originalClearTimeout = globalThis.clearTimeout;
  globalThis.setTimeout = ((callback: TimerHandler) => {
    queueMicrotask(() => (callback as () => void)());
    return 1 as unknown as ReturnType<typeof setTimeout>;
  }) as typeof setTimeout;
  globalThis.clearTimeout = (() => undefined) as typeof clearTimeout;
  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) =>
    new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => {
        reject(new DOMException("aborted", "AbortError"));
      }, { once: true });
    })) as typeof fetch;

  try {
    await assert.rejects(
      listSurveyPreferences(),
      /saved Memory request timed out\. Its outcome is unknown; refresh saved Memory before retrying\./,
    );
  } finally {
    globalThis.fetch = originalFetch;
    globalThis.setTimeout = originalSetTimeout;
    globalThis.clearTimeout = originalClearTimeout;
  }
});

test("normal and fast Generate callers opt into the same backend-owned handshake", () => {
  const planner = readFileSync(new URL("./plannerBackend.ts", import.meta.url), "utf8");
  const fast = readFileSync(new URL("./anomalyBackend.ts", import.meta.url), "utf8");
  const config = readFileSync(new URL("../pages/ConfigPage.tsx", import.meta.url), "utf8");
  assert.match(config, /generateMemoryPayload\(/);
  assert.equal((config.match(/\.\.\.memoryPayload/g) ?? []).length, 2);
  assert.match(planner, /throwIfMemoryDecisionRequired\(finalJson\)/);
  assert.match(fast, /throwIfMemoryDecisionRequired\(finalJson\)/);
});

test("production server startup does not depend on import.meta in the CommonJS bundle", () => {
  const source = readFileSync(new URL("../../../server/index.ts", import.meta.url), "utf8");
  assert.doesNotMatch(source, /fileURLToPath\(import\.meta\.url\)/);
  assert.match(source, /resolve\(process\.argv\[1\] \|\| process\.cwd\(\)\)/);
});

test("server imports are declared directly for clean non-hoisted installs", () => {
  const manifest = JSON.parse(
    readFileSync(new URL("../../../package.json", import.meta.url), "utf8"),
  );
  assert.equal(manifest.dependencies.nanoid, "^3.3.11");
  assert.equal(manifest.devDependencies["@types/pg"], "^8.11.6");
});

test("server logs never expose an OpenAI credential prefix", () => {
  const source = readFileSync(new URL("../../../server/routes.ts", import.meta.url), "utf8");
  assert.doesNotMatch(source, /apiKey\.(substring|slice)\(/);
  assert.match(source, /OpenAI API key detected/);
});
