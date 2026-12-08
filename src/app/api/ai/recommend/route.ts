import { NextRequest, NextResponse } from 'next/server'
import { limitAiRequests, MAX_AI_INPUT_LENGTH } from '@/lib/rate-limit'
import { recommendBoothsAI } from '@/lib/gemini'
import { getLiveActiveExhibitionsForAI } from '@/app/actions/exhibitions'
import { getExhibitionBooths } from '@/app/actions/bookings'

export async function POST(req: NextRequest) {
  const limited = limitAiRequests(req)
  if (limited) return limited

  try {
    const body = await req.json()
    if (JSON.stringify(body).length > MAX_AI_INPUT_LENGTH) {
      return NextResponse.json({ error: 'النص طويل جداً، يرجى اختصاره.', text: 'النص طويل جداً، يرجى اختصاره.' }, { status: 400 })
    }
    const { activityType, city, budget, space } = body
    const exhibitions = await getLiveActiveExhibitionsForAI()
    let booths: any[] = []
    if (exhibitions.length > 0) {
      booths = await getExhibitionBooths(exhibitions[0].id)
    }

    const result = await recommendBoothsAI(
      { activityType, city, budget, space },
      exhibitions,
      booths
    )
    return NextResponse.json(result)
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 })
  }
}
