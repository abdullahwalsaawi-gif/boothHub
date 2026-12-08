-- =========================================================================
-- بوث هب | Booth Hub - Migration 010: تأمين صلاحيات الحجوزات
-- =========================================================================
-- قبل هذا الملف كان أي عارض مسجل يستطيع، عبر Supabase API مباشرة:
--   1) إدراج حجز بحالة confirmed وبأي مبلغ.
--   2) تعديل حالة حجزه أو مبلغه أو البوث المرتبط به.
--   3) انتحال صفة منظم بتغيير profiles.email إلى بريد المنظمة المعلن.
--
-- بعده:
--   - إنشاء الحجز عبر الدالة create_booth_booking فقط (السعر من البوث، والحالة pending).
--   - العمودان الوحيدان القابلان للتعديل: status و updated_at.
--   - العارض يلغي حجزه فقط، والمنظم يؤكد أو يرفض أو يلغي.
--
-- انشر تحديث src/app/actions/bookings.ts معه. الملف قابل لإعادة التشغيل،
-- ولا يعدّل بيانات أي حجز، ولا يعتمد على العمود organizer_id من Migration 003.
-- =========================================================================

BEGIN;

-- 1. صفة المنظم: عضوية المنظمة، أو البريد الموثق في الجلسة (وليس profiles.email القابل للتعديل)
CREATE OR REPLACE FUNCTION public.is_exhibition_organizer(exh_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.exhibitions e
    JOIN public.organization_members om ON om.organization_id = e.organization_id
    WHERE e.id = exh_id
      AND om.user_id = auth.uid()
  )
  OR EXISTS (
    SELECT 1
    FROM public.exhibitions e
    JOIN public.organizations o ON o.id = e.organization_id
    WHERE e.id = exh_id
      AND NULLIF(pg_catalog.btrim(o.contact_email), '') IS NOT NULL
      AND pg_catalog.lower(pg_catalog.btrim(o.contact_email))
        = pg_catalog.lower(pg_catalog.btrim(auth.jwt() ->> 'email'))
  );
$$;

-- 2. إسقاط كل سياسات جدول الحجوزات أياً كان اسمها، لأن السياسات المتساهلة تُجمع بـ OR
--    وبقاء واحدة قديمة يكفي لإبطال الإصلاح
DO $$
DECLARE
  v_policy RECORD;
BEGIN
  FOR v_policy IN
    SELECT policyname FROM pg_catalog.pg_policies
    WHERE schemaname = 'public' AND tablename = 'bookings'
  LOOP
    EXECUTE pg_catalog.format('DROP POLICY %I ON public.bookings', v_policy.policyname);
  END LOOP;
END $$;

ALTER TABLE public.bookings ENABLE ROW LEVEL SECURITY;

-- 3. صلاحيات الجدول: لا إدراج ولا حذف مباشر، والتعديل على عمودين فقط
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.bookings FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.bookings TO authenticated;
GRANT UPDATE (status, updated_at) ON public.bookings TO authenticated;

-- 4. السياسات الجديدة
CREATE POLICY "Bookings viewable by exhibitor or organizer"
ON public.bookings FOR SELECT TO authenticated
USING (
  exhibitor_id = auth.uid()
  OR public.is_exhibition_organizer(exhibition_id)
);

CREATE POLICY "Exhibitors can only cancel own active bookings"
ON public.bookings FOR UPDATE TO authenticated
USING (
  exhibitor_id = auth.uid()
  AND status IN ('pending', 'confirmed')
)
WITH CHECK (
  exhibitor_id = auth.uid()
  AND status = 'cancelled'
);

CREATE POLICY "Organizers can decide bookings of own exhibitions"
ON public.bookings FOR UPDATE TO authenticated
USING (
  public.is_exhibition_organizer(exhibition_id)
)
WITH CHECK (
  public.is_exhibition_organizer(exhibition_id)
  AND status IN ('confirmed', 'rejected', 'cancelled')
);

-- 5. دالة الحجز: أصبحت المسار الوحيد، فأضيف إليها التحقق من نشر المعرض وتثبيت search_path
CREATE OR REPLACE FUNCTION public.create_booth_booking(
    p_booth_id UUID,
    p_exhibition_id UUID,
    p_organization_name TEXT,
    p_contact_name TEXT,
    p_contact_phone TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_user_id UUID;
    v_booth RECORD;
    v_booking_ref TEXT;
    v_booking_id UUID;
BEGIN
    v_user_id := auth.uid();
    IF v_user_id IS NULL THEN
        RAISE EXCEPTION 'المستخدم غير مسجل الدخول';
    END IF;

    IF public.is_exhibition_organizer(p_exhibition_id) THEN
        RAISE EXCEPTION 'لا يمكنك حجز بوث في معرض تديره. يمكنك إدارة البوثات والحجوزات من لوحة تحكم المنظم.';
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM public.exhibitions e
        WHERE e.id = p_exhibition_id AND e.status = 'published'
    ) THEN
        RAISE EXCEPTION 'هذا المعرض غير متاح للحجز حالياً';
    END IF;

    -- قفل سجل البوث لمنع الحجز المتزامن
    SELECT * INTO v_booth
    FROM public.booths
    WHERE id = p_booth_id AND exhibition_id = p_exhibition_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'البوث غير موجود في هذا المعرض';
    END IF;

    IF v_booth.operational_status <> 'operational' THEN
        RAISE EXCEPTION 'البوث غير متاح حالياً للحجز (تحت الصيانة أو مغلق)';
    END IF;

    IF EXISTS (
        SELECT 1 FROM public.bookings
        WHERE booth_id = p_booth_id AND status IN ('pending', 'confirmed')
    ) THEN
        RAISE EXCEPTION 'عذراً، هذا البوث محجوز بالفعل أو قيد المراجعة';
    END IF;

    v_booking_ref := 'BH-' || pg_catalog.to_char(pg_catalog.now(), 'YYMM') || '-'
        || pg_catalog.upper(pg_catalog.substr(pg_catalog.md5(pg_catalog.random()::TEXT), 1, 6));

    INSERT INTO public.bookings (
        booking_reference, booth_id, exhibition_id, exhibitor_id,
        organization_name, contact_name, contact_phone,
        total_amount, currency, status
    ) VALUES (
        v_booking_ref, p_booth_id, p_exhibition_id, v_user_id,
        p_organization_name, p_contact_name, p_contact_phone,
        v_booth.price, v_booth.currency, 'pending'
    ) RETURNING id INTO v_booking_id;

    INSERT INTO public.notifications (user_id, title, message, type)
    VALUES (
        v_user_id,
        'تم استلام طلب الحجز',
        'تم استلام طلب حجز البوث رقم ' || v_booth.booth_number || ' بنجاح وهو قيد المراجعة.',
        'success'
    );

    RETURN pg_catalog.jsonb_build_object(
        'success', true,
        'booking_id', v_booking_id,
        'booking_reference', v_booking_ref
    );
END;
$$;

REVOKE ALL ON FUNCTION public.create_booth_booking(UUID, UUID, TEXT, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_booth_booking(UUID, UUID, TEXT, TEXT, TEXT) TO authenticated;

COMMIT;

-- =========================================================================
-- فحص يدوي اختياري (قراءة فقط): حجوزات يختلف مبلغها عن سعر البوث الحالي.
-- الاختلاف ليس دليلاً قاطعاً، فقد يكون المنظم غيّر السعر بعد الحجز.
--
-- SELECT b.booking_reference, b.status, b.total_amount, bo.price, b.created_at
-- FROM public.bookings b JOIN public.booths bo ON bo.id = b.booth_id
-- WHERE b.total_amount <> bo.price AND b.status IN ('pending', 'confirmed');
-- =========================================================================
