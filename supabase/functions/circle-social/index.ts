// Circle native Social Login (Google) support.
//
// Two actions, both callable without a Supabase session (the user has none yet):
//   - "deviceToken": proxies Circle POST /v1/w3s/users/social/token so the
//     browser SDK can start a Google social login. The CIRCLE_API_KEY never
//     leaves the server.
//   - "complete": called after the Circle SDK returns a userToken. Verifies the
//     token against Circle, provisions / syncs an SCA wallet on Arc, links the
//     Google email to a Supabase user and returns a one-time token the client
//     exchanges for a session.
//
// Self-custody (SIWE) sign-in is untouched by this function.
import { statusFromError } from "../_shared/http-error.ts";
import { fetchWithTimeout } from "../_shared/fetch-timeout.ts";
import { circleBlockchainId, defaultArcChainId } from "../_shared/arc-chains.ts";

import { createClient } from "npm:@supabase/supabase-js@2.45.0";
import { checkBucketRateLimit, checkGlobalBreaker, rateLimitBody } from "../_shared/user-rate-limit.ts";
import {
  type CircleWallet,
  clientIp,
  isValidDeviceId,
  pickActiveWallet,
  slimWallets,
  SOCIAL_DEVICE_LIMIT_PER_MINUTE,
  SOCIAL_IP_LIMIT_PER_MINUTE,
} from "../_shared/circle-social-guards.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const CIRCLE_BASE = "https://api.circle.com/v1/w3s";
const CIRCLE_API_KEY = Deno.env.get("CIRCLE_API_KEY")!;
const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_ROLE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

const SELF_CUSTODY_EMAIL_DOMAIN = "@wallet.monast.io";

// Wallets are created on the active settlement network. A live Circle key
// cannot create test-network wallets, so a stale testnet override is ignored.
const ACTIVE_BLOCKCHAIN = circleBlockchainId(defaultArcChainId());
const BLOCKCHAINS = (() => {
  const override = (Deno.env.get("CIRCLE_UCW_BLOCKCHAINS") ?? "")
    .split(",")
    .map((s) => s.trim().toUpperCase())
    .filter(Boolean);
  return override.length && override.every((b) => b === ACTIVE_BLOCKCHAIN)
    ? override
    : [ACTIVE_BLOCKCHAIN];
})();

// Before a sign-in points the profile at a different Circle wallet, keep the
// previous address on record so no wallet a user once held is ever lost.
// deno-lint-ignore no-explicit-any
async function archivePreviousWallet(admin: any, userId: string, newAddress: string) {
  const { data: prof } = await admin
    .from("profiles")
    .select("circle_wallet_address, circle_wallet_id")
    .eq("id", userId)
    .maybeSingle();
  const old = prof?.circle_wallet_address ? String(prof.circle_wallet_address).toLowerCase() : "";
  if (!old || old === String(newAddress).toLowerCase()) return;
  await admin.from("user_wallets").upsert(
    {
      user_id: userId,
      address: old,
      circle_wallet_id: prof?.circle_wallet_id ?? null,
      kind: "email_circle",
      chain_id: null,
      label: "Previous wallet",
      is_primary: false,
    },
    { onConflict: "user_id,address" },
  );
}

class CircleError extends Error {
  constructor(public path: string, public status: number, public code: string) {
    super(`Circle ${path} ${status} code ${code}`);
    this.name = "CircleError";
  }
}

async function circle(path: string, init: RequestInit = {}) {
  const res = await fetchWithTimeout(`${CIRCLE_BASE}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${CIRCLE_API_KEY}`,
      "Content-Type": "application/json",
      ...(init.headers ?? {}),
    },
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    // Only the path, status and provider code are safe to log or relay.
    const code = String((body as { code?: number | string })?.code ?? "unknown");
    console.error(`Circle ${path} ${res.status} code ${code}`);
    throw new CircleError(path, res.status, code);
  }
  return body;
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

const walletsUnavailable = () =>
  json(
    {
      error: "We could not reach your wallet just now. Please try again.",
      code: "wallet_lookup_failed",
      retryable: true,
    },
    502,
  );

/** Reads the caller's Circle wallets; null means the lookup failed (retry). */
async function fetchWallets(userToken: string): Promise<CircleWallet[] | null> {
  try {
    const res = await circle("/wallets", { method: "GET", headers: { "X-User-Token": userToken } });
    return slimWallets(res?.data?.wallets);
  } catch {
    return null;
  }
}

