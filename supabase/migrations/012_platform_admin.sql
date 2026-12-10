-- =========================================================================
-- بوث هب | Booth Hub - Migration 012: إدارة المنصة
-- =========================================================================
-- يُطبَّق بعد 011. قابل لإعادة التشغيل.
--   - platform_admins: من يدير المنصة. لا يضاف أحد إلا من SQL Editor (انظر آخر الملف).
--   - اعتماد الجهات المنظمة: لا تنشر جهة معارضها قبل اعتمادها.
--   - إخفاء إداري للمعارض لا يستطيع المنظم التراجع عنه.
--   - إيقاف الحسابات، وسجل لكل إجراء إداري، وإشعارات تلقائية للحجوزات والاعتماد.
-- كل إجراءات الأدمن دوال تتحقق من الصلاحية داخل القاعدة نفسها.
-- =========================================================================

BEGIN;

-- 1. الأدمن ----------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.platform_admins (
  user_id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE public.platform_admins ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.platform_admins FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.is_platform_admin()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (SELECT 1 FROM public.platform_admins a WHERE a.user_id = auth.uid());
$$;
REVOKE ALL ON FUNCTION public.is_platform_admin() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_platform_admin() TO authenticated;

-- 2. أعمدة الاعتماد والإخفاء والإيقاف ---------------------------------------
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'organizations' AND column_name = 'approval_status'
  ) THEN
    ALTER TABLE public.organizations
      ADD COLUMN approval_status TEXT NOT NULL DEFAULT 'pending'
      CHECK (approval_status IN ('pending', 'approved', 'rejected', 'suspended'));
    -- الجهات الموجودة قبل هذا الملف تُعتمد تلقائياً
    UPDATE public.organizations SET approval_status = 'approved';
  END IF;
END $$;

ALTER TABLE public.organizations ADD COLUMN IF NOT EXISTS review_note TEXT;
ALTER TABLE public.organizations ADD COLUMN IF NOT EXISTS reviewed_at TIMESTAMPTZ;
ALTER TABLE public.organizations ADD COLUMN IF NOT EXISTS reviewed_by UUID REFERENCES auth.users(id) ON DELETE SET NULL;

ALTER TABLE public.exhibitions ADD COLUMN IF NOT EXISTS admin_hidden BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE public.exhibitions ADD COLUMN IF NOT EXISTS admin_hidden_reason TEXT;
ALTER TABLE public.exhibitions ADD COLUMN IF NOT EXISTS admin_hidden_at TIMESTAMPTZ;

ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS suspended_at TIMESTAMPTZ;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS suspended_reason TEXT;

-- 3. حراسة الحقول الإدارية من التعديل المباشر --------------------------------
-- auth.uid() يكون فارغاً لمفتاح service_role وللاتصال المباشر، فتمر تلك الطلبات.
CREATE OR REPLACE FUNCTION public.guard_organization_review()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF auth.uid() IS NULL OR public.is_platform_admin() THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' THEN
    NEW.approval_status := 'pending';
    NEW.review_note := NULL;
    NEW.reviewed_at := NULL;
    NEW.reviewed_by := NULL;
  ELSIF (NEW.approval_status, NEW.review_note, NEW.reviewed_at, NEW.reviewed_by)
        IS DISTINCT FROM (OLD.approval_status, OLD.review_note, OLD.reviewed_at, OLD.reviewed_by) THEN
    RAISE EXCEPTION 'حالة اعتماد الجهة تغيّرها إدارة المنصة فقط';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS guard_organization_review ON public.organizations;
CREATE TRIGGER guard_organization_review
BEFORE INSERT OR UPDATE ON public.organizations
FOR EACH ROW EXECUTE FUNCTION public.guard_organization_review();

