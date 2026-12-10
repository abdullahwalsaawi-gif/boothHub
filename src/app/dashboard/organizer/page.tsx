import { createClient } from '@/lib/supabase/server';
import { getOrganizerExhibitions } from '@/app/actions/exhibitions';
import { getOrganizerBookings, getOrganizerBooths } from '@/app/actions/bookings';
import OrganizerDashboardClient from '@/components/OrganizerDashboardClient';
import { redirect } from 'next/navigation';

export default async function OrganizerDashboard() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();

  if (!user) {
    redirect('/login');
  }

  const { data: profile } = await supabase
    .from('profiles')
    .select('*')
    .eq('id', user.id)
    .single();

  // Strict Organizer Isolation: Fetch ONLY exhibitions, bookings and booths owned by this user
  const [exhibitions, bookings, booths, { data: membership }] = await Promise.all([
    getOrganizerExhibitions(),
    getOrganizerBookings(),
    getOrganizerBooths(),
    supabase
      .from('organization_members')
      .select('organizations(name, approval_status, review_note)')
      .eq('user_id', user.id)
      .limit(1)
      .maybeSingle(),
  ]);
  type Review = { name: string; approval_status: string; review_note: string | null };
  const embedded = (membership as { organizations?: Review | Review[] | null } | null)?.organizations;
  const organizationReview = (Array.isArray(embedded) ? embedded[0] : embedded) ?? null;

  return (
    <OrganizerDashboardClient
      initialExhibitions={exhibitions}
      initialBookings={bookings}
      initialBooths={booths}
      profile={profile}
      organizationReview={organizationReview}
    />
  );
}
