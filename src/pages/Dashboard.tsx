import { useEffect, useState } from "react";
import { Layout } from "@/components/Layout";
import { Button } from "@/components/ui/button";
import { Link, useNavigate } from "@/lib/router-compat";
import { Plus, Package, LogOut, Sparkles, Banknote, Pencil, Wallet as WalletIcon, TrendingUp, Shield } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { useRequireAuth } from "@/hooks/useRequireAuth";
import { AuthResolving } from "@/components/AuthResolving";
import { useWallet } from "@/hooks/useWallet";
import { isOwnerWallet } from "@/lib/owner";
import { AD_CARD_COLUMNS, DbAd } from "@/lib/types";
import { OffersInbox } from "@/components/OffersInbox";
import { EscrowsList } from "@/components/EscrowsList";
import { DeleteListingButton } from "@/components/DeleteListingButton";
import { toast } from "sonner";

/* Colour-hashed avatar for dashboard header */
const avatarHue = (s: string) => {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) % 360;
  return h;
};
const DashAvatar = ({ name }: { name: string }) => {
  const hue = avatarHue(name);
  return (
    <div
      className="w-12 h-12 rounded-full flex items-center justify-center font-bold text-lg shrink-0 select-none"
      style={{ background: `hsl(${hue} 55% 90%)`, color: `hsl(${hue} 55% 30%)` }}
      aria-hidden="true"
    >
      {name.charAt(0).toUpperCase()}
    </div>
  );
};