CREATE OR REPLACE FUNCTION public.guard_exhibition_publishing()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_approval TEXT;
BEGIN
  IF auth.uid() IS NULL OR public.is_platform_admin() THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    NEW.admin_hidden := false;
    NEW.admin_hidden_reason := NULL;
    NEW.admin_hidden_at := NULL;
  ELSIF (NEW.admin_hidden, NEW.admin_hidden_reason, NEW.admin_hidden_at)
        IS DISTINCT FROM (OLD.admin_hidden, OLD.admin_hidden_reason, OLD.admin_hidden_at) THEN
    RAISE EXCEPTION 'الإخفاء الإداري تغيّره إدارة المنصة فقط';
  END IF;

  -- القيد عند الانتقال إلى «منشور» فقط، حتى لا يُمنع تعديل معرض منشور أصلاً
  IF NEW.status = 'published' AND (TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM 'published') THEN
    IF NEW.admin_hidden THEN
      RAISE EXCEPTION 'أخفت إدارة المنصة هذا المعرض. تواصل معها لإعادة نشره';
    END IF;
    SELECT o.approval_status INTO v_approval FROM public.organizations o WHERE o.id = NEW.organization_id;
    IF v_approval IS DISTINCT FROM 'approved' THEN
      RAISE EXCEPTION 'لا يمكن نشر المعرض قبل اعتماد جهتك من إدارة المنصة';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS guard_exhibition_publishing ON public.exhibitions;
CREATE TRIGGER guard_exhibition_publishing
BEFORE INSERT OR UPDATE ON public.exhibitions
FOR EACH ROW EXECUTE FUNCTION public.guard_exhibition_publishing();

CREATE OR REPLACE FUNCTION public.guard_profile_admin_fields()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF auth.uid() IS NULL OR public.is_platform_admin() THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' THEN
    NEW.suspended_at := NULL;
    NEW.suspended_reason := NULL;
  ELSIF (NEW.suspended_at, NEW.suspended_reason) IS DISTINCT FROM (OLD.suspended_at, OLD.suspended_reason) THEN
    RAISE EXCEPTION 'إيقاف الحسابات من صلاحية إدارة المنصة فقط';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS guard_profile_admin_fields ON public.profiles;
CREATE TRIGGER guard_profile_admin_fields
BEFORE INSERT OR UPDATE ON public.profiles
FOR EACH ROW EXECUTE FUNCTION public.guard_profile_admin_fields();

-- 4. قراءة كل شيء للأدمن ------------------------------------------------------
DO $$
DECLARE
  t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['profiles', 'organizations', 'organization_members', 'exhibitions',
                           'exhibition_plans', 'booths', 'bookings', 'notifications',
                           'newsletter_subscribers', 'audit_logs', 'payments']
  LOOP
    IF to_regclass('public.' || t) IS NOT NULL THEN
      EXECUTE pg_catalog.format('DROP POLICY IF EXISTS "Platform admins can read all" ON public.%I', t);
      EXECUTE pg_catalog.format(
        'CREATE POLICY "Platform admins can read all" ON public.%I FOR SELECT TO authenticated USING (public.is_platform_admin())', t);
      EXECUTE pg_catalog.format('GRANT SELECT ON public.%I TO authenticated', t);
    END IF;
  END LOOP;
END $$;

-- 5. السجل والإشعارات (دوال داخلية، لا تُستدعى من الموقع) ---------------------
CREATE OR REPLACE FUNCTION public.write_audit_log(p_action TEXT, p_entity_type TEXT, p_entity_id TEXT, p_details JSONB)
RETURNS VOID
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $$
  INSERT INTO public.audit_logs (user_id, action, entity_type, entity_id, details)
  VALUES (auth.uid(), p_action, p_entity_type, p_entity_id, COALESCE(p_details, '{}'::jsonb));
$$;
REVOKE ALL ON FUNCTION public.write_audit_log(TEXT, TEXT, TEXT, JSONB) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.notify_organization(p_org UUID, p_title TEXT, p_message TEXT, p_type TEXT)
RETURNS VOID
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $$
  INSERT INTO public.notifications (user_id, title, message, type)
  SELECT om.user_id, p_title, p_message, p_type
  FROM public.organization_members om
  WHERE om.organization_id = p_org AND om.role IN ('owner', 'admin');
