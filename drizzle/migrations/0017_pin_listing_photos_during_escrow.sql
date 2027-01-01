CREATE OR REPLACE FUNCTION public.lock_ad_terms_during_escrow()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN NEW;
  END IF;

  IF NEW.title IS DISTINCT FROM OLD.title OR NEW.price_usdc IS DISTINCT FROM OLD.price_usdc THEN
    IF EXISTS (
      SELECT 1 FROM public.escrows
      WHERE ad_id = OLD.id AND status IN ('created','funded','disputed')
    ) THEN
      RAISE EXCEPTION 'Item name and price are locked while an active escrow exists on this listing';
    END IF;
  END IF;

  -- Photos stay as the buyer saw them while an escrow is in progress.
  IF NEW.images IS DISTINCT FROM OLD.images AND public.ad_has_open_escrow(OLD.id) THEN
    NEW.images := OLD.images;
  END IF;

  RETURN NEW;
END;
$function$;