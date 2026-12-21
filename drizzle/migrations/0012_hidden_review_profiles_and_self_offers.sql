CREATE OR REPLACE FUNCTION public.profile_is_visible(_profile_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT _profile_id = auth.uid()
    OR EXISTS (SELECT 1 FROM public.ads WHERE seller_id = _profile_id AND status NOT IN ('pending_fee','removed'))
    OR EXISTS (
      SELECT 1 FROM public.reviews r
      JOIN public.ads a ON a.id = r.ad_id
      WHERE r.buyer_id = _profile_id AND a.status NOT IN ('pending_fee','removed')
    )
    OR (auth.uid() IS NOT NULL AND (
         EXISTS (SELECT 1 FROM public.messages WHERE (sender_id = _profile_id AND recipient_id = auth.uid()) OR (recipient_id = _profile_id AND sender_id = auth.uid()))
      OR EXISTS (SELECT 1 FROM public.offers o JOIN public.ads a ON a.id = o.ad_id WHERE (o.buyer_id = _profile_id AND a.seller_id = auth.uid()) OR (o.buyer_id = auth.uid() AND a.seller_id = _profile_id))
      OR EXISTS (SELECT 1 FROM public.escrows WHERE (buyer_id = _profile_id AND seller_id = auth.uid()) OR (seller_id = _profile_id AND buyer_id = auth.uid()))
    ))
$$;

CREATE OR REPLACE FUNCTION public.guard_offer_not_own_listing()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.ads a WHERE a.id = NEW.ad_id AND a.seller_id = NEW.buyer_id) THEN
    RAISE EXCEPTION 'You cannot make an offer on your own listing' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.guard_offer_not_own_listing() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS guard_offer_not_own_listing ON public.offers;
CREATE TRIGGER guard_offer_not_own_listing
  BEFORE INSERT ON public.offers
  FOR EACH ROW EXECUTE FUNCTION public.guard_offer_not_own_listing();