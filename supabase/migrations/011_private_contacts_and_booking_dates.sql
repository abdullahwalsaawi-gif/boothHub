-- =========================================================================
-- بوث هب | Booth Hub - Migration 011: خصوصية بيانات التواصل وإغلاق حجز المعارض التي بدأت
-- =========================================================================
-- يُطبَّق بعد 010. قابل لإعادة التشغيل ولا يحذف أي بيانات.
--   - profiles: كل مستخدم يقرأ ملفه فقط (كان مقروءاً لأي زائر).
--   - organizations: تقرؤها الجهة نفسها فقط، لأنها تحوي بريد المنظم وجواله.
--   - exhibitions.organizer_name: اسم الجهة المعروض للزوار بدون بيانات تواصلها.
--   - newsletter_subscribers: لا يقرؤها إلا service_role.
--   - يُرفض أي حجز جديد من يوم بداية المعرض بتوقيت الرياض.
-- =========================================================================

BEGIN;

-- 1. اسم الجهة المنظمة داخل المعرض، وتضبطه القاعدة وحدها
ALTER TABLE public.exhibitions ADD COLUMN IF NOT EXISTS organizer_name TEXT;

CREATE OR REPLACE FUNCTION public.set_exhibition_organizer_name()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  NEW.organizer_name := (SELECT o.name FROM public.organizations o WHERE o.id = NEW.organization_id);
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS set_exhibition_organizer_name ON public.exhibitions;
CREATE TRIGGER set_exhibition_organizer_name
BEFORE INSERT OR UPDATE ON public.exhibitions
FOR EACH ROW EXECUTE FUNCTION public.set_exhibition_organizer_name();

CREATE OR REPLACE FUNCTION public.sync_organizer_name()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  UPDATE public.exhibitions SET organizer_name = NEW.name WHERE organization_id = NEW.id;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS sync_organizer_name ON public.organizations;
CREATE TRIGGER sync_organizer_name
AFTER UPDATE OF name ON public.organizations
FOR EACH ROW WHEN (OLD.name IS DISTINCT FROM NEW.name)
EXECUTE FUNCTION public.sync_organizer_name();

UPDATE public.exhibitions e
SET organizer_name = o.name
FROM public.organizations o
WHERE o.id = e.organization_id AND e.organizer_name IS DISTINCT FROM o.name;

-- 2. إسقاط كل سياسات القراءة القديمة على الجداول الثلاثة أياً كان اسمها
DO $$
DECLARE
  v_policy RECORD;
BEGIN
  FOR v_policy IN
    SELECT tablename, policyname FROM pg_catalog.pg_policies
    WHERE schemaname = 'public' AND cmd = 'SELECT'
      AND tablename IN ('profiles', 'organizations', 'newsletter_subscribers')
  LOOP
    EXECUTE pg_catalog.format('DROP POLICY %I ON public.%I', v_policy.policyname, v_policy.tablename);
  END LOOP;
END $$;

CREATE POLICY "Users can view own profile"
ON public.profiles FOR SELECT TO authenticated
USING (id = auth.uid());

CREATE POLICY "Organizations viewable by their own people"
ON public.organizations FOR SELECT TO authenticated
USING (
  public.is_organization_member(id)
  OR (
    NULLIF(pg_catalog.btrim(contact_email), '') IS NOT NULL
    AND pg_catalog.lower(pg_catalog.btrim(contact_email))
      = pg_catalog.lower(pg_catalog.btrim(auth.jwt() ->> 'email'))
  )
);

-- 3. لا حجز جديد من يوم بداية المعرض
CREATE OR REPLACE FUNCTION public.reject_started_exhibition_booking()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.exhibitions e
    WHERE e.id = NEW.exhibition_id
      AND e.start_date <= (pg_catalog.now() AT TIME ZONE 'Asia/Riyadh')::DATE
  ) THEN
    RAISE EXCEPTION 'انتهى وقت الحجز لأن المعرض بدأ';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS reject_started_exhibition_booking ON public.bookings;
CREATE TRIGGER reject_started_exhibition_booking
BEFORE INSERT ON public.bookings
FOR EACH ROW EXECUTE FUNCTION public.reject_started_exhibition_booking();

COMMIT;
