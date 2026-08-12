import { extractJson } from "./extract-json";
import { mockStream, type MockBehavior, type MockState } from "./anthropic-mock";

export interface GenerateInput {
  /** Drives the mock streaming client (see anthropic-mock.ts). */
  behavior: MockBehavior;
  /** Hands the finished draft to the next pipeline stage. May reject. */
  advanceToNextStage: () => Promise<void>;
  /** Returns true once the draft passes review. Scripted by callers/tests. */
  reviewPasses: (attempt: number) => boolean;
}

export interface GenerateResult {
  status: "ok" | "error";
  attempts: number;
}

const MAX_REVISIONS = 3;
const MAX_DRAFT_ATTEMPTS = 3;

function isRetryableDraftError(error: unknown): boolean {
  if (!(error instanceof Error)) {
    return false;
  }

  const status = (error as { status?: number }).status;
  return (
    status === 429 ||
    error instanceof SyntaxError ||
    error.message === "No fenced JSON block found"
  );
}

async function streamAndExtractDraft(
  behavior: MockBehavior,
  state: MockState,
): Promise<unknown> {
  let lastError: unknown;

  for (let attempt = 1; attempt <= MAX_DRAFT_ATTEMPTS; attempt += 1) {
    try {
      const text = await mockStream(behavior, state);
      return extractJson(text);
    } catch (error) {
      lastError = error;

      if (attempt === MAX_DRAFT_ATTEMPTS || !isRetryableDraftError(error)) {
        throw error;
      }
    }
  }

  throw lastError;
}

/**
 * Runs one content-generation pass: stream a draft, extract it, revise until it
 * passes review, then hand off to the next stage.
 *
 * This is a faithful (stripped-down) reproduction of the real pipeline — and it
 * ships with three real bugs from that pipeline. Your job is to fix them so the
 * test suite passes. See the README for the symptoms. (Do not edit the tests.)
 */
export async function generate(input: GenerateInput): Promise<GenerateResult> {
  const state: MockState = { calls: 0 };
  let attempt = 0;

  try {
    await streamAndExtractDraft(input.behavior, state);

    // Revise until the draft passes review, but stop after the configured cap.
    while (!input.reviewPasses(attempt)) {
      if (attempt >= MAX_REVISIONS) {
        return { status: "error", attempts: attempt };
      }

      attempt += 1;
    }

    await input.advanceToNextStage();

    return { status: "ok", attempts: attempt };
  } catch {
    return { status: "error", attempts: attempt };
  }
}

export { MAX_REVISIONS };
