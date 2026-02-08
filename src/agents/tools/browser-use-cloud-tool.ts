import { sleep } from "../../utils.js";
import { BrowserUseCloudToolSchema } from "./browser-use-cloud-tool.schema.js";
import { type AnyAgentTool, jsonResult, readNumberParam, readStringParam } from "./common.js";
import { readResponseText, withTimeout } from "./web-shared.js";

const BROWSER_USE_API_BASE_URL = "https://api.browser-use.com";
const POLL_INTERVAL_MS = 3_000;
const DEFAULT_TIMEOUT_MINUTES = 5;
const MAX_TIMEOUT_MINUTES = 15;
const DEFAULT_REQUEST_TIMEOUT_MS = 30_000;

type BrowserUseCreateTaskResponse = {
  id?: unknown;
  taskId?: unknown;
  sessionId?: unknown;
  session_id?: unknown;
};

type BrowserUseTaskStatusResponse = {
  status?: unknown;
  isSuccess?: unknown;
  output?: unknown;
  sessionId?: unknown;
  session_id?: unknown;
  steps?: unknown;
};

function resolveApiKey(): string | undefined {
  const raw = (process.env.BROWSER_USE_API_KEY ?? "").trim();
  return raw || undefined;
}

function missingApiKeyPayload() {
  return {
    error: "missing_browser_use_api_key",
    message:
      "browser_task needs a Browser Use API key. Set BROWSER_USE_API_KEY in the Gateway environment.",
  };
}

function resolveTimeoutMinutes(value: unknown): number {
  const parsed =
    typeof value === "number" && Number.isFinite(value) ? value : DEFAULT_TIMEOUT_MINUTES;
  const clamped = Math.min(MAX_TIMEOUT_MINUTES, Math.max(0, parsed));
  return clamped > 0 ? clamped : DEFAULT_TIMEOUT_MINUTES;
}

function resolveTaskId(data: BrowserUseCreateTaskResponse): string {
  const id =
    typeof data.id === "string" ? data.id : typeof data.taskId === "string" ? data.taskId : "";
  if (!id.trim()) {
    throw new Error("browser_task create failed: missing task id");
  }
  return id.trim();
}

function resolveSessionId(data: { sessionId?: unknown; session_id?: unknown }): string | undefined {
  const sessionId =
    typeof data.sessionId === "string"
      ? data.sessionId.trim()
      : typeof data.session_id === "string"
        ? data.session_id.trim()
        : "";
  return sessionId || undefined;
}

function resolveStatus(value: unknown): string {
  return typeof value === "string" ? value.trim().toLowerCase() : "";
}

function resolveStepsTaken(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

async function fetchJson<T>(params: {
  apiKey: string;
  method: "GET" | "POST";
  path: string;
  body?: unknown;
  timeoutMs?: number;
}): Promise<T> {
  const res = await fetch(`${BROWSER_USE_API_BASE_URL}${params.path}`, {
    method: params.method,
    headers: {
      "Content-Type": "application/json",
      "X-Browser-Use-API-Key": params.apiKey,
    },
    body: params.body ? JSON.stringify(params.body) : undefined,
    signal: withTimeout(undefined, params.timeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS),
  });

  if (!res.ok) {
    const detail = await readResponseText(res);
    throw new Error(`Browser Use API error (${res.status}): ${detail || res.statusText}`);
  }

  return (await res.json()) as T;
}

export function createBrowserUseCloudTool(): AnyAgentTool {
  return {
    label: "Browser Task",
    name: "browser_task",
    description: "Run a browser-use cloud v2 task (creates a task, then polls until completion).",
    parameters: BrowserUseCloudToolSchema,
    execute: async (_toolCallId, args) => {
      const apiKey = resolveApiKey();
      if (!apiKey) {
        return jsonResult(missingApiKeyPayload());
      }

      const params = args as Record<string, unknown>;
      const task = readStringParam(params, "task", { required: true });
      const session_id = readStringParam(params, "session_id");
      const timeout_minutes = resolveTimeoutMinutes(readNumberParam(params, "timeout_minutes"));

      const startedAt = Date.now();
      const deadline = startedAt + timeout_minutes * 60_000;

      const createBody: Record<string, unknown> = { task };
      if (session_id) {
        // API expects sessionId (camelCase). Include snake_case for compatibility with the tool params.
        createBody.sessionId = session_id;
        createBody.session_id = session_id;
      }

      const created = await fetchJson<BrowserUseCreateTaskResponse>({
        apiKey,
        method: "POST",
        path: "/api/v2/tasks",
        body: createBody,
        timeoutMs: Math.min(DEFAULT_REQUEST_TIMEOUT_MS, Math.max(1, deadline - Date.now())),
      });

      const taskId = resolveTaskId(created);
      const initialSessionId = resolveSessionId(created) ?? session_id;

      let last: BrowserUseTaskStatusResponse | null = null;
      while (true) {
        const remainingMs = deadline - Date.now();
        if (remainingMs <= 0) {
          return jsonResult({
            output: last?.output ?? "Timed out waiting for browser-use task.",
            is_success: false,
            session_id: resolveSessionId(last ?? {}) ?? initialSessionId,
            steps_taken: resolveStepsTaken(last?.steps),
          });
        }

        const data = await fetchJson<BrowserUseTaskStatusResponse>({
          apiKey,
          method: "GET",
          path: `/api/v2/tasks/${encodeURIComponent(taskId)}`,
          timeoutMs: Math.min(DEFAULT_REQUEST_TIMEOUT_MS, Math.max(1, remainingMs)),
        });
        last = data;

        const status = resolveStatus(data.status);
        if (status === "finished" || status === "failed" || status === "stopped") {
          const is_success =
            typeof data.isSuccess === "boolean"
              ? data.isSuccess
              : status === "finished"
                ? true
                : false;
          return jsonResult({
            output: data.output,
            is_success,
            session_id: resolveSessionId(data) ?? initialSessionId,
            steps_taken: resolveStepsTaken(data.steps),
          });
        }

        await sleep(POLL_INTERVAL_MS);
      }
    },
  };
}