const Dashboard = () => {
  const { signOut } = useAuth();
  const { user, resolving } = useRequireAuth();
  const { address } = useWallet();

  const navigate = useNavigate();
  const [myAds, setMyAds] = useState<DbAd[]>([]);
  const [profile, setProfile] = useState<{ display_name: string | null } | null>(null);
  const [revenue, setRevenue] = useState<number | null>(null);
  const [activeEscrows, setActiveEscrows] = useState<number>(0);
  // Listing id -> escrow id for listings with an escrow in progress.
  const [lockedAds, setLockedAds] = useState<Record<string, string>>({});
  const [relistingId, setRelistingId] = useState<string | null>(null);

  const relist = async (ad: DbAd & { listing_fee_paid_at?: string | null }) => {
    setRelistingId(ad.id);
    const next = ad.listing_fee_paid_at ? "active" : "pending_fee";
    const { error } = await supabase.from("ads").update({ status: next }).eq("id", ad.id);
    setRelistingId(null);
    if (error) { toast.error(error.message); return; }
    setMyAds((list) => list.map((a) => (a.id === ad.id ? { ...a, status: next } : a)));
    if (next === "active") toast.success("Listing is live again");
    else navigate(`/publish/${ad.id}`);
  };


  useEffect(() => {
    if (!user) return;
    supabase
      .from("ads")
      .select(`${AD_CARD_COLUMNS},listing_fee_paid_at,removed_by_moderator`)
      .eq("seller_id", user.id)
      .eq("deleted_by_owner", false)
      .order("created_at", { ascending: false })
      .then(({ data }) => setMyAds((data as unknown as DbAd[]) || []));
    supabase
      .from("profiles")
      .select("display_name")
      .eq("id", user.id)
      .maybeSingle()
      .then(({ data }) => setProfile(data));
    // Revenue: sum of released escrows (seller net after 2.5% fee)
    supabase
      .from("escrows")
      .select("amount_usdc, status")
      .eq("seller_id", user.id)
      .in("status", ["released"])
      .then(({ data }) => {
        const total = (data ?? []).reduce((s, e) => s + Number(e.amount_usdc) * 0.975, 0);
        setRevenue(total);
      });
    // Active escrows count
    supabase
      .from("escrows")
      .select("id", { count: "exact", head: true })
      .eq("seller_id", user.id)
      .in("status", ["created", "funded", "disputed"])
      .then(({ count }) => setActiveEscrows(count ?? 0));
    supabase
      .from("escrows")
      .select("id, ad_id")
      .eq("seller_id", user.id)
      .in("status", ["created", "funded", "disputed"])
      .then(({ data }) => {
        const map: Record<string, string> = {};
        for (const e of data ?? []) map[e.ad_id] = e.id;
        setLockedAds(map);
      });
  }, [user]);

  if (resolving) return <AuthResolving />;
  if (!user) return null;

  return (
    <Layout>
      <div className="max-w-5xl mx-auto px-4 py-10 md:py-14">
        <div className="flex items-center justify-between mb-8">
          <div className="flex items-center gap-3">
            <DashAvatar name={profile?.display_name || user.email || "U"} />
            <div>
              <div className="font-display text-3xl text-foreground">{profile?.display_name || "Your desk"}</div>
              <div className="text-sm text-muted-foreground truncate max-w-[220px]">{user.email}</div>
            </div>
          </div>
          <div className="flex gap-2">
            <Link to="/post-ad">
              <Button size="sm" className="gap-2">
                <Plus className="w-4 h-4" />
                 Sell an item
              </Button>
            </Link>
            <Button size="sm" variant="outline" onClick={signOut} className="gap-2">
              <LogOut className="w-4 h-4" />
              Sign out
            </Button>
          </div>
        </div>

        {isOwnerWallet(address) && (
          <div className="bg-card border border-primary/40 rounded-xl p-4 mb-6 flex items-start gap-3">
            <Banknote className="w-5 h-5 text-primary mt-0.5 shrink-0" />
            <div className="flex-1">
              <div className="font-semibold text-foreground">Treasury console</div>
              <p className="text-sm text-muted-foreground">
                Create the escrow and revenue wallets, view balances, and withdraw revenue. Payments
                stay disabled until the wallets exist.
              </p>
            </div>
            <Button asChild size="sm" variant="outline">
              <Link to="/admin/treasury">Open</Link>
            </Button>
          </div>
        )}


        <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3 mb-8">
          <div className="bg-card border border-border rounded-xl p-4 flex items-center gap-3">
            <Package className="w-5 h-5 text-primary" />
            <div>
              <div className="text-xs text-muted-foreground">Listings</div>
              <div className="text-xl price-nums font-semibold text-foreground">{myAds.length}</div>
            </div>
          </div>
          <div className="bg-card border border-border rounded-xl p-4 flex items-center gap-3">
            <TrendingUp className="w-5 h-5 text-green-500" />
            <div>
              <div className="text-xs text-muted-foreground">Revenue earned</div>
              <div className="text-xl price-nums font-semibold text-foreground">
                {revenue === null ? "..." : `${revenue.toFixed(2)} USDC`}
              </div>
            </div>
          </div>
          <div className="bg-card border border-border rounded-xl p-4 flex items-center gap-3">
            <Shield className="w-5 h-5 text-yellow-500" />
            <div>
              <div className="text-xs text-muted-foreground">Active escrows</div>
              <div className="text-xl price-nums font-semibold text-foreground">{activeEscrows}</div>
            </div>
          </div>
          <Link
            to="/wallet"
            className="bg-card border border-border rounded-xl p-4 flex items-center gap-3 hover:border-primary/50 transition-colors"
          >
            <WalletIcon className="w-5 h-5 text-primary" />
            <div>
              <div className="text-xs text-muted-foreground">USDC wallet</div>
              <div className="text-sm font-semibold text-foreground">Balance, send &amp; receive</div>
            </div>
          </Link>
        </div>


        <EscrowsList />

        <OffersInbox />

        <h2 className="font-display text-2xl text-foreground mb-4">Your listings</h2>
        {myAds.length === 0 ? (
          <div className="text-center py-12 bg-card border border-border rounded-xl">
            <p className="text-muted-foreground mb-4">You haven't posted any ads yet.</p>
            <Button asChild>
              <Link to="/post-ad">
                <Plus className="w-4 h-4 mr-2" />
                Post Your First Ad
              </Link>
            </Button>
          </div>
        ) : (
          <div className="space-y-3">
            {myAds.map((ad) => (
              <div
                key={ad.id}
                className="flex items-center gap-4 bg-card border border-border rounded-xl p-4 min-h-24"
              >
                <Link to={`/ad/${ad.id}`} className="flex items-center gap-4 flex-1 min-w-0 group">
                  <img
                    src={ad.images?.[0] || "/placeholder.svg"}
                    alt={ad.title}
                    className="w-16 h-16 rounded-lg object-cover bg-secondary"
                  />
                  <div className="flex-1 min-w-0">
                    <div className="text-sm font-medium text-foreground truncate group-hover:text-primary transition-colors">
                      {ad.title}
                    </div>
                    <div className="text-primary price-nums font-semibold text-sm">
                      {Number(ad.price_usdc).toLocaleString()} USDC
                    </div>
                    <div className="text-xs text-muted-foreground">{ad.location}</div>
                  </div>
                </Link>

                <div className="flex items-center gap-2 shrink-0 flex-wrap justify-end">
                  <Link to={`/edit-ad/${ad.id}`}>
                    <Button size="sm" variant="outline" className="gap-1">
                      <Pencil className="w-3.5 h-3.5" /> Edit
                    </Button>
                  </Link>
                  {/* An unpaid listing is invisible to buyers until the fee clears. */}
                  {ad.status === "pending_fee" ? (
                    <Link to={`/publish/${ad.id}`}>
                      <Button size="sm" className="gap-1">
                        <Sparkles className="w-3.5 h-3.5" /> Publish
                      </Button>
                    </Link>
                  ) : ad.status === "removed" && !(ad as any).removed_by_moderator ? (
                    <Button
                      size="sm"
                      className="gap-1"
                      disabled={relistingId === ad.id}
                      onClick={() => relist(ad as any)}
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      {relistingId === ad.id ? "Relisting..." : "Relist"}
                    </Button>
                  ) : (
                    <span className="text-xs bg-primary/10 text-primary px-2 py-1 rounded capitalize">
                      {ad.status}
                    </span>
                  )}
                  <DeleteListingButton
                    size="sm"
                    adId={ad.id}
                    images={ad.images}
                    openEscrowId={lockedAds[ad.id] ?? null}
                    onDeleted={() => setMyAds((list) => list.filter((a) => a.id !== ad.id))}
                  />
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </Layout>
  );
};

export default Dashboard;
