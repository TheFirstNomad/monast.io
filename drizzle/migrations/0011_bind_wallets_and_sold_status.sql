-- 1. "sold" requires a completed trade when a signed-in user makes the change.
CREATE OR REPLACE FUNCTION public.guard_ad_sold_requires_trade()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN NEW;
  END IF;
  IF NEW.status = 'sold' AND OLD.status IS DISTINCT FROM 'sold' THEN
    IF NOT EXISTS (SELECT 1 FROM public.escrows WHERE ad_id = OLD.id AND status = 'released')
       AND NOT EXISTS (SELECT 1 FROM public.payments WHERE ad_id = OLD.id) THEN
      RAISE EXCEPTION 'A listing is marked sold only after a completed sale';
    END IF;
  END IF;
  IF OLD.status IS DISTINCT FROM 'sold' AND NEW.status IS DISTINCT FROM 'sold' THEN
    NEW.sold_at := OLD.sold_at;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.guard_ad_sold_requires_trade() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_guard_ad_sold_requires_trade ON public.ads;
CREATE TRIGGER trg_guard_ad_sold_requires_trade
BEFORE UPDATE ON public.ads
FOR EACH ROW EXECUTE FUNCTION public.guard_ad_sold_requires_trade();

-- 2. Wallet and Circle identity fields on profiles are server-proven only.
CREATE OR REPLACE FUNCTION public.protect_profile_wallet_identity()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' THEN
    NEW.wallet_address := NULL;
    NEW.circle_user_id := NULL;
    NEW.circle_wallet_address := NULL;
    NEW.circle_wallet_id := NULL;
    RETURN NEW;
  END IF;
  NEW.wallet_address := OLD.wallet_address;
  NEW.circle_user_id := OLD.circle_user_id;
  NEW.circle_wallet_address := OLD.circle_wallet_address;
  NEW.circle_wallet_id := OLD.circle_wallet_id;
  RETURN NEW;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.protect_profile_wallet_identity() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_protect_profile_wallet_identity ON public.profiles;
CREATE TRIGGER trg_protect_profile_wallet_identity
BEFORE INSERT OR UPDATE ON public.profiles
FOR EACH ROW EXECUTE FUNCTION public.protect_profile_wallet_identity();

CREATE UNIQUE INDEX IF NOT EXISTS profiles_wallet_address_unique
  ON public.profiles (lower(wallet_address)) WHERE wallet_address IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS profiles_circle_user_id_unique
  ON public.profiles (circle_user_id) WHERE circle_user_id IS NOT NULL;

-- 3. Linked wallets are written by the server only, after proof of control.
DROP POLICY IF EXISTS user_wallets_insert_own ON public.user_wallets;
DROP POLICY IF EXISTS user_wallets_update_own ON public.user_wallets;
REVOKE INSERT, UPDATE ON public.user_wallets FROM anon, authenticated;