"use client"

import { useState } from 'react';
import { Layers, LayoutList, ArrowRight, Store, Sparkles } from 'lucide-react';
import Link from 'next/link';
import FloorplanEditor from '@/components/FloorplanEditor';
import BoothsListEditor from '@/components/BoothsListEditor';
import { HallDimensions, BoothInput, SimpleBoothInput, registerExhibitionPlanMode } from '@/app/actions/floorplan';

interface OrganizerBoothManagerProps {
  exhibition: any;
  hall: HallDimensions;
  booths: BoothInput[];
  bookedBoothIds: string[];
  bookingStatusMap?: Record<string, 'pending' | 'confirmed'>;
  initialHasFloorplan?: boolean;
}

export default function OrganizerBoothManager({
  exhibition,
  hall,
  booths,
  bookedBoothIds,
  bookingStatusMap = {},
  initialHasFloorplan = true
}: OrganizerBoothManagerProps) {
  const [hasFloorplan, setHasFloorplan] = useState<boolean>(initialHasFloorplan);

  // Convert BoothInput to SimpleBoothInput for the list editor
  const simpleBooths: SimpleBoothInput[] = booths.map(b => ({
    id: b.id,
    booth_number: b.booth_number,
    name: b.name,
    size_sqm: b.size_sqm,
    price: b.price,
    width_m: b.width_m,
    height_m: b.height_m,
    description: b.name,
    operational_status: b.operational_status || 'operational'
  }));

  const handleSwitchToInteractive = async () => {
    setHasFloorplan(true);
    await registerExhibitionPlanMode(exhibition.id, 'floorplan');
  };

  const handleSwitchToListMode = async () => {
    setHasFloorplan(false);
    await registerExhibitionPlanMode(exhibition.id, 'list');
  };

  return (
    <div className="h-screen flex flex-col font-sans select-none overflow-hidden" dir="rtl">
      {/* Top Header Bar */}
      <div className="bg-[#102E70] text-white px-4 sm:px-6 py-2.5 flex items-center justify-between text-xs shrink-0 z-30 shadow-md">
        <div className="flex items-center gap-3">
          <Link
            href="/dashboard/organizer"
            className="flex items-center gap-1.5 text-blue-200 hover:text-white transition-colors py-1 px-2.5 rounded-lg hover:bg-white/10"
          >
            <ArrowRight size={14} />
            <span>العودة للوحة التحكم</span>
          </Link>
          <span className="text-blue-400">|</span>
          <span className="font-bold text-sm text-white truncate max-w-[200px] sm:max-w-md">
            {exhibition.title}
          </span>
          <span className="text-blue-400">|</span>
          <span className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold ${
            hasFloorplan 
              ? 'bg-[#0868E9]/40 text-blue-200 border border-blue-400/30' 
              : 'bg-emerald-500/20 text-emerald-300 border border-emerald-400/30'
          }`}>
            {hasFloorplan ? 'مخطط تفاعلي' : 'معرض بدون مخطط (قائمة منظمة)'}
          </span>
        </div>

        {/* Header Action Controls */}
        <div className="flex items-center gap-2">
          {!hasFloorplan ? (
            <button
              onClick={handleSwitchToInteractive}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-white font-bold transition-all text-xs border border-white/20"
              title="التحويل إلى تصميم مخطط بصري وتحديد مواقع البوثات هندسياً"
            >
              <Layers size={13} className="text-[#0868E9]" />
              <span>التحويل إلى مخطط تفاعلي</span>
            </button>
          ) : (
            <div className="flex items-center bg-white/10 p-1 rounded-xl">
              <span className="flex items-center gap-1.5 px-3 py-1 rounded-lg font-bold bg-[#0868E9] text-white text-xs">
                <Layers size={13} />
                <span>محرر المخطط التفاعلي</span>
              </span>
              <button
                onClick={handleSwitchToListMode}
                className="flex items-center gap-1.5 px-3 py-1 rounded-lg font-bold text-blue-200 hover:text-white text-xs transition-colors"
                title="إدارة البوثات عبر قائمة منظمة"
              >
                <LayoutList size={13} />
                <span>قائمة البوثات</span>
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Main View Area */}
      <div className="flex-1 min-h-0 relative">
        {hasFloorplan ? (
          /* Case A: Interactive Floorplan View */
          <FloorplanEditor
            exhibitionId={exhibition.id}
            exhibitionTitle={exhibition.title}
            initialHall={hall}
            initialBooths={booths}
            bookedBoothIds={bookedBoothIds}
            bookingStatusMap={bookingStatusMap}
          />
        ) : (
          /* Case B: List-Based Booths Editor (No drawing canvas, no 40x30 hall grid) */
          <BoothsListEditor
            exhibitionId={exhibition.id}
            exhibitionTitle={exhibition.title}
            initialBooths={simpleBooths}
            bookedBoothIds={bookedBoothIds}
            bookingStatusMap={bookingStatusMap}
            onSwitchToFloorplan={handleSwitchToInteractive}
          />
        )}
      </div>
    </div>
  );
}
