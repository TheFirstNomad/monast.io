-- 1. Listing creation time is server-set.
CREATE OR REPLACE FUNCTION public.guard_ads_listing_fee()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF current_setting('role', true) = 'service_role' OR auth.role() = 'service_role' THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' THEN
    NEW.listing_fee_usdc := 0;
    NEW.listing_fee_tx_hash := NULL;
    NEW.listing_fee_paid_at := NULL;
    NEW.listing_fee_chain_id := NULL;
    -- Sellers can never self-promote or bypass the fee gate at creation time.
    NEW.featured := false;
    NEW.featured_until := NULL;
    NEW.status := 'pending_fee';
    NEW.sold_at := NULL;
    -- The fee payment must be newer than the listing, so its age is never client-chosen.
    NEW.created_at := now();
    NEW.updated_at := now();
    RETURN NEW;
  END IF;
  NEW.created_at := OLD.created_at;
  IF NEW.listing_fee_usdc IS DISTINCT FROM OLD.listing_fee_usdc
     OR NEW.listing_fee_tx_hash IS DISTINCT FROM OLD.listing_fee_tx_hash
     OR NEW.listing_fee_paid_at IS DISTINCT FROM OLD.listing_fee_paid_at
     OR NEW.listing_fee_chain_id IS DISTINCT FROM OLD.listing_fee_chain_id THEN
    RAISE EXCEPTION 'listing fee fields are set by the payment verifier only';
  END IF;
  RETURN NEW;
END;
$function$;

-- 2. Sellers cannot reopen a sold listing or change status during an open escrow.
CREATE OR REPLACE FUNCTION public.prevent_listing_fee_tamper()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF auth.uid() IS NULL THEN RETURN NEW; END IF;

  IF NEW.listing_fee_paid_at IS DISTINCT FROM OLD.listing_fee_paid_at
     OR NEW.listing_fee_tx_hash IS DISTINCT FROM OLD.listing_fee_tx_hash
     OR NEW.listing_fee_usdc IS DISTINCT FROM OLD.listing_fee_usdc
     OR NEW.listing_fee_chain_id IS DISTINCT FROM OLD.listing_fee_chain_id THEN
    RAISE EXCEPTION 'Listing fee fields are set by the payment verifier only';
  END IF;

  -- An owner-deleted (archived) listing is final.
  IF OLD.deleted_by_owner AND NEW.deleted_by_owner = false THEN
    RAISE EXCEPTION 'A deleted listing cannot be restored';
  END IF;
  IF OLD.deleted_by_owner AND NEW.status IS DISTINCT FROM OLD.status THEN
    RAISE EXCEPTION 'A deleted listing cannot be relisted';
  END IF;

  -- A completed sale is final for the seller.
  IF OLD.status = 'sold' AND NEW.status IS DISTINCT FROM 'sold' AND auth.uid() = OLD.seller_id THEN
    RAISE EXCEPTION 'A sold listing cannot be put back on the market';
  END IF;

  -- The seller cannot change a listing's status while a buyer's escrow is in progress.
  IF NEW.status IS DISTINCT FROM OLD.status
     AND auth.uid() = OLD.seller_id AND public.ad_has_open_escrow(OLD.id) THEN
    RAISE EXCEPTION 'This listing has an escrow in progress and its status cannot be changed';
  END IF;

  -- Unpaid listings may only be cancelled (removed), never made live.
  IF OLD.status = 'pending_fee' AND NEW.status NOT IN ('pending_fee','removed') THEN
    RAISE EXCEPTION 'An ad goes live only after its listing fee is verified';
  END IF;

  -- Relisting a removed ad: paid ads go back live free, unpaid go back to pending_fee.
  IF OLD.status = 'removed' AND NEW.status <> 'removed' THEN
    IF OLD.removed_by_moderator THEN
      RAISE EXCEPTION 'This listing was taken down by a moderator and cannot be relisted';
    END IF;
    IF NEW.status = 'active' AND OLD.listing_fee_paid_at IS NULL THEN
      RAISE EXCEPTION 'An ad goes live only after its listing fee is verified';
    END IF;
    IF NEW.status NOT IN ('active','pending_fee') THEN
      RAISE EXCEPTION 'A removed listing can only be relisted';
    END IF;
  END IF;

  IF NEW.status IN ('reserved') AND OLD.status <> 'reserved' THEN
    RAISE EXCEPTION 'Reserved status is set by the escrow flow only';
  END IF;
  RETURN NEW;
END;
$function$;