/** Proves the Circle session; null when Circle rejects the token. */
async function fetchCircleUserId(userToken: string): Promise<string | null> {
  try {
    const me = await circle("/user", { method: "GET", headers: { "X-User-Token": userToken } });
    return me?.data?.user?.id ?? me?.data?.id ?? null;
  } catch (e) {
    if (e instanceof CircleError && e.status >= 400 && e.status < 500) return null;
    throw e;
  }
}

/**
 * Records every wallet, then points the profile at the one on the active Arc
 * network that is LIVE. Returns it, or null when there is none yet.
 */
// deno-lint-ignore no-explicit-any
async function saveWallets(admin: any, userId: string, wallets: CircleWallet[]) {
  for (const w of wallets) {
    await admin.from("user_wallets").upsert(
      {
        user_id: userId,
        address: w.address.toLowerCase(),
        circle_wallet_id: w.id,
        kind: "email_circle",
        chain_id: null,
        label: w.blockchain,
        is_primary: false,
      },
      { onConflict: "user_id,address" },
    );
  }
  const active = pickActiveWallet(wallets, ACTIVE_BLOCKCHAIN);
  if (!active) return null;
  await archivePreviousWallet(admin, userId, active.address);
  await admin
    .from("profiles")
    .update({ circle_wallet_address: active.address, circle_wallet_id: active.id })
    .eq("id", userId);
  return active;
}

const SOCIAL_GLOBAL_LIMIT_PER_MINUTE = 300;
const GLOBAL_BREAKER_ACTIONS = new Set(["deviceToken", "complete"]);

/**
 * 20 a minute per client IP and 5 a minute per device, per action, plus a
 * 300-a-minute ceiling across all callers for deviceToken and complete.
 * Refuses (503) when the limiter itself is unavailable.
 */
