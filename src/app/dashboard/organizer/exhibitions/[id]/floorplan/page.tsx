import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import OrganizerBoothManager from '@/components/OrganizerBoothManager';
import { getExhibitionFloorplanData } from '@/app/actions/floorplan';
import { ArrowRight } from 'lucide-react';

export default async function OrganizerFloorplanPage({
  params
}: {
  params: Promise<{ id: string }>
}) {
  const { id } = await params;
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();

  if (!user) {
    redirect('/login');
  }

  const data = await getExhibitionFloorplanData(id);

  if (!data || !data.exhibition) {
    notFound();
  }

  return (
    <OrganizerBoothManager
      exhibition={data.exhibition}
      hall={data.hall}
      booths={data.booths}
      bookedBoothIds={data.bookedBoothIds}
      bookingStatusMap={data.bookingStatusMap}
      initialHasFloorplan={data.hasFloorplan !== false}
    />
  );
}
