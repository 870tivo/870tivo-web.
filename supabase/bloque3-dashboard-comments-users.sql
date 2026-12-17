-- ============================================================================
-- Script: supabase/bloque3-dashboard-comments-users.sql
-- Propósito (Bloque 3 — 870tivo):
--   1. Crear tabla `public.post_views_daily` + actualizar RPC `increment_post_views`
--      con backfill seguro desde `public.posts` para gráficas de vistas por día.
--   2. Agregar columnas de moderación y respuesta en `public.comments`
--      (`status`, `approved_at`, `approved_by`, `admin_reply`, `replied_at`, `replied_by`),
--      marcando comentarios históricos como `'aprobado'` y los nuevos como `'pendiente'`.
--   3. Endurecer RLS en `public.audit_log` para lectura exclusiva de Super Administrador.
--   4. Agregar columna `registered_at timestamptz` a `public.profiles` con backfill seguro
--      solo para usuarios activados (sin marcar invitaciones pendientes).
--   5. Recargar esquema de PostgREST (`NOTIFY pgrst, 'reload schema'`).
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. VISTAS DIARIAS DE PUBLICACIONES (`public.post_views_daily`)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.post_views_daily (
  post_id    uuid        NOT NULL REFERENCES public.posts(id) ON DELETE CASCADE,
  view_date  date        NOT NULL,
  views      integer     NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (post_id, view_date)
);

CREATE INDEX IF NOT EXISTS idx_post_views_daily_view_date
  ON public.post_views_daily (view_date DESC);

ALTER TABLE public.post_views_daily ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'post_views_daily'
      AND policyname = 'service_role_full_access_post_views_daily'
  ) THEN
    CREATE POLICY service_role_full_access_post_views_daily
      ON public.post_views_daily FOR ALL TO service_role
      USING (true) WITH CHECK (true);
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.increment_post_views(post_slug text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_post_id uuid;
BEGIN
  UPDATE public.posts
  SET views = views + 1
  WHERE slug = post_slug
  RETURNING id INTO v_post_id;

  IF v_post_id IS NOT NULL THEN
    BEGIN
      INSERT INTO public.post_views_daily (post_id, view_date, views, updated_at)
      VALUES (v_post_id, (now() AT TIME ZONE 'America/Bogota')::date, 1, now())
      ON CONFLICT (post_id, view_date) DO UPDATE
      SET views = public.post_views_daily.views + 1,
          updated_at = now();
    EXCEPTION
      WHEN OTHERS THEN
        NULL;
    END;
  END IF;
END;
$$;

-- Backfill seguro: si un post publicado ya tiene vistas y ninguna fila diaria,
-- registra sus vistas acumuladas en su fecha de creación (America/Bogota).
INSERT INTO public.post_views_daily (post_id, view_date, views, updated_at)
SELECT
  p.id,
  (p.created_at AT TIME ZONE 'America/Bogota')::date,
  p.views,
  now()
FROM public.posts p
WHERE p.status = 'publicado'
  AND COALESCE(p.views, 0) > 0
  AND NOT EXISTS (
    SELECT 1
    FROM public.post_views_daily d
    WHERE d.post_id = p.id
  )
ON CONFLICT (post_id, view_date) DO NOTHING;

-- ----------------------------------------------------------------------------
-- 2. MODERACIÓN Y RESPUESTA EN COMENTARIOS (`public.comments`)
-- ----------------------------------------------------------------------------
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'comments'
      AND column_name = 'status'
  ) THEN
    ALTER TABLE public.comments
      ADD COLUMN status text NOT NULL DEFAULT 'aprobado'
      CHECK (status IN ('pendiente', 'aprobado'));
  END IF;

  ALTER TABLE public.comments
    ALTER COLUMN status SET DEFAULT 'pendiente';
END;
$$;

ALTER TABLE public.comments
  ADD COLUMN IF NOT EXISTS approved_at timestamptz,
  ADD COLUMN IF NOT EXISTS approved_by text,
  ADD COLUMN IF NOT EXISTS admin_reply text,
  ADD COLUMN IF NOT EXISTS replied_at  timestamptz,
  ADD COLUMN IF NOT EXISTS replied_by  text;

CREATE INDEX IF NOT EXISTS comments_status_created_idx
  ON public.comments (status, created_at DESC);

-- ----------------------------------------------------------------------------
-- 3. BITÁCORA DE AUDITORÍA RESTRINGIDA A SUPER ADMINISTRADOR (`public.audit_log`)
-- ----------------------------------------------------------------------------
DROP POLICY IF EXISTS authenticated_read_audit_log ON public.audit_log;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'audit_log'
      AND policyname = 'superadmin_read_audit_log'
  ) THEN
    CREATE POLICY superadmin_read_audit_log
      ON public.audit_log FOR SELECT TO authenticated
      USING (
        EXISTS (
          SELECT 1
          FROM public.user_roles ur
          JOIN public.roles r ON r.id = ur.role_id
          WHERE ur.user_id = auth.uid()
            AND lower(trim(r.name)) IN ('super administrador', 'superadmin')
        )
      );
  END IF;
END;
$$;

-- ----------------------------------------------------------------------------
-- 4. FECHA REAL DE REGISTRO EN PERFILES (`public.profiles.registered_at`)
-- ----------------------------------------------------------------------------
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS registered_at timestamptz;

CREATE INDEX IF NOT EXISTS idx_profiles_registered_at
  ON public.profiles (registered_at DESC)
  WHERE registered_at IS NOT NULL;

UPDATE public.profiles p
SET registered_at = COALESCE(
  CASE
    WHEN (u.raw_user_meta_data->>'registered_at') ~ '^\d{4}-\d{2}-\d{2}T'
      THEN (u.raw_user_meta_data->>'registered_at')::timestamptz
    ELSE NULL
  END,
  u.email_confirmed_at,
  u.confirmed_at,
  CASE
    WHEN COALESCE(trim(p.first_name), '') <> ''
      OR COALESCE(trim(p.last_name), '') <> ''
      THEN COALESCE(p.updated_at, u.last_sign_in_at, u.created_at)
    ELSE u.last_sign_in_at
  END
)
FROM auth.users u
WHERE p.id = u.id
  AND p.registered_at IS NULL
  AND (
    COALESCE(trim(p.first_name), '') <> ''
    OR COALESCE(trim(p.last_name), '') <> ''
    OR u.email_confirmed_at IS NOT NULL
    OR u.confirmed_at IS NOT NULL
    OR u.last_sign_in_at IS NOT NULL
  );

-- ----------------------------------------------------------------------------
-- 5. RECARGAR CACHÉ DE ESQUEMA POSTGREST
-- ----------------------------------------------------------------------------
NOTIFY pgrst, 'reload schema';