// deno-lint-ignore no-explicit-any
async function socialRateLimit(admin: any, req: Request, action: string, deviceId: string | null) {
  const endpoint = `circle-social-${action}`;
  // deno-lint-ignore no-explicit-any
  const refuse = (r: any) => json(rateLimitBody(r), r.unavailable ? 503 : 429);
  if (GLOBAL_BREAKER_ACTIONS.has(action)) {
    const all = await checkGlobalBreaker(admin, endpoint, SOCIAL_GLOBAL_LIMIT_PER_MINUTE);
    if (!all.ok) return refuse(all);
  }
  const byIp = await checkBucketRateLimit(
    admin,
    `ip:${clientIp(req.headers)}:${endpoint}`,
    endpoint,
    SOCIAL_IP_LIMIT_PER_MINUTE,
    { failClosed: true },
  );
  if (!byIp.ok) return refuse(byIp);
  if (deviceId) {
    const byDevice = await checkBucketRateLimit(
      admin,
      `device:${deviceId}:${endpoint}`,
      endpoint,
      SOCIAL_DEVICE_LIMIT_PER_MINUTE,
      { failClosed: true },
    );
    if (!byDevice.ok) return refuse(byDevice);
  }
  return null;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  try {
    const payload = await req.json().catch(() => ({}));
    const action = String(payload?.action ?? "");

    // ---- 1. Device token for the browser SDK -------------------------------
    if (action === "deviceToken") {
      const deviceId = String(payload?.deviceId ?? "").trim();
      if (!isValidDeviceId(deviceId)) return json({ error: "A valid deviceId is required" }, 400);

      const limited = await socialRateLimit(
        createClient(SUPABASE_URL, SERVICE_ROLE),
        req,
        "deviceToken",
        deviceId,
      );
      if (limited) return limited;

      const res = await circle("/users/social/token", {
        method: "POST",
        body: JSON.stringify({ deviceId, idempotencyKey: crypto.randomUUID() }),
      });
      const data = res?.data ?? {};
      const deviceToken = data.deviceToken;
      const deviceEncryptionKey = data.deviceEncryptionKey ?? data.encryptionKey;
      if (!deviceToken || !deviceEncryptionKey) {
        return json({ error: "Circle did not return a device token" }, 502);
      }
      return json({ deviceToken, deviceEncryptionKey });
    }

    // ---- 2. Persist a wallet created by the first-time PIN challenge -------
    if (action === "syncWallet") {
      const userToken = String(payload?.userToken ?? "");
      const jwt = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
      if (!userToken) return json({ error: "userToken is required" }, 400);
      if (!jwt) return json({ error: "Authentication is required" }, 401);

      const admin = createClient(SUPABASE_URL, SERVICE_ROLE);
      const { data: authData, error: authError } = await admin.auth.getUser(jwt);
      if (authError || !authData.user) return json({ error: "Invalid session" }, 401);

      const circleUserId = await fetchCircleUserId(userToken);
      if (!circleUserId) return json({ error: "Could not verify the Circle session" }, 401);

      const { data: profile } = await admin
        .from("profiles")
        .select("circle_user_id")
        .eq("id", authData.user.id)
        .maybeSingle();
      if (!profile || profile.circle_user_id !== circleUserId) {
        return json({ error: "Circle identity does not match this account" }, 403);
      }

      const wallets = await fetchWallets(userToken);
      if (!wallets) return walletsUnavailable();

      const active = await saveWallets(admin, authData.user.id, wallets);
      if (!active) {
        return json({ error: "Arc wallet is not ready yet", code: "wallet_not_ready" }, 409);
      }
      return json({ status: "ready", wallets: [active] });
    }

    // ---- 3. Finish social login: wallet + Supabase session -----------------
    if (action === "complete") {
      const userToken = String(payload?.userToken ?? "");
      let rawEmail = String(payload?.email ?? "").trim().toLowerCase();
      // Circle's Social Login refresh token (14-day life). Persisted so paying
      // later can mint a fresh userToken without another Google round-trip.
      const refreshToken = payload?.refreshToken ? String(payload.refreshToken) : null;
      // Circle's /users/token/refresh requires the deviceId the session was
      // minted with, so it is stored next to the refresh token.
      const sessionDeviceId = payload?.deviceId ? String(payload.deviceId).trim() : null;
      if (!userToken) return json({ error: "userToken is required" }, 400);
      if (sessionDeviceId && !isValidDeviceId(sessionDeviceId)) {
        return json({ error: "A valid deviceId is required" }, 400);
      }
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(rawEmail)) {
        return json({ error: "A Google email is required" }, 400);
      }
      if (rawEmail.endsWith(SELF_CUSTODY_EMAIL_DOMAIN)) {
        return json({ error: "Invalid email domain" }, 400);
      }

      const admin = createClient(SUPABASE_URL, SERVICE_ROLE);
      const limited = await socialRateLimit(admin, req, "complete", sessionDeviceId);
      if (limited) return limited;

      // Proves the social login really happened and gives us Circle's user id.
      const circleUserId = await fetchCircleUserId(userToken);
      if (!circleUserId) return json({ error: "Could not verify the Circle session" }, 401);

      // Read the wallets before touching any account: a failed lookup is a
      // retryable outage, never proof that the user has no wallet.
      const wallets = await fetchWallets(userToken);
      if (!wallets) return walletsUnavailable();

      // Bind the account to the Circle identity, never to the request email
      // (Circle does not attest it). A returning Circle user always lands on
      // the account that already owns their Circle user id.
      const { data: bound } = await admin
        .from("profiles")
        .select("id")
        .eq("circle_user_id", circleUserId)
        .maybeSingle();
      if (bound) {
        const { data: boundUser, error: boundErr } = await admin.auth.admin.getUserById(bound.id);
        if (boundErr || !boundUser?.user?.email) return json({ error: "Could not start the session" }, 500);
        rawEmail = boundUser.user.email.toLowerCase();
      }

      // A first-time Circle identity may only create a brand-new account.
      // createUser fails when the email already exists, so exactly one request
      // can ever own a new account, and it is bound to this Circle identity
      // before any session token is minted.
      let createdUserId: string | null = null;
      if (!bound) {
        const { data: created, error: createErr } = await admin.auth.admin.createUser({
          email: rawEmail,
          email_confirm: true,
          // The address comes from the browser, not from a verified provider
          // claim, so nothing may treat it as proof of who owns the mailbox.
          user_metadata: { email_unverified: true },
        });
        if (createErr || !created?.user) {
          return json(
            { error: "This email is already linked to another account", code: "circle_identity_conflict" },
            409,
          );
        }
        createdUserId = created.user.id;
        const { error: bindErr } = await admin
          .from("profiles")
          .upsert({ id: createdUserId, circle_user_id: circleUserId }, { onConflict: "id" });
        if (bindErr) {
          await admin.auth.admin.deleteUser(createdUserId);
          return json({ error: "Could not start the session. Please try again." }, 409);
        }
      }

      // Mint a one-time token the client swaps for a session.
      const { data: link, error: linkErr } = await admin.auth.admin.generateLink({
        type: "magiclink",
        email: rawEmail,
      });
      if (linkErr || !link?.user) {
        return json({ error: "Could not start the session" }, 500);
      }
      const authUserId = link.user.id;
      if (authUserId !== (bound?.id ?? createdUserId)) {
        return json({ error: "Could not start the session" }, 500);
      }
      const tokenHash = (link.properties as { hashed_token?: string } | null)?.hashed_token;
      if (!tokenHash) return json({ error: "Could not start the session" }, 500);

      if (refreshToken) {
        await admin.from("circle_sessions").upsert(
          {
            user_id: authUserId,
            refresh_token: refreshToken,
            user_token: userToken,
            device_id: sessionDeviceId,
            // Circle userTokens are valid for 60 minutes.
            user_token_expires_at: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
            updated_at: new Date().toISOString(),
          },
          { onConflict: "user_id" },
        );
      }

      // Guard: never let a Circle identity take over an account that already
      // belongs to a different Circle user (or to a self-custody wallet).
      const { data: profile } = await admin
        .from("profiles")
        .select("id, circle_user_id")
        .eq("id", authUserId)
        .maybeSingle();

      if (profile?.circle_user_id && profile.circle_user_id !== circleUserId) {
        return json(
          { error: "This email is already linked to another wallet", code: "circle_identity_conflict" },
          409,
        );
      }

      if (!profile) {
        await admin.from("profiles").insert({ id: authUserId, circle_user_id: circleUserId });
      } else if (!profile.circle_user_id) {
        await admin.from("profiles").update({ circle_user_id: circleUserId }).eq("id", authUserId);
      }

      // Wallet: reuse the live Arc wallet, otherwise start an SCA init challenge.
      const active = await saveWallets(admin, authUserId, wallets);
      if (active) {
        return json({ status: "ready", tokenHash, email: rawEmail, wallets: [active] });
      }
      if (wallets.length > 0) {
        // Wallets exist but none is live on the active Arc network. Sign the
        // user in without repointing the profile at a wallet that cannot pay.
        return json({ status: "wallet_pending", tokenHash, email: rawEmail, wallets: [] });
      }

      let initRes: { data?: { challengeId?: string } } | null = null;
      try {
        initRes = await circle("/user/initialize", {
          method: "POST",
          headers: { "X-User-Token": userToken },
          body: JSON.stringify({
            idempotencyKey: crypto.randomUUID(),
            blockchains: BLOCKCHAINS,
            accountType: "SCA",
          }),
        });
      } catch (e) {
        // Code 155106 = this Circle user was already initialized by an earlier,
        // never-completed attempt (e.g. an interrupted login before a bug fix).
        // There's no new challenge to run in that case - re-check for a wallet
        // instead of treating this as a hard failure.
        if (!(e instanceof CircleError) || e.code !== "155106") throw e;

        const existing = await fetchWallets(userToken);
        if (!existing) return walletsUnavailable();

        const found = await saveWallets(admin, authUserId, existing);
        if (found) {
          return json({ status: "ready", tokenHash, email: rawEmail, wallets: [found] });
        }
        if (existing.length > 0) {
          return json({ status: "wallet_pending", tokenHash, email: rawEmail, wallets: [] });
        }

        // Genuinely stuck: initialized on Circle's side, but the PIN challenge
        // was never completed and no wallet exists. Surface this clearly
        // instead of silently returning a broken "challenge" response.
        return json(
          {
            error:
              "Your wallet setup was started but never finished. Contact support to reset it, or try a different Google account.",
            code: "stuck_uninitialized",
          },
          409,
        );
      }

      const challengeId = initRes?.data?.challengeId;
      if (!challengeId) {
        // Defensive: never claim "challenge" status without a real challengeId -
        // this was silently swallowed before, producing a fake "success" with
        // no PIN prompt and no wallet.
        return json({ error: "Circle did not return a wallet setup challenge" }, 502);
      }

      return json({ status: "challenge", challengeId, tokenHash, email: rawEmail });
    }

    return json({ error: "Unknown action" }, 400);
  } catch (err) {
    if (err instanceof CircleError) {
      // Already logged as path, status and code; the body is never relayed.
      return json(
        {
          error: "The wallet service did not respond as expected. Please try again.",
          code: "circle_error",
          circle_code: err.code,
        },
        502,
      );
    }
    console.error("circle-social error", (err as Error).message);
    return json({ error: "Something went wrong. Please try again." }, statusFromError(err));
  }
});
