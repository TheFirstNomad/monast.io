CREATE TABLE public.rate_limit_counters (
  bucket_key text NOT NULL,
  window_start timestamptz NOT NULL,
  count integer NOT NULL DEFAULT 0,
  PRIMARY KEY (bucket_key, window_start)
);
ALTER TABLE public.rate_limit_counters ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.rate_limit_counters FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.rate_limit_counters TO service_role;
CREATE INDEX rate_limit_counters_window_idx ON public.rate_limit_counters (window_start);

CREATE FUNCTION public.rate_limit_hit(_bucket text)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_count integer;
BEGIN
  INSERT INTO public.rate_limit_counters (bucket_key, window_start, count)
  VALUES (_bucket, date_trunc('minute', now()), 1)
  ON CONFLICT (bucket_key, window_start)
  DO UPDATE SET count = public.rate_limit_counters.count + 1
  RETURNING count INTO v_count;

  -- Opportunistic cleanup: roughly one call in fifty sweeps old rows.
  IF random() < 0.02 THEN
    DELETE FROM public.rate_limit_counters WHERE window_start < now() - interval '2 hours';
    DELETE FROM public.agent_rate_limits WHERE created_at < now() - interval '2 hours';
  END IF;

  RETURN v_count;
END;
$$;
REVOKE ALL ON FUNCTION public.rate_limit_hit(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rate_limit_hit(text) TO service_role;