-- Migration 009: Setup Exhibitions Storage Bucket and Access Policies
-- Platform: BoothHub (بوث هب)
-- Purpose: Enable permanent cover image uploads to Supabase Storage with strict organizer isolation and public CDN access

-- 1. Create or update the 'exhibitions' bucket in Supabase Storage
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'exhibitions',
  'exhibitions',
  true,
  5242880, -- 5MB limit
  ARRAY['image/jpeg', 'image/png', 'image/webp', 'image/jpg']
)
ON CONFLICT (id) DO UPDATE SET
  public = true,
  file_size_limit = 5242880,
  allowed_mime_types = ARRAY['image/jpeg', 'image/png', 'image/webp', 'image/jpg'];

-- 2. Storage RLS Policies for 'exhibitions' bucket

-- Public read: Anyone (visitors, exhibitors, organizers) can view and download cover images
DROP POLICY IF EXISTS "Public can view exhibition covers" ON storage.objects;
CREATE POLICY "Public can view exhibition covers"
  ON storage.objects FOR SELECT
  USING (bucket_id = 'exhibitions');

-- Upload: Organizers can ONLY upload cover images into their own user folder or where they own the object
DROP POLICY IF EXISTS "Organizers can upload exhibition covers" ON storage.objects;
CREATE POLICY "Organizers can upload exhibition covers"
  ON storage.objects FOR INSERT
  TO authenticated
  WITH CHECK (
    bucket_id = 'exhibitions'
    AND (
      (storage.foldername(name))[1] = (auth.uid())::text
      OR owner = (select auth.uid())
    )
  );

-- Update: Organizers can ONLY update or replace their own cover images (cannot touch other organizers' images)
DROP POLICY IF EXISTS "Organizers can update exhibition covers" ON storage.objects;
CREATE POLICY "Organizers can update exhibition covers"
  ON storage.objects FOR UPDATE
  TO authenticated
  USING (
    bucket_id = 'exhibitions'
    AND (
      (storage.foldername(name))[1] = (auth.uid())::text
      OR owner = (select auth.uid())
    )
  )
  WITH CHECK (
    bucket_id = 'exhibitions'
    AND (
      (storage.foldername(name))[1] = (auth.uid())::text
      OR owner = (select auth.uid())
    )
  );

-- Delete: Organizers can ONLY delete their own cover images (cannot delete other organizers' images)
DROP POLICY IF EXISTS "Organizers can delete exhibition covers" ON storage.objects;
CREATE POLICY "Organizers can delete exhibition covers"
  ON storage.objects FOR DELETE
  TO authenticated
  USING (
    bucket_id = 'exhibitions'
    AND (
      (storage.foldername(name))[1] = (auth.uid())::text
      OR owner = (select auth.uid())
    )
  );
