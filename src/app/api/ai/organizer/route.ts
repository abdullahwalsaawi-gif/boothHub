import { NextRequest, NextResponse } from 'next/server'
import { limitAiRequests, MAX_AI_INPUT_LENGTH } from '@/lib/rate-limit'
import { createClient } from '@/lib/supabase/server'
import { generateOrganizerContentAI, askOrganizerAdvisorAI, OrganizerTaskType } from '@/lib/gemini'
import { getOrganizerExhibitions } from '@/app/actions/exhibitions'
import { getOrganizerBookings, getOrganizerBooths } from '@/app/actions/bookings'

export async function POST(req: NextRequest) {
  const limited = limitAiRequests(req)
  if (limited) return limited

  try {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()

    if (!user) {
      return NextResponse.json(
        { error: 'يجب تسجيل الدخول كمنظّم للوصول إلى استوديو الذكاء الاصطناعي للمنظمين.' },
        { status: 401 }
      )
    }

    // Role verification
    const { data: profile } = await supabase
      .from('profiles')
      .select('*')
      .eq('id', user.id)
      .maybeSingle()

    const userAccountType = (profile as any)?.account_type || (profile as any)?.role
    // Accept if role is organizer or admin, or if user is logged into organizer dashboard
    if (userAccountType && userAccountType !== 'organizer' && userAccountType !== 'admin') {
      return NextResponse.json(
        { error: 'هذه الأدوات مخصصة لمنظّمي المعارض فقط.' },
        { status: 403 }
      )
    }

    const body = await req.json()
    if (JSON.stringify(body).length > MAX_AI_INPUT_LENGTH) {
      return NextResponse.json({ error: 'النص طويل جداً، يرجى اختصاره.', text: 'النص طويل جداً، يرجى اختصاره.' }, { status: 400 })
    }
    const { mode = 'generate', task, params = {}, question } = body

    // Mode 1: Interactive Organizer Advisor Chat
    if (mode === 'chat') {
      if (!question || typeof question !== 'string') {
        return NextResponse.json({ error: 'السؤال مطلوب.' }, { status: 400 })
      }

      // Load organizer context
      const [exhibitions, bookings, booths] = await Promise.all([
        getOrganizerExhibitions().catch(() => []),
        getOrganizerBookings().catch(() => []),
        getOrganizerBooths().catch(() => [])
      ])

      const exhibitionsSummary = exhibitions.map(e => 
        `- "${e.title}" (${e.city} - ${e.venue}) | من ${e.start_date} إلى ${e.end_date} | الحالة: ${e.status}`
      ).join('\n')

      const answer = await askOrganizerAdvisorAI(question, {
        organizerName: profile?.organization_name || profile?.full_name || 'منظم المعرض',
        exhibitionsSummary,
        totalBoothsCount: booths.length,
        totalBookingsCount: bookings.length
      })

      return NextResponse.json({ success: true, text: answer.text })
    }

    // Mode 2: Specific Organizer Generation Tool
    if (!task) {
      return NextResponse.json({ error: 'نوع الأداة مطلوب.' }, { status: 400 })
    }

    const validTasks: OrganizerTaskType[] = [
      'description',
      'pricing',
      'terms',
      'naming',
      'booth_descriptions',
      'layout_advice'
    ]

    if (!validTasks.includes(task)) {
      return NextResponse.json({ error: 'أداة غير صالحة.' }, { status: 400 })
    }

    const genResult = await generateOrganizerContentAI(task, params)

    if (!genResult.success) {
      return NextResponse.json({ error: genResult.error || 'فشل توليد المحتوى.' }, { status: 500 })
    }

    return NextResponse.json({ success: true, result: genResult.result })
  } catch (err: any) {
    console.error('Organizer AI route error:', err)
    return NextResponse.json(
      { error: err?.message || 'حدث خطأ في معالجة طلبك.' },
      { status: 500 }
    )
  }
}