$$;
REVOKE ALL ON FUNCTION public.notify_organization(UUID, TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;

-- إشعارات الحجز: الطلب الجديد يصل للمنظم، وقرار المنظم يصل للعارض، وإلغاء العارض يصل للمنظم
CREATE OR REPLACE FUNCTION public.notify_booking_change()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_org UUID;
  v_title TEXT;
  v_booth TEXT;
BEGIN
  SELECT e.organization_id, e.title INTO v_org, v_title FROM public.exhibitions e WHERE e.id = NEW.exhibition_id;
  SELECT b.booth_number INTO v_booth FROM public.booths b WHERE b.id = NEW.booth_id;

  IF TG_OP = 'INSERT' THEN
    PERFORM public.notify_organization(v_org, 'طلب حجز جديد',
      'وصل طلب حجز للبوث ' || COALESCE(v_booth, '') || ' في «' || COALESCE(v_title, '') || '» برقم ' || NEW.booking_reference || '.',
      'info');
  ELSIF NEW.status IS DISTINCT FROM OLD.status THEN
    IF auth.uid() = NEW.exhibitor_id THEN
      IF NEW.status = 'cancelled' THEN
        PERFORM public.notify_organization(v_org, 'ألغى العارض طلبه',
          'ألغى العارض الحجز ' || NEW.booking_reference || ' للبوث ' || COALESCE(v_booth, '') || '.', 'warning');
      END IF;
    ELSE
      INSERT INTO public.notifications (user_id, title, message, type)
      VALUES (
        NEW.exhibitor_id,
        CASE NEW.status WHEN 'confirmed' THEN 'تأكد حجزك' WHEN 'rejected' THEN 'رُفض طلب الحجز' ELSE 'أُلغي الحجز' END,
        CASE NEW.status
          WHEN 'confirmed' THEN 'أكّد المنظم حجز البوث ' || COALESCE(v_booth, '') || ' في «' || COALESCE(v_title, '') || '» (' || NEW.booking_reference || ').'
          WHEN 'rejected' THEN 'رفض المنظم طلب حجز البوث ' || COALESCE(v_booth, '') || ' في «' || COALESCE(v_title, '') || '» (' || NEW.booking_reference || ').'
          ELSE 'أُلغي حجز البوث ' || COALESCE(v_booth, '') || ' في «' || COALESCE(v_title, '') || '» (' || NEW.booking_reference || ').'
        END,
        CASE NEW.status WHEN 'confirmed' THEN 'success' WHEN 'rejected' THEN 'error' ELSE 'warning' END
      );
    END IF;
  END IF;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS notify_booking_change ON public.bookings;
CREATE TRIGGER notify_booking_change
AFTER INSERT OR UPDATE OF status ON public.bookings
FOR EACH ROW EXECUTE FUNCTION public.notify_booking_change();

-- 6. إجراءات الأدمن -----------------------------------------------------------
CREATE OR REPLACE FUNCTION public.require_platform_admin()
RETURNS VOID
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NOT public.is_platform_admin() THEN
    RAISE EXCEPTION 'هذا الإجراء لإدارة المنصة فقط';
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.require_platform_admin() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.admin_set_organization_status(p_org UUID, p_status TEXT, p_note TEXT DEFAULT NULL)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_name TEXT;
  v_hidden INT := 0;
BEGIN
  PERFORM public.require_platform_admin();
  IF p_status NOT IN ('pending', 'approved', 'rejected', 'suspended') THEN
    RAISE EXCEPTION 'حالة غير معروفة';
  END IF;
  IF p_status IN ('rejected', 'suspended') AND NULLIF(pg_catalog.btrim(COALESCE(p_note, '')), '') IS NULL THEN
    RAISE EXCEPTION 'اكتب سبب الرفض أو الإيقاف، لأنه يصل للمنظم';
  END IF;

  UPDATE public.organizations
  SET approval_status = p_status,
      review_note = NULLIF(pg_catalog.btrim(COALESCE(p_note, '')), ''),
      reviewed_at = pg_catalog.now(),
      reviewed_by = auth.uid()
  WHERE id = p_org
  RETURNING name INTO v_name;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'الجهة غير موجودة';
  END IF;

  -- الجهة المرفوضة أو الموقوفة تختفي معارضها المنشورة من الموقع
  IF p_status IN ('rejected', 'suspended') THEN
    UPDATE public.exhibitions SET status = 'hidden'
    WHERE organization_id = p_org AND status = 'published';
    GET DIAGNOSTICS v_hidden = ROW_COUNT;
  END IF;

  PERFORM public.notify_organization(p_org,
    CASE p_status WHEN 'approved' THEN 'اعتُمدت جهتك' WHEN 'rejected' THEN 'لم تُعتمد جهتك'
                  WHEN 'suspended' THEN 'أُوقفت جهتك' ELSE 'جهتك قيد المراجعة' END,
    CASE p_status
      WHEN 'approved' THEN 'اعتمدت إدارة بوث هب جهتك، وتقدر الحين تنشر معارضك.'
      WHEN 'rejected' THEN 'لم تُعتمد جهتك. السبب: ' || p_note
      WHEN 'suspended' THEN 'أُوقفت جهتك وأُخفيت معارضها. السبب: ' || p_note
      ELSE 'أعادت الإدارة جهتك إلى المراجعة.'
    END,
    CASE p_status WHEN 'approved' THEN 'success' WHEN 'pending' THEN 'info' ELSE 'error' END);

  PERFORM public.write_audit_log('organization.' || p_status, 'organization', p_org::TEXT,
    pg_catalog.jsonb_build_object('name', v_name, 'note', p_note, 'hidden_exhibitions', v_hidden));
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_set_exhibition_hidden(p_exhibition UUID, p_hidden BOOLEAN, p_reason TEXT DEFAULT NULL)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_org UUID;
  v_title TEXT;
BEGIN
  PERFORM public.require_platform_admin();
  IF p_hidden AND NULLIF(pg_catalog.btrim(COALESCE(p_reason, '')), '') IS NULL THEN
    RAISE EXCEPTION 'اكتب سبب الإخفاء، لأنه يصل للمنظم';
  END IF;

  IF p_hidden THEN
    UPDATE public.exhibitions
    SET status = CASE WHEN status = 'published' THEN 'hidden' ELSE status END,
        admin_hidden = true, admin_hidden_reason = pg_catalog.btrim(p_reason), admin_hidden_at = pg_catalog.now()
    WHERE id = p_exhibition
    RETURNING organization_id, title INTO v_org, v_title;
  ELSE
    -- رفع الإخفاء لا ينشر المعرض تلقائياً: المنظم يقرر متى ينشره
    UPDATE public.exhibitions
    SET admin_hidden = false, admin_hidden_reason = NULL, admin_hidden_at = NULL
    WHERE id = p_exhibition
    RETURNING organization_id, title INTO v_org, v_title;
  END IF;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'المعرض غير موجود';
  END IF;

  PERFORM public.notify_organization(v_org,
    CASE WHEN p_hidden THEN 'أخفت الإدارة معرضك' ELSE 'رُفع الإخفاء عن معرضك' END,
    CASE WHEN p_hidden THEN 'أُخفي «' || v_title || '» من الموقع. السبب: ' || p_reason
         ELSE 'تقدر تعيد نشر «' || v_title || '» من لوحة المنظم.' END,
    CASE WHEN p_hidden THEN 'warning' ELSE 'info' END);

  PERFORM public.write_audit_log(CASE WHEN p_hidden THEN 'exhibition.hidden' ELSE 'exhibition.unhidden' END,
    'exhibition', p_exhibition::TEXT, pg_catalog.jsonb_build_object('title', v_title, 'reason', p_reason));
END;
$$;

-- يحفظ حالة الإيقاف في الملف الشخصي. منع الدخول الفعلي يتم من الموقع عبر Supabase Auth.
CREATE OR REPLACE FUNCTION public.admin_set_user_suspended(p_user UUID, p_suspended BOOLEAN, p_reason TEXT DEFAULT NULL)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_email TEXT;
BEGIN
  PERFORM public.require_platform_admin();
  IF p_user = auth.uid() THEN
    RAISE EXCEPTION 'لا يمكنك إيقاف حسابك';
  END IF;
  IF EXISTS (SELECT 1 FROM public.platform_admins WHERE user_id = p_user) THEN
    RAISE EXCEPTION 'لا يمكن إيقاف حساب أدمن';
  END IF;
  IF p_suspended AND NULLIF(pg_catalog.btrim(COALESCE(p_reason, '')), '') IS NULL THEN
    RAISE EXCEPTION 'اكتب سبب الإيقاف';
  END IF;

  UPDATE public.profiles
  SET suspended_at = CASE WHEN p_suspended THEN pg_catalog.now() ELSE NULL END,
      suspended_reason = CASE WHEN p_suspended THEN pg_catalog.btrim(p_reason) ELSE NULL END
  WHERE id = p_user
  RETURNING email INTO v_email;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'المستخدم غير موجود';
  END IF;

  PERFORM public.write_audit_log(CASE WHEN p_suspended THEN 'user.suspended' ELSE 'user.restored' END,
    'user', p_user::TEXT, pg_catalog.jsonb_build_object('email', v_email, 'reason', p_reason));
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_overview()
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  PERFORM public.require_platform_admin();
  RETURN pg_catalog.jsonb_build_object(
    'users', (SELECT count(*) FROM public.profiles),
    'exhibitors', (SELECT count(*) FROM public.profiles WHERE account_type = 'exhibitor'),
    'organizers', (SELECT count(*) FROM public.profiles WHERE account_type = 'organizer'),
    'new_users_7d', (SELECT count(*) FROM public.profiles WHERE created_at > pg_catalog.now() - interval '7 days'),
    'suspended_users', (SELECT count(*) FROM public.profiles WHERE suspended_at IS NOT NULL),
    'organizations_pending', (SELECT count(*) FROM public.organizations WHERE approval_status = 'pending'),
    'organizations_approved', (SELECT count(*) FROM public.organizations WHERE approval_status = 'approved'),
    'exhibitions_published', (SELECT count(*) FROM public.exhibitions WHERE status = 'published'),
    'exhibitions_total', (SELECT count(*) FROM public.exhibitions WHERE status <> 'cancelled'),
    'exhibitions_admin_hidden', (SELECT count(*) FROM public.exhibitions WHERE admin_hidden),
    'bookings_pending', (SELECT count(*) FROM public.bookings WHERE status = 'pending'),
    'bookings_confirmed', (SELECT count(*) FROM public.bookings WHERE status = 'confirmed'),
    'bookings_total', (SELECT count(*) FROM public.bookings),
    'confirmed_value', (SELECT COALESCE(sum(total_amount), 0) FROM public.bookings WHERE status = 'confirmed'),
    'newsletter', (SELECT count(*) FROM public.newsletter_subscribers WHERE status = 'active')
  );
END;
$$;

DO $$
DECLARE
  f TEXT;
BEGIN
  FOREACH f IN ARRAY ARRAY['public.admin_set_organization_status(uuid, text, text)',
                           'public.admin_set_exhibition_hidden(uuid, boolean, text)',
                           'public.admin_set_user_suspended(uuid, boolean, text)',
                           'public.admin_overview()']
  LOOP
    EXECUTE 'REVOKE ALL ON FUNCTION ' || f || ' FROM PUBLIC, anon';
    EXECUTE 'GRANT EXECUTE ON FUNCTION ' || f || ' TO authenticated';
  END LOOP;
END $$;

COMMIT;

-- =========================================================================
-- إضافة أدمن (يُشغَّل يدوياً في SQL Editor بعد هذا الملف، ولا يُحفظ البريد في المستودع):
--
-- INSERT INTO public.platform_admins (user_id)
-- SELECT id FROM auth.users WHERE lower(email) = lower('ضع-البريد-هنا')
-- ON CONFLICT DO NOTHING;
-- =========================================================================
