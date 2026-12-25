CREATE OR REPLACE FUNCTION public.guard_onchain_listing_id()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  -- Server requests carry no signed-in user and may mirror the contract.
  IF auth.uid() IS NULL THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.onchain_listing_id IS NOT NULL THEN
      RAISE EXCEPTION 'The contract listing id is set by the server only' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.onchain_listing_id IS DISTINCT FROM OLD.onchain_listing_id THEN
    RAISE EXCEPTION 'The contract listing id is set by the server only' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.guard_onchain_listing_id() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_guard_onchain_listing_id ON public.ads;
CREATE TRIGGER trg_guard_onchain_listing_id
BEFORE INSERT OR UPDATE ON public.ads
FOR EACH ROW EXECUTE FUNCTION public.guard_onchain_listing_id();