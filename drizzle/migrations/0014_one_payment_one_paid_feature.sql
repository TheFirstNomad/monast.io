CREATE OR REPLACE FUNCTION public.guard_fee_tx_single_use()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  h text;
BEGIN
  IF NEW.tx_hash IS NULL THEN
    RETURN NEW;
  END IF;
  h := lower(NEW.tx_hash);
  NEW.tx_hash := h;
  IF TG_OP = 'UPDATE' AND lower(OLD.tx_hash) IS NOT DISTINCT FROM h THEN
    RETURN NEW;
  END IF;

  -- Serialise concurrent claims of the same payment across both features.
  PERFORM pg_advisory_xact_lock(hashtextextended('fee_tx:' || h, 0));

  IF EXISTS (SELECT 1 FROM public.pro_subscriptions p
             WHERE lower(p.tx_hash) = h
               AND NOT (TG_TABLE_NAME = 'pro_subscriptions' AND p.id = NEW.id))
     OR EXISTS (SELECT 1 FROM public.promotions p
                WHERE lower(p.tx_hash) = h
                  AND NOT (TG_TABLE_NAME = 'promotions' AND p.id = NEW.id))
     OR EXISTS (SELECT 1 FROM public.ads a WHERE lower(a.listing_fee_tx_hash) = h)
  THEN
    RAISE EXCEPTION 'this payment was already used' USING ERRCODE = 'unique_violation';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.guard_fee_tx_single_use() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_guard_fee_tx_single_use ON public.pro_subscriptions;
CREATE TRIGGER trg_guard_fee_tx_single_use
  BEFORE INSERT OR UPDATE OF tx_hash ON public.pro_subscriptions
  FOR EACH ROW EXECUTE FUNCTION public.guard_fee_tx_single_use();

DROP TRIGGER IF EXISTS trg_guard_fee_tx_single_use ON public.promotions;
CREATE TRIGGER trg_guard_fee_tx_single_use
  BEFORE INSERT OR UPDATE OF tx_hash ON public.promotions
  FOR EACH ROW EXECUTE FUNCTION public.guard_fee_tx_single_use();

CREATE INDEX IF NOT EXISTS promotions_tx_hash_lower_idx ON public.promotions (lower(tx_hash)) WHERE tx_hash IS NOT NULL;