import { NextRequest, NextResponse } from 'next/server'
import { limitAiRequests, MAX_AI_INPUT_LENGTH } from '@/lib/rate-limit'
import { askBoothHubAssistant } from '@/lib/gemini'
import { getLiveActiveExhibitionsForAI } from '@/app/actions/exhibitions'
import { getExhibitionBooths } from '@/app/actions/bookings'

export async function POST(req: NextRequest) {
  const limited = limitAiRequests(req)
  if (limited) return limited

  try {
    const { question } = await req.json()
    if (!question || typeof question !== 'string') {
      return NextResponse.json({ error: 'السؤال مطلوب' }, { status: 400 })
    }

    if (question.length > MAX_AI_INPUT_LENGTH) {
      return NextResponse.json({ error: 'النص طويل جداً، يرجى اختصاره.', text: 'النص طويل جداً، يرجى اختصاره.' }, { status: 400 })
    }

    // Retrieve exclusively real active published exhibitions (excluding all deleted records)
    const exhibitions = await getLiveActiveExhibitionsForAI()
    let booths: any[] = []
    if (exhibitions.length > 0) {
      booths = await getExhibitionBooths(exhibitions[0].id)
    }

    const answer = await askBoothHubAssistant(question, exhibitions, booths)
    return NextResponse.json(answer)
  } catch (err: any) {
    console.error('AI assistant route error:', err)
    return NextResponse.json({ 
      text: 'حدث خطأ مؤقت أثناء معالجة استفسارك، يرجى المحاولة مرة أخرى.' 
    }, { status: 500 })
  }
}