-- 3. Messages: who may be messaged, and what a recipient may change.
CREATE OR REPLACE FUNCTION public.guard_message_insert()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF NEW.sender_id = NEW.recipient_id THEN
    RAISE EXCEPTION 'You cannot message yourself' USING ERRCODE = '42501';
  END IF;
  IF NOT (
       EXISTS (SELECT 1 FROM public.ads a
               WHERE a.id = NEW.ad_id AND a.seller_id = NEW.recipient_id
                 AND a.status IN ('active','reserved','sold'))
    OR EXISTS (SELECT 1 FROM public.messages m
               WHERE (m.sender_id = NEW.recipient_id AND m.recipient_id = NEW.sender_id)
                  OR (m.sender_id = NEW.sender_id AND m.recipient_id = NEW.recipient_id))
    OR EXISTS (SELECT 1 FROM public.offers o JOIN public.ads a ON a.id = o.ad_id
               WHERE (o.buyer_id = NEW.sender_id AND a.seller_id = NEW.recipient_id)
                  OR (o.buyer_id = NEW.recipient_id AND a.seller_id = NEW.sender_id))
    OR EXISTS (SELECT 1 FROM public.escrows e
               WHERE (e.buyer_id = NEW.sender_id AND e.seller_id = NEW.recipient_id)
                  OR (e.buyer_id = NEW.recipient_id AND e.seller_id = NEW.sender_id))
  ) THEN
    RAISE EXCEPTION 'You can only message a seller about a live listing, or someone you already trade or talk with'
      USING ERRCODE = '42501';
  END IF;
  NEW.created_at := now();
  NEW.read := false;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_guard_message_insert ON public.messages;
CREATE TRIGGER trg_guard_message_insert BEFORE INSERT ON public.messages
  FOR EACH ROW EXECUTE FUNCTION public.guard_message_insert();

CREATE OR REPLACE FUNCTION public.protect_message_immutables()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF auth.uid() IS NOT NULL THEN
    NEW.id := OLD.id;
    NEW.sender_id := OLD.sender_id;
    NEW.recipient_id := OLD.recipient_id;
    NEW.ad_id := OLD.ad_id;
    NEW.content := OLD.content;
    NEW.created_at := OLD.created_at;
  END IF;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_protect_message_immutables ON public.messages;
CREATE TRIGGER trg_protect_message_immutables BEFORE UPDATE ON public.messages
  FOR EACH ROW EXECUTE FUNCTION public.protect_message_immutables();

DROP POLICY IF EXISTS "Recipients can mark as read" ON public.messages;
CREATE POLICY "Recipients can mark as read" ON public.messages
  FOR UPDATE TO authenticated
  USING (auth.uid() = recipient_id)
  WITH CHECK (auth.uid() = recipient_id);

-- 4. Offer and review creation times are server-set.
CREATE OR REPLACE FUNCTION public.pin_created_at_on_insert()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
BEGIN
  IF auth.uid() IS NOT NULL THEN
    NEW.created_at := now();
  END IF;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_pin_offer_created_at ON public.offers;
CREATE TRIGGER trg_pin_offer_created_at BEFORE INSERT ON public.offers
  FOR EACH ROW EXECUTE FUNCTION public.pin_created_at_on_insert();

DROP TRIGGER IF EXISTS trg_pin_review_created_at ON public.reviews;
CREATE TRIGGER trg_pin_review_created_at BEFORE INSERT ON public.reviews
  FOR EACH ROW EXECUTE FUNCTION public.pin_created_at_on_insert();

-- 5. Wallet addresses are readable only by their owner.
REVOKE SELECT (wallet_address, circle_wallet_address) ON public.profiles FROM authenticated, anon;

CREATE OR REPLACE FUNCTION public.my_wallet_addresses()
 RETURNS TABLE(wallet_address text, circle_wallet_address text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT p.wallet_address, p.circle_wallet_address FROM public.profiles p WHERE p.id = auth.uid()
$function$;
REVOKE ALL ON FUNCTION public.my_wallet_addresses() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_wallet_addresses() TO authenticated, service_role;

-- 6. Photos of a listing with an escrow in progress cannot be deleted or replaced.
CREATE OR REPLACE FUNCTION public.ad_photo_locked(_name text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM public.ads a
    WHERE a.seller_id = auth.uid()
      AND public.ad_has_open_escrow(a.id)
      AND EXISTS (SELECT 1 FROM unnest(a.images) u WHERE strpos(u, _name) > 0)
  )
$function$;
REVOKE ALL ON FUNCTION public.ad_photo_locked(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ad_photo_locked(text) TO authenticated, service_role;

DROP POLICY IF EXISTS "Users can delete their own ad photos" ON storage.objects;
CREATE POLICY "Users can delete their own ad photos" ON storage.objects
  FOR DELETE TO authenticated
  USING (bucket_id = 'ad-photos' AND (auth.uid())::text = (storage.foldername(name))[1]
         AND NOT public.ad_photo_locked(name));

DROP POLICY IF EXISTS "Users can update their own ad photos" ON storage.objects;
CREATE POLICY "Users can update their own ad photos" ON storage.objects
  FOR UPDATE TO authenticated
  USING (bucket_id = 'ad-photos' AND (auth.uid())::text = (storage.foldername(name))[1]
         AND NOT public.ad_photo_locked(name))
  WITH CHECK (bucket_id = 'ad-photos' AND (auth.uid())::text = (storage.foldername(name))[1]
         AND NOT public.ad_photo_locked(name));