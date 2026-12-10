import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'

export const dynamic = 'force-dynamic'

export async function GET() {
  const supabase = await createClient()
  const { data: isAdmin } = await supabase.rpc('is_platform_admin')
  if (isAdmin !== true) return new NextResponse('غير مصرح', { status: 403 })

  const { data, error } = await supabase
    .from('newsletter_subscribers')
    .select('email, status, created_at')
    .order('created_at', { ascending: true })
  if (error) return new NextResponse('تعذر التصدير', { status: 500 })

  const cell = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`
  const lines = ['email,status,subscribed_at', ...(data || []).map(r => [r.email, r.status, r.created_at].map(cell).join(','))]
  // The BOM makes Excel open the file as UTF-8
  return new NextResponse('﻿' + lines.join('\r\n'), {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="boothhub-newsletter-${new Date().toISOString().slice(0, 10)}.csv"`,
      'Cache-Control': 'no-store',
    },
  })
}
