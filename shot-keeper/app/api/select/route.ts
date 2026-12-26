import { requireIdentity } from "../../../cursor/identity";
import { GROK_MODEL, selectWithGrok } from "../../../lib/grok";
import { allowRequest } from "../../../lib/rate";
import { parseFrames } from "../../../lib/validate";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

function json(body: unknown, status = 200): Response {
  return Response.json(body, {
    status,
    headers: { "cache-control": "private, no-store" },
  });
}

function allowedSite(request: Request): boolean {
  const site = request.headers.get("sec-fetch-site");
  return site == null || site === "same-origin" || site === "none";
}

export async function GET(request: Request): Promise<Response> {
  if (!allowedSite(request)) return json({ error: "bad_request" }, 403);
  const identity = await requireIdentity(request);
  if (identity instanceof Response) return identity;
  return json({
    configured: Boolean(process.env.XAI_API_KEY),
    model: GROK_MODEL,
  });
}

export async function POST(request: Request): Promise<Response> {
  if (!allowedSite(request)) return json({ error: "bad_request" }, 403);
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(declared) && declared > 4_000_000) return json({ error: "too_large" }, 413);

  const identity = await requireIdentity(request);
  if (identity instanceof Response) return identity;
  if (!allowRequest(identity.sub)) return json({ error: "quota" }, 429);

  const apiKey = process.env.XAI_API_KEY;
  if (!apiKey) return json({ error: "no_key", model: GROK_MODEL }, 503);

  let text: string;
  try {
    text = await request.text();
  } catch {
    return json({ error: "bad_request" }, 400);
  }
  if (text.length > 4_000_000) return json({ error: "too_large" }, 413);

  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return json({ error: "bad_request" }, 400);
  }
  const frames = parseFrames(body);
  if (!frames) return json({ error: "bad_request" }, 400);
  const eyesChecked =
    Boolean(body && typeof body === "object" && (body as { eyesChecked?: unknown }).eyesChecked === true);

  try {
    const outcome = await selectWithGrok(frames, apiKey, eyesChecked);
    return json({
      mode: "grok",
      model: GROK_MODEL,
      summary: outcome.selection.summary,
      frames: outcome.selection.frames,
      picks: outcome.selection.picks,
      requested: outcome.requested,
      adjusted: outcome.selection.adjusted,
      notice: outcome.selection.notice,
      usage: outcome.usage,
    });
  } catch (error) {
    if (error instanceof Error && error.message === "busy") return json({ error: "busy" }, 429);
    return json({ error: "upstream", model: GROK_MODEL }, 502);
  }
}
