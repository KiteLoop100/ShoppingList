-- Accounts-only lockdown: reject anonymous JWTs at the RLS layer (defense in depth).
-- Restrictive policies can only narrow access; they never widen existing permissive policies.
-- Also drops the unused batch_jobs open-to-world policy (service role only afterwards).

DO $$
DECLARE
  t text;
BEGIN
  FOR t IN
    SELECT c.relname
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relkind = 'r'
      AND c.relrowsecurity = true
  LOOP
    EXECUTE format(
      'DROP POLICY IF EXISTS deny_anonymous_users ON public.%I',
      t
    );
    EXECUTE format(
      $pol$
      CREATE POLICY deny_anonymous_users ON public.%I
        AS RESTRICTIVE
        FOR ALL
        TO authenticated
        USING (coalesce((auth.jwt()->>'is_anonymous')::boolean, false) = false)
        WITH CHECK (coalesce((auth.jwt()->>'is_anonymous')::boolean, false) = false)
      $pol$,
      t
    );
  END LOOP;
END $$;

DROP POLICY IF EXISTS deny_anonymous_users ON storage.objects;
CREATE POLICY deny_anonymous_users ON storage.objects
  AS RESTRICTIVE
  FOR ALL
  TO authenticated
  USING (coalesce((auth.jwt()->>'is_anonymous')::boolean, false) = false)
  WITH CHECK (coalesce((auth.jwt()->>'is_anonymous')::boolean, false) = false);

DROP POLICY IF EXISTS "batch_jobs_all" ON public.batch_jobs;
