-- Per-user Gmail / Google Workspace OAuth refresh token storage (server-only)
-- Accessible strictly via SUPABASE_SERVICE_ROLE_KEY inside Vercel serverless functions.

CREATE TABLE IF NOT EXISTS public.user_gmail_tokens (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email text NOT NULL,
  refresh_token text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.user_gmail_tokens ENABLE ROW LEVEL SECURITY;

-- Zero client policies: block all direct access from browser / anon / authenticated roles.
REVOKE ALL ON TABLE public.user_gmail_tokens FROM PUBLIC, anon, authenticated;
