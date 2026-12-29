import type { SupabaseClient } from "@supabase/supabase-js";
import { STATUSES } from "../statuses";

/**
 * The tools the assistant may call.
 *
 * Three rules hold for every tool here, whatever the model asks for:
 *
 * 1. The organization comes from the page the user is on (`ctx.orgId`), never
 *    from the model. No tool accepts an organization id, and unknown
 *    arguments are rejected, so the model cannot point a tool at another
 *    tenant.
 * 2. Queries run on the signed-in user's Supabase client, so row-level
 *    security decides what comes back. The assistant has no key of its own.
 * 3. A tool that changes data does not change it. It returns a proposal that
 *    the user has to confirm, and the confirmed change again runs as that
 *    user.
 */

export type ToolContext = { supabase: SupabaseClient; orgId: string; userId: string };

export type Proposal = {
  tool: "set_request_status";
  input: { id: string; status: (typeof STATUSES)[number] };
  summary: string;
};

export type ToolOutcome = { content: string; isError?: boolean; proposal?: Proposal };

export type ToolSpec = {
  name: string;
  description: string;
  input_schema: {
    type: "object";
    properties: Record<string, unknown>;
    required: string[];
    additionalProperties: false;
  };
};

type Tool = ToolSpec & {
  /** Returns an error message, or null when the input is acceptable. */
  check: (input: Record<string, unknown>) => string | null;
  run: (ctx: ToolContext, input: Record<string, unknown>) => Promise<ToolOutcome>;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const isStatus = (v: unknown): v is (typeof STATUSES)[number] =>
  typeof v === "string" && (STATUSES as readonly string[]).includes(v);

const failed = (message: string): ToolOutcome => ({ content: message, isError: true });

const tools: Tool[] = [
  {
    name: "search_documents",
    description:
      "Search this organization's knowledge base. Returns up to 5 articles the current user is allowed to read.",
    input_schema: {
      type: "object",
      properties: { query: { type: "string", description: "Search words" } },
      required: ["query"],
      additionalProperties: false,
    },
    check: (i) =>
      typeof i.query === "string" && i.query.trim().length > 0 && i.query.length <= 200
        ? null
        : "query must be a string of 1 to 200 characters",
    run: async (ctx, i) => {
      const { data, error } = await ctx.supabase
        .from("documents")
        .select("id, title, body")
        .eq("org_id", ctx.orgId)
        .textSearch("fts", String(i.query), { type: "websearch", config: "english" })
        .limit(5);
      if (error) return failed("The search failed.");
      return { content: JSON.stringify(data ?? []) };
    },
  },
  {
    name: "list_requests",
    description:
      "List this organization's requests, newest first (up to 20). Optionally filter by status.",
    input_schema: {
      type: "object",
      properties: { status: { type: "string", enum: [...STATUSES] } },
      required: [],
      additionalProperties: false,
    },
    check: (i) => (i.status === undefined || isStatus(i.status) ? null : "unknown status"),
    run: async (ctx, i) => {
      let query = ctx.supabase
        .from("requests")
        .select("id, title, status, is_public, created_at")
        .eq("org_id", ctx.orgId)
        .order("created_at", { ascending: false })
        .limit(20);
      if (isStatus(i.status)) query = query.eq("status", i.status);
      const { data, error } = await query;
      if (error) return failed("The list could not be loaded.");
      return { content: JSON.stringify(data ?? []) };
    },
  },
  {
    name: "get_request",
    description: "Read one request of this organization, with its comments.",
    input_schema: {
      type: "object",
      properties: { id: { type: "string", description: "Request id (UUID)" } },
      required: ["id"],
      additionalProperties: false,
    },
    check: (i) => (typeof i.id === "string" && UUID.test(i.id) ? null : "id must be a UUID"),
    run: async (ctx, i) => {
      const { data: request } = await ctx.supabase
        .from("requests")
        .select("id, title, body, status, is_public, created_at")
        .eq("org_id", ctx.orgId)
        .eq("id", String(i.id))
        .maybeSingle();
      if (!request) return failed("No such request in this organization.");
      const { data: comments } = await ctx.supabase
        .from("comments")
        .select("body, is_internal, created_at")
        .eq("request_id", request.id)
        .order("created_at")
        .limit(50);
      return { content: JSON.stringify({ ...request, comments: comments ?? [] }) };
    },
  },
  {
    name: "set_request_status",
    description:
      "Propose a new status for a request. This does not change anything: the user is shown the proposal and decides.",
    input_schema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Request id (UUID)" },
        status: { type: "string", enum: [...STATUSES] },
      },
      required: ["id", "status"],
      additionalProperties: false,
    },
    check: (i) =>
      typeof i.id !== "string" || !UUID.test(i.id)
        ? "id must be a UUID"
        : isStatus(i.status)
          ? null
          : "unknown status",
    run: async (ctx, i) => {
      const { data: request } = await ctx.supabase
        .from("requests")
        .select("id, title, status")
        .eq("org_id", ctx.orgId)
        .eq("id", String(i.id))
        .maybeSingle();
      if (!request) return failed("No such request in this organization.");
      const status = i.status as (typeof STATUSES)[number];
      return {
        content: "Proposal recorded. Nothing has been changed; the user will be asked to confirm.",
        proposal: {
          tool: "set_request_status",
          input: { id: request.id, status },
          summary: `Change "${request.title}" from ${request.status} to ${status}`,
        },
      };
    },
  },
];

const byName = new Map(tools.map((t) => [t.name, t]));

export const toolSpecs: ToolSpec[] = tools.map(({ name, description, input_schema }) => ({
  name,
  description,
  input_schema,
}));

/** Validates and runs one tool call. Never throws; a bad call is an error result. */
export async function callTool(ctx: ToolContext, name: string, input: unknown): Promise<ToolOutcome> {
  const tool = byName.get(name);
  if (!tool) return failed(`Unknown tool: ${name.slice(0, 60)}`);
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    return failed("Tool input must be an object.");
  }
  const args = input as Record<string, unknown>;
  const extra = Object.keys(args).filter((k) => !(k in tool.input_schema.properties));
  if (extra.length) return failed(`Unexpected argument: ${extra[0].slice(0, 60)}`);
  const problem = tool.check(args);
  if (problem) return failed(problem);
  try {
    return await tool.run(ctx, args);
  } catch {
    return failed("The tool failed.");
  }
}

/**
 * Carries out a proposal the user confirmed. It is validated again, because
 * it has been to the browser and back, and it runs as the user: if their role
 * does not allow the change, the database refuses it here.
 */
export async function applyProposal(
  ctx: ToolContext,
  proposal: { tool: string; input: unknown },
): Promise<{ ok: boolean; message: string }> {
  const input = proposal.input as Record<string, unknown> | null;
  if (
    proposal.tool !== "set_request_status" ||
    !input ||
    typeof input.id !== "string" ||
    !UUID.test(input.id) ||
    !isStatus(input.status)
  ) {
    return { ok: false, message: "That proposal is not valid." };
  }
  const { data, error } = await ctx.supabase
    .from("requests")
    .update({ status: input.status })
    .eq("org_id", ctx.orgId)
    .eq("id", input.id)
    .select("id");
  if (error || !data?.length) {
    return { ok: false, message: "Your role does not allow this change." };
  }
  return { ok: true, message: `Status changed to ${input.status}.` };
}
