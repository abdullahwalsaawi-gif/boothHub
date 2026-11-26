-- Migration 007: Safe Cascade Deletion and Organizer RLS Policies
-- Platform: BoothHub (بوث هب)
-- Description:
-- 1. Updates Foreign Key constraints to CASCADE on deletion for child exhibition assets.
-- 2. Grants delete permissions to authenticated organizers for their own exhibitions and child booths.
-- 3. Enables organizers to cancel bookings belonging to their exhibitions upon deletion/cancellation.
-- 4. Cleans up any legacy orphaned booths that have no corresponding parent exhibition row.

-- 1. Foreign Key Cascades: Ensure booths and floor plans cascade on exhibition deletion
DO $$
BEGIN
  -- Re-apply foreign key for booths if not cascading
  IF EXISTS (
    SELECT 1 FROM information_schema.table_constraints 
    WHERE constraint_name = 'booths_exhibition_id_fkey' AND table_name = 'booths'
  ) THEN
    ALTER TABLE public.booths DROP CONSTRAINT booths_exhibition_id_fkey;
  END IF;

  ALTER TABLE public.booths
    ADD CONSTRAINT booths_exhibition_id_fkey
    FOREIGN KEY (exhibition_id)
    REFERENCES public.exhibitions(id)
    ON DELETE CASCADE;

  -- Re-apply foreign key for booth_floor_plans if table exists
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_name = 'booth_floor_plans') THEN
    IF EXISTS (
      SELECT 1 FROM information_schema.table_constraints 
      WHERE constraint_name = 'booth_floor_plans_exhibition_id_fkey' AND table_name = 'booth_floor_plans'
    ) THEN
      ALTER TABLE public.booth_floor_plans DROP CONSTRAINT booth_floor_plans_exhibition_id_fkey;
    END IF;

    ALTER TABLE public.booth_floor_plans
      ADD CONSTRAINT booth_floor_plans_exhibition_id_fkey
      FOREIGN KEY (exhibition_id)
      REFERENCES public.exhibitions(id)
      ON DELETE CASCADE;
  END IF;
EXCEPTION
  WHEN others THEN
    RAISE NOTICE 'Notice updating foreign key constraints: %', SQLERRM;
END $$;

-- 2. RLS Policy: Organizers can delete their own exhibitions
DROP POLICY IF EXISTS "Organizers can delete own exhibitions" ON public.exhibitions;
CREATE POLICY "Organizers can delete own exhibitions"
ON public.exhibitions FOR DELETE TO authenticated
USING (
  EXISTS (
    SELECT 1 FROM public.organization_members om
    WHERE om.organization_id = exhibitions.organization_id
      AND om.user_id = auth.uid()
  )
  OR EXISTS (
    SELECT 1 FROM public.organizations org
    WHERE org.id = exhibitions.organization_id
      AND org.contact_email = auth.jwt() ->> 'email'
  )
);

-- 3. RLS Policy: Organizers can delete booths of their own exhibitions
DROP POLICY IF EXISTS "Organizers can delete booths of own exhibitions" ON public.booths;
CREATE POLICY "Organizers can delete booths of own exhibitions"
ON public.booths FOR DELETE TO authenticated
USING (
  EXISTS (
    SELECT 1 FROM public.exhibitions e
    JOIN public.organization_members om ON om.organization_id = e.organization_id
    WHERE e.id = booths.exhibition_id
      AND om.user_id = auth.uid()
  )
  OR EXISTS (
    SELECT 1 FROM public.exhibitions e
    JOIN public.organizations org ON org.id = e.organization_id
    WHERE e.id = booths.exhibition_id
      AND org.contact_email = auth.jwt() ->> 'email'
  )
  -- Also allow deletion of orphaned booths if no parent exhibition exists
  OR NOT EXISTS (
    SELECT 1 FROM public.exhibitions e
    WHERE e.id = booths.exhibition_id
  )
);

-- 4. RLS Policy: Organizers can update bookings belonging to their exhibitions (e.g. marking as cancelled)
DROP POLICY IF EXISTS "Organizers can cancel bookings of own exhibitions" ON public.bookings;
CREATE POLICY "Organizers can cancel bookings of own exhibitions"
ON public.bookings FOR UPDATE TO authenticated
USING (
  EXISTS (
    SELECT 1 FROM public.exhibitions e
    JOIN public.organization_members om ON om.organization_id = e.organization_id
    WHERE e.id = bookings.exhibition_id
      AND om.user_id = auth.uid()
  )
  OR EXISTS (
    SELECT 1 FROM public.exhibitions e
    JOIN public.organizations org ON org.id = e.organization_id
    WHERE e.id = bookings.exhibition_id
      AND org.contact_email = auth.jwt() ->> 'email'
  )
);

-- 5. Safe Data Cleanup: Clean up orphaned booths that do not belong to any existing exhibition
DELETE FROM public.booths
WHERE exhibition_id NOT IN (SELECT id FROM public.exhibitions);
