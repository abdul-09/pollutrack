// _shared/gemma.ts
//
// One function, two backends. GEMMA_PROVIDER env var picks which. Both
// paths take the same { prompt, tool, imageBase64? } input and return the
// same parsed function-call arguments, so switching providers is a config
// change, not a rewrite -- see PROMPT.md "Stack" for why this matters for
// the live demo (Ollama can't be reached from a deployed cloud function,
// only from Edge Functions running locally via `supabase functions serve`,
// so it's the wifi-outage fallback for the pitch, not the default).
//
// NOTE ON VERIFICATION: Gemma 4 and its hosting APIs postdate this code's
// knowledge cutoff. The request/response shapes below (Gemini REST
// camelCase field names for Google AI Studio; Ollama's /api/chat tool
// format) match publicly documented conventions at time of writing, but
// were not tested against a live endpoint in this environment -- test the
// very first call by hand (curl or the notebook in notebook/) before
// building anything on top of it, per plan.md's hour 1-3 checkpoint.

export interface ToolSchema {
  name: string;
  description: string;
  parameters: Record<string, unknown>; // JSON schema
}

export interface GemmaCallOptions {
  prompt: string;
  tool: ToolSchema;
  imageBase64?: string; // raw base64, no "data:image/...;base64," prefix
  imageMimeType?: string; // e.g. "image/jpeg"
}

// A hung request should fail loudly, not silently eat the function's
// entire wall-clock budget until Supabase force-kills it (that shows up
// as an opaque "WallClockTime" shutdown with near-zero CPU used). Worst
// case here is 2 attempts x 30s + a short backoff (~61s total), leaving
// margin under Supabase's Edge Function wall-clock limit for the rest of
// the function's own work (DB queries, upserts) -- verify against your
// project's actual limit if this still runs close to the edge.
const FETCH_TIMEOUT_MS = 30_000;
const MAX_ATTEMPTS = 2;
const RETRY_BASE_DELAY_MS = 1_000;

async function fetchWithTimeout(url: string, init: RequestInit): Promise<Response> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } catch (e) {
    if ((e as Error).name === "AbortError") {
      throw new Error(`Request to ${url} timed out after ${FETCH_TIMEOUT_MS}ms`);
    }
    throw e;
  } finally {
    clearTimeout(timeout);
  }
}

// Retries a hung or transiently-failing request. Gemma 4's hosted API is
// newly launched -- a 429 (rate limited) or a plain timeout under shared
// free-tier load is expected occasionally and should be retried, not
// treated as a hard failure. A 4xx that isn't 429 (bad request, bad auth)
// is not retried -- retrying won't fix a malformed request.
async function withRetry<T>(fn: () => Promise<T>): Promise<T> {
  let lastError: Error | undefined;
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    try {
      return await fn();
    } catch (e) {
      lastError = e as Error;
      const message = lastError.message;
      const isRetryable =
        message.includes("timed out") ||
        message.includes(" 429") ||
        message.includes(" 500") ||
        message.includes(" 502") ||
        message.includes(" 503");
      if (!isRetryable || attempt === MAX_ATTEMPTS) throw lastError;
      const delay = RETRY_BASE_DELAY_MS * 2 ** (attempt - 1);
      console.log(`[gemma] attempt ${attempt} failed (${message}), retrying in ${delay}ms`);
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }
  throw lastError;
}

export async function callGemmaFunction(
  opts: GemmaCallOptions,
): Promise<Record<string, unknown>> {
  const provider = (Deno.env.get("GEMMA_PROVIDER") ?? "google").toLowerCase();
  console.log(`[gemma] resolved provider: "${provider}" (raw env value: "${Deno.env.get("GEMMA_PROVIDER") ?? "<unset>"}")`);
  if (provider === "ollama") return withRetry(() => callOllama(opts));
  if (provider === "google") return withRetry(() => callGoogleAIStudio(opts));
  throw new Error(`Unknown GEMMA_PROVIDER "${provider}" -- expected "google" or "ollama"`);
}

// ---------------------------------------------------------------------
// Google AI Studio (Gemini REST API, generativelanguage.googleapis.com)
// ---------------------------------------------------------------------
async function callGoogleAIStudio(opts: GemmaCallOptions): Promise<Record<string, unknown>> {
  const apiKey = Deno.env.get("GOOGLE_AI_STUDIO_API_KEY");
  if (!apiKey) throw new Error("GOOGLE_AI_STUDIO_API_KEY is not set");
  const model = Deno.env.get("GEMMA_MODEL_GOOGLE") ?? "gemma-4-27b-it";

  const parts: Record<string, unknown>[] = [{ text: opts.prompt }];
  if (opts.imageBase64) {
    parts.push({
      inlineData: {
        mimeType: opts.imageMimeType ?? "image/jpeg",
        data: opts.imageBase64,
      },
    });
  }

  const body = {
    contents: [{ role: "user", parts }],
    tools: [{ functionDeclarations: [opts.tool] }],
    toolConfig: {
      functionCallingConfig: {
        mode: "ANY", // force a function call rather than free text
        allowedFunctionNames: [opts.tool.name],
      },
    },
  };

  const res = await fetchWithTimeout(
    `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    },
  );

  if (!res.ok) {
    throw new Error(`Google AI Studio error ${res.status}: ${await res.text()}`);
  }

  const data = await res.json();
  const parts_ = data.candidates?.[0]?.content?.parts ?? [];
  const functionCallPart = parts_.find((p: Record<string, unknown>) => "functionCall" in p);
  if (!functionCallPart) {
    throw new Error(
      `Gemma did not return a function call. Raw response: ${JSON.stringify(data).slice(0, 500)}`,
    );
  }
  const fc = functionCallPart.functionCall as { name: string; args: Record<string, unknown> };
  return fc.args;
}

// ---------------------------------------------------------------------
// Ollama (local, /api/chat) -- fallback path, only reachable when Edge
// Functions run locally.
// ---------------------------------------------------------------------
async function callOllama(opts: GemmaCallOptions): Promise<Record<string, unknown>> {
  const host = Deno.env.get("OLLAMA_HOST") ?? "http://localhost:11434";
  const model = Deno.env.get("GEMMA_MODEL_OLLAMA") ?? "gemma4:e4b";

  const message: Record<string, unknown> = { role: "user", content: opts.prompt };
  if (opts.imageBase64) {
    message.images = [opts.imageBase64];
  }

  const body = {
    model,
    messages: [message],
    tools: [
      {
        type: "function",
        function: {
          name: opts.tool.name,
          description: opts.tool.description,
          parameters: opts.tool.parameters,
        },
      },
    ],
    stream: false,
  };

  const res = await fetchWithTimeout(`${host}/api/chat`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

  if (!res.ok) {
    throw new Error(`Ollama error ${res.status}: ${await res.text()}`);
  }

  const data = await res.json();
  const toolCall = data.message?.tool_calls?.[0];
  if (!toolCall) {
    throw new Error(
      `Gemma (Ollama) did not return a tool call. Raw response: ${JSON.stringify(data).slice(0, 500)}`,
    );
  }
  const rawArgs = toolCall.function?.arguments;
  // Some Ollama versions return arguments as a JSON string, others as an
  // already-parsed object -- handle both.
  return typeof rawArgs === "string" ? JSON.parse(rawArgs) : rawArgs;
}