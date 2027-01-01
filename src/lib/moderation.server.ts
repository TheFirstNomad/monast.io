import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { photoPathFromUrl } from "./photoPath";

const PUBLIC_BUCKET = "ad-photos";
const PRIVATE_BUCKET = "removed-ad-photos";
const MODERATION_ROLES = ["moderator", "arbitrator", "admin"] as const;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type TakedownResult =
  | { ok: true; photosHidden: number; photosFailed: number; photosKeptForTrade: boolean }
  | { ok: false; error: string };

/**
 * A moderator takes a listing down. The listing becomes removed-by-moderator
 * (final) and its photos move from the public bucket to a private one, so a
 * saved photo link stops working. Listings with trade history keep their
 * photos: the buyer and seller of an escrow still need them.
 */
export async function takeDownListing(adId: string, accessToken: string): Promise<TakedownResult> {
  if (!UUID_RE.test(adId) || !accessToken) return { ok: false, error: "Listing not found" };

  const { data: userRes } = await supabaseAdmin.auth.getUser(accessToken);
  const userId = userRes?.user?.id;
  if (!userId) return { ok: false, error: "Please sign in again" };

  const { data: roles } = await supabaseAdmin
    .from("user_roles").select("role").eq("user_id", userId).in("role", [...MODERATION_ROLES]).limit(1);
  if (!roles?.length) return { ok: false, error: "Moderators only" };

  const { data: ad } = await supabaseAdmin.from("ads").select("id, images").eq("id", adId).maybeSingle();
  if (!ad) return { ok: false, error: "Listing not found" };

  const { error: updErr } = await supabaseAdmin
    .from("ads").update({ status: "removed", removed_by_moderator: true }).eq("id", adId);
  if (updErr) {
    console.error("[takedown] update failed", updErr.message);
    return { ok: false, error: "The listing could not be removed. Please try again." };
  }

  const [escrows, payments] = await Promise.all([
    supabaseAdmin.from("escrows").select("id", { count: "exact", head: true }).eq("ad_id", adId),
    supabaseAdmin.from("payments").select("id", { count: "exact", head: true }).eq("ad_id", adId),
  ]);
  if ((escrows.count ?? 0) > 0 || (payments.count ?? 0) > 0) {
    return { ok: true, photosHidden: 0, photosFailed: 0, photosKeptForTrade: true };
  }

  let photosHidden = 0;
  let photosFailed = 0;
  for (const url of ad.images ?? []) {
    const path = photoPathFromUrl(url, PUBLIC_BUCKET);
    if (!path) continue;
    const { error } = await supabaseAdmin.storage
      .from(PUBLIC_BUCKET)
      .move(path, `${adId}/${path.split("/").pop()}`, { destinationBucket: PRIVATE_BUCKET });
    if (!error) { photosHidden++; continue; }
    // Could not move it: delete it rather than leave it public.
    const { error: rmErr } = await supabaseAdmin.storage.from(PUBLIC_BUCKET).remove([path]);
    if (rmErr) { photosFailed++; console.error("[takedown] photo not hidden", rmErr.message); }
    else photosHidden++;
  }
  return { ok: true, photosHidden, photosFailed, photosKeptForTrade: false };
}
