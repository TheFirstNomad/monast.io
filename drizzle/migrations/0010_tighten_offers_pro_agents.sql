DROP POLICY IF EXISTS "Buyers can create offers" ON public.offers;
CREATE POLICY "Buyers can create offers" ON public.offers
  FOR INSERT TO authenticated
  WITH CHECK (
    auth.uid() = buyer_id
    AND status = 'pending'
    AND NOT EXISTS (SELECT 1 FROM public.ads a WHERE a.id = ad_id AND a.seller_id = auth.uid())
  );

DROP POLICY IF EXISTS "Users insert own pro subscriptions" ON public.pro_subscriptions;
REVOKE INSERT, UPDATE, DELETE ON public.pro_subscriptions FROM authenticated, anon;
GRANT ALL ON public.pro_subscriptions TO service_role;
CREATE UNIQUE INDEX IF NOT EXISTS pro_subscriptions_tx_hash_key
  ON public.pro_subscriptions (lower(tx_hash)) WHERE tx_hash IS NOT NULL;

CREATE OR REPLACE FUNCTION public.protect_agent_sensitive_fields()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
BEGIN
  IF auth.uid() IS NOT NULL THEN
    IF NEW.wallet_address IS DISTINCT FROM OLD.wallet_address THEN
      RAISE EXCEPTION 'wallet_address cannot be changed by owner';
    END IF;
    IF NEW.max_spend_usdc_per_day IS DISTINCT FROM OLD.max_spend_usdc_per_day THEN
      RAISE EXCEPTION 'max_spend_usdc_per_day cannot be changed directly; contact support';
    END IF;
    IF NEW.kind IS DISTINCT FROM OLD.kind THEN
      RAISE EXCEPTION 'kind is immutable';
    END IF;
    IF NEW.api_key_hash IS DISTINCT FROM OLD.api_key_hash
       OR NEW.api_key_prefix IS DISTINCT FROM OLD.api_key_prefix THEN
      RAISE EXCEPTION 'API key fields cannot be modified directly';
    END IF;
    IF NEW.reputation_score IS DISTINCT FROM OLD.reputation_score THEN
      RAISE EXCEPTION 'reputation_score is server-managed';
    END IF;
    IF NEW.owner_user_id IS DISTINCT FROM OLD.owner_user_id THEN
      RAISE EXCEPTION 'owner_user_id is immutable';
    END IF;
    -- Owners may pause or revoke, never reactivate.
    IF NEW.status IS DISTINCT FROM OLD.status
       AND (NEW.status = 'active' OR OLD.status = 'revoked') THEN
      RAISE EXCEPTION 'Agent status can only be paused or revoked by the owner';
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;