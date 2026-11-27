-- =========================================================================
-- بوث هب | Booth Hub - المرحلة الثانية: عزل وإنشاء منظمات المنظمين بأمان تام
-- Migration: 008_secure_organizer_provisioning.sql
-- =========================================================================

-- 1. تطهير وإسقاط جميع سياسات الإدراج (INSERT) المفتوحة والقديمة مع ضمان قابلية إعادة التشغيل
DROP POLICY IF EXISTS "Authenticated users can join or add members" ON public.organization_members;
DROP POLICY IF EXISTS "Members can add other members" ON public.organization_members;
DROP POLICY IF EXISTS "Only organization admins can add members" ON public.organization_members;
DROP POLICY IF EXISTS "Only verified organization admins can add members" ON public.organization_members;
DROP POLICY IF EXISTS "Admins can only add non-owner members" ON public.organization_members;
DROP POLICY IF EXISTS "Organization members viewable by self or org members" ON public.organization_members;
DROP POLICY IF EXISTS "Admins can update non-owner members" ON public.organization_members;
DROP POLICY IF EXISTS "Only owners can remove members or self remove" ON public.organization_members;

-- 2. سياسة قراءة محكمة: المنظم يرى عضوياته هو فقط أو أعضاء منظمته
CREATE POLICY "Organization members viewable by self or org members"
ON public.organization_members FOR SELECT TO authenticated
USING (
    user_id = auth.uid() OR public.is_organization_member(organization_id)
);

-- 3. سياسة إدراج صارمة ومقيدة للأدوار (قابلية إعادة التشغيل Idempotent):
-- أ) لا يمكن لأي مستخدم إضافة أعضاء إلا إذا كان مالكاً أو مديراً للمنظمة (is_organization_admin).
-- ب) يُمنع منعاً باتاً للمدير العادي (أو أي شخص عبر الإدراج المباشر) منح دور 'owner' لأي مستخدم آخر.
--    منح دور 'owner' مقتصر حصراً على دالة إنشاء المنظمة الآمنة (secure_provision_organizer_organization).
--    الأدوار المسموح إضافتها بواسطة المديرين هي فقط: 'admin' و 'member'.
CREATE POLICY "Admins can only add non-owner members"
ON public.organization_members FOR INSERT TO authenticated
WITH CHECK (
    public.is_organization_admin(organization_id)
    AND role IN ('admin', 'member')
);

-- 4. سياسة تعديل محكمة (UPDATE):
-- أ) لا يمكن لأي مستخدم تعديل سجلات العضوية إلا مديري المنظمة (is_organization_admin).
-- ب) يُمنع منعاً باتاً ترقية أي عضو لدور 'owner'.
-- ج) لا يمكن تعديل سجل المالك الحالي (role = 'owner') عبر التعديل المباشر لمنع سلبه ملكيته.
CREATE POLICY "Admins can update non-owner members"
ON public.organization_members FOR UPDATE TO authenticated
USING (
    public.is_organization_admin(organization_id)
    AND role <> 'owner'
)
WITH CHECK (
    public.is_organization_admin(organization_id)
    AND role IN ('admin', 'member')
);

-- 5. سياسة حذف العضوية (DELETE):
-- أ) يُمنع منعاً باتاً للمالك حذف سجل عضويته أو إزالة ملكيته (role <> 'owner' إلزامي دائماً).
-- ب) يُسمح للعضو العادي أو المدير بالانسحاب من المنظمة بحذف عضويته بنفسه (user_id = auth.uid()).
-- ج) يُسمح لمالك المنظمة فقط بحذف وإزالة عضويات الأعضاء الآخرين (بشرط ألا يكون السجل المستهدف لمالك).
CREATE POLICY "Only owners can remove members or self remove"
ON public.organization_members FOR DELETE TO authenticated
USING (
    role <> 'owner'
    AND (
        user_id = auth.uid()
        OR EXISTS (
            SELECT 1 FROM public.organization_members om
            WHERE om.organization_id = organization_members.organization_id
              AND om.user_id = auth.uid()
              AND om.role = 'owner'
        )
    )
);

-- =========================================================================
-- 6. دالة RPC الأمنية المحمية: secure_provision_organizer_organization
-- =========================================================================
CREATE OR REPLACE FUNCTION public.secure_provision_organizer_organization(
    org_display_name TEXT DEFAULT NULL,
    org_phone TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = '' -- حماية تامة ضد هجمات البحث، تأهيل جميع الأسماء صراحة
AS $$
DECLARE
    v_user_id UUID;
    v_user_email TEXT;
    v_account_type TEXT;
    v_existing_org_id UUID;
    v_existing_role TEXT;
    v_new_org_id UUID;
    v_final_name TEXT;
    v_phone TEXT;
BEGIN
    -- أ) التحقق الصارم من جلسة المستخدم الحالية من توكن JWT
    v_user_id := auth.uid();
    IF v_user_id IS NULL THEN
        RAISE EXCEPTION 'غير مصرح: يجب تسجيل الدخول أولاً';
    END IF;

    -- ب) منع التكرار المتزامن عبر قفل استشاري مرتبط بهوية المستخدم
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext(v_user_id::text));

    -- ج) استخراج بيانات المستخدم الموثقة في profiles
    SELECT p.account_type, p.email, p.phone 
    INTO v_account_type, v_user_email, v_phone
    FROM public.profiles p
    WHERE p.id = v_user_id;

    IF v_user_email IS NULL THEN
        v_user_email := auth.jwt() ->> 'email';
    END IF;

    -- د) التحقق من أن الحساب مخصص للمنظمين فقط
    IF v_account_type IS DISTINCT FROM 'organizer' THEN
        RAISE EXCEPTION 'غير مصرح: هذه العملية مخصصة لحسابات المنظمين فقط';
    END IF;

    -- هـ) التحقق من العضويات السابقة للمستخدم في organization_members
    SELECT om.organization_id, om.role 
    INTO v_existing_org_id, v_existing_role
    FROM public.organization_members om
    WHERE om.user_id = v_user_id
    ORDER BY CASE WHEN om.role = 'owner' THEN 1 WHEN om.role = 'admin' THEN 2 ELSE 3 END
    LIMIT 1;

    -- إذا كان المستخدم مسجلاً بدور member عادي: نمنع إنشاء منظمة ونمنع انتحال دور المدير
    IF v_existing_org_id IS NOT NULL AND v_existing_role NOT IN ('owner', 'admin') THEN
        RETURN pg_catalog.jsonb_build_object(
            'success', false,
            'is_new', false,
            'organization_id', v_existing_org_id,
            'role', v_existing_role,
            'error', 'حسابك مسجل كعضو في منظمة قائمة وليس لديك صلاحية إدارة معارض مستقلة'
        );
    END IF;

    -- إذا كان مسجلاً كـ owner أو admin: نعيد المنظمة فوراً ونمنع التكرار
    IF v_existing_org_id IS NOT NULL THEN
        RETURN pg_catalog.jsonb_build_object(
            'success', true,
            'is_new', false,
            'organization_id', v_existing_org_id,
            'role', v_existing_role
        );
    END IF;

    -- و) إنشاء منظمة مستقلة جديدة كلياً لهذا المنظم مع استخدام الصياغة القياسية الدقيقة
    v_final_name := COALESCE(NULLIF(pg_catalog.btrim(org_display_name), ''), 'مؤسسة لتنظيم المعارض');
    v_phone := COALESCE(NULLIF(pg_catalog.btrim(org_phone), ''), v_phone, '');

    INSERT INTO public.organizations (name, contact_email, phone)
    VALUES (v_final_name, v_user_email, v_phone)
    RETURNING id INTO v_new_org_id;

    -- ز) ربط المستخدم بالمنظمة كـ owner بشكل حصري (الجهة الوحيدة المخولة بمنح دور owner)
    INSERT INTO public.organization_members (organization_id, user_id, role)
    VALUES (v_new_org_id, v_user_id, 'owner');

    RETURN pg_catalog.jsonb_build_object(
        'success', true,
        'is_new', true,
        'organization_id', v_new_org_id,
        'role', 'owner'
    );
END;
$$;

-- سحب الصلاحيات من الجميع ومنحها فقط للمستخدمين الموثقين
REVOKE ALL ON FUNCTION public.secure_provision_organizer_organization(TEXT, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.secure_provision_organizer_organization(TEXT, TEXT) FROM anon;
GRANT EXECUTE ON FUNCTION public.secure_provision_organizer_organization(TEXT, TEXT) TO authenticated;

-- =========================================================================
-- 7. معالجة بيانات الحسابين الحاليين بدقة متناهية
-- =========================================================================

-- الحساب الأول (عبدالله وليد): ربطه بمنظمته الحالية fbaca50f المالكة لمعرض عبير
INSERT INTO public.organization_members (organization_id, user_id, role)
SELECT 'fbaca50f-b1f1-4379-9a72-703ab248c362', '95bd4021-80ef-462c-9334-2bbf90601d7a', 'owner'
WHERE EXISTS (
    SELECT 1 FROM public.organizations o
    WHERE o.id = 'fbaca50f-b1f1-4379-9a72-703ab248c362' 
      AND pg_catalog.lower(pg_catalog.btrim(o.contact_email)) = 'abdullah.w.alsaawi@gmail.com'
)
AND NOT EXISTS (
    SELECT 1 FROM public.organization_members om
    WHERE om.organization_id = 'fbaca50f-b1f1-4379-9a72-703ab248c362'
)
ON CONFLICT (organization_id, user_id) DO NOTHING;

-- الحساب الثاني (محمد عبدالله): إنشاء منظمة مستقلة جديدة له وربطه بها كـ owner
DO $$
DECLARE
    v_user2_id UUID := '4bf14664-39ff-403a-88c3-c0c00feecb84';
    v_user2_email TEXT := 'aboday0076@gmail.com';
    v_new_org2 UUID;
BEGIN
    -- التحقق الصارم من عدم وجود أي عضوية أو منظمة مسجلة له
    IF NOT EXISTS (
        SELECT 1 FROM public.organization_members WHERE user_id = v_user2_id
    ) AND NOT EXISTS (
        SELECT 1 FROM public.organizations WHERE pg_catalog.lower(pg_catalog.btrim(contact_email)) = pg_catalog.lower(pg_catalog.btrim(v_user2_email))
    ) THEN
        INSERT INTO public.organizations (name, contact_email, phone)
        VALUES ('مؤسسة محمد عبدالله للمعارض', v_user2_email, '+966543833308')
        RETURNING id INTO v_new_org2;

        INSERT INTO public.organization_members (organization_id, user_id, role)
        VALUES (v_new_org2, v_user2_id, 'owner');
    END IF;
END $$;
