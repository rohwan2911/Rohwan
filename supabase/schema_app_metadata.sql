-- GREEN AGRI-EXPORTS — public.app_metadata schema & RLS
-- Mirrors live table on Supabase project cqxchzwksyfwguzavqbz

CREATE TABLE IF NOT EXISTS public.app_metadata (
  namespace text NOT NULL,
  entity_id text NOT NULL,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (namespace, entity_id)
);

ALTER TABLE public.app_metadata ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS app_metadata_active_roles ON public.app_metadata;
CREATE POLICY app_metadata_active_roles
  ON public.app_metadata
  FOR ALL
  TO authenticated
  USING ((SELECT private.current_app_role()) = ANY (ARRAY['ADMIN'::text, 'SALE'::text, 'XNK'::text]))
  WITH CHECK ((SELECT private.current_app_role()) = ANY (ARRAY['ADMIN'::text, 'SALE'::text, 'XNK'::text]));
