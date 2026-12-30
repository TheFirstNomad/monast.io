// Owner-only role management - how arbitrators and moderators get appointed.
//
// Authorised by a fresh owner-wallet signature (the same scheme as the treasury
// console), because roles are the root of trust for the dispute queue and must
// not depend on a role that does not exist yet.
//
// POST { action: "list" }
// POST { action: "grant" | "revoke", user_id, role }
// The email in the list is a read-only label; it never selects an account.
import { publicErrorBody, statusFromError } from "../_shared/http-error.ts";

import { createClient } from "npm:@supabase/supabase-js@2.45.0";
import { verifyAdmin } from "../_shared/admin-auth.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-admin-address, x-admin-timestamp, x-admin-signature",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_ROLE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const ROLES = ["admin", "arbitrator", "moderator", "user"];

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  try {
    const admin = createClient(SUPABASE_URL, SERVICE_ROLE);
    if (!(await verifyAdmin(req, admin))) return json({ error: "Forbidden" }, 403);

    const body = await req.json().catch(() => ({}));
    const action = String(body.action ?? "list");

    if (action === "list") {
      const { data: rows } = await admin
        .from("user_roles")
        .select("id, user_id, role, granted_at")
        .order("granted_at", { ascending: false });

      const enriched = [];
      for (const r of rows ?? []) {
        const { data: u } = await admin.auth.admin.getUserById(r.user_id);
        enriched.push({ ...r, email: u?.user?.email ?? null });
      }
      return json({ roles: enriched });
    }

    if (action !== "grant" && action !== "revoke") return json({ error: "Unknown action" }, 400);

    const role = String(body.role ?? "");
    if (!ROLES.includes(role)) return json({ error: `role must be one of ${ROLES.join(", ")}` }, 400);

    // Roles are granted to an exact account ID only. An email can be reused or
    // look alike, so it is never used to pick who receives a role.
    const userId = typeof body.user_id === "string" ? body.user_id.trim() : "";
    if (!/^[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$/.test(userId)) {
      return json({ error: "user_id is required" }, 400);
    }
    if (action === "grant") {
      const { data: target } = await admin.auth.admin.getUserById(userId);
      if (!target?.user) return json({ error: "No account found for that ID" }, 404);
    }

    if (action === "grant") {
      const { error } = await admin
        .from("user_roles")
        .upsert({ user_id: userId, role }, { onConflict: "user_id,role" });
      if (error) throw error;
      return json({ ok: true, user_id: userId, role, granted: true });
    }

    const { error } = await admin
      .from("user_roles")
      .delete()
      .eq("user_id", userId)
      .eq("role", role);
    if (error) throw error;
    return json({ ok: true, user_id: userId, role, granted: false });
  } catch (e) {
    console.error("admin-roles", e);
    return json(publicErrorBody(e, "admin-roles"), statusFromError(e));
  }
});

function json(b: unknown, status = 200) {
  return new Response(JSON.stringify(b), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}
