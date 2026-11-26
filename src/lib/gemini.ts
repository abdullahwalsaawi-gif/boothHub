import { GoogleGenAI } from '@google/genai'
import { Exhibition } from '@/app/actions/exhibitions'
import { BoothData } from '@/app/actions/bookings'

const apiKey = process.env.GEMINI_API_KEY || ''

let aiClient: GoogleGenAI | null = null
if (apiKey) {
  try {
    aiClient = new GoogleGenAI({ apiKey })
  } catch (e) {
    console.error('Failed to initialize GoogleGenAI client:', e)
  }
}

/**
 * Resilient Candidate Models List (prioritizing current high-availability Gemini models)
 */
const CANDIDATE_MODELS = [
  'gemini-3.5-flash-lite',
  'gemini-3.1-flash-lite',
  'gemini-3.5-flash',
  'gemini-flash-latest'
]

/**
 * Helper to call Gemini with multi-model fallback and timeout
 */
export async function callGemini(contents: string, systemInstruction?: string, timeoutMs = 12000): Promise<string | null> {
  if (!aiClient || !apiKey) return null

  const fullPrompt = systemInstruction ? `${systemInstruction}\n\n${contents}` : contents

  for (const model of CANDIDATE_MODELS) {
    try {
      const responsePromise = aiClient.models.generateContent({
        model,
        contents: fullPrompt
      })

      const timeoutPromise = new Promise<never>((_, reject) => 
        setTimeout(() => reject(new Error('TIMEOUT')), timeoutMs)
      )

      const result: any = await Promise.race([responsePromise, timeoutPromise])
      if (result && result.text) {
        return result.text
      }
    } catch (err) {
      console.warn(`Gemini candidate ${model} failed, trying next candidate:`, err)
    }
  }

  return null
}

export type AssistantResponse = {
  text: string
  suggestedExhibitions?: Array<{ id: string; title: string; city: string }>
  suggestedBooths?: Array<{ id: string; number: string; price: number; exhibitionTitle: string }>
}

/**
 * Smart AI Assistant for Exhibitors & Visitors (Booth Hub)
 * Answers questions about exhibitions and booths strictly using provided system data.
 */
export async function askBoothHubAssistant(
  question: string,
  exhibitions: Exhibition[],
  booths: BoothData[] = []
): Promise<AssistantResponse> {
  const cleanQ = question.trim().toLowerCase()

  // Build context of existing exhibitions and booths
  const exhibitionsSummary = exhibitions.map(e => 
    `- المعرض: "${e.title}" | المدينة: ${e.city} | التصنيف: ${e.category} | المكان: ${e.venue} | التاريخ: من ${e.start_date} إلى ${e.end_date} | البوثات المتاحة: ${e.available_booths || 0}`
  ).join('\n')

  const boothsSummary = booths.slice(0, 15).map(b =>
    `- بوث رقم ${b.number}: المساحة ${b.size_sqm}م²، السعر ${b.price} ريال، الحالة: ${b.status === 'available' ? 'متاح' : 'محجوز'}`
  ).join('\n')

  const systemInstruction = `
أنت المساعد الذكي الرسمي لمنصة "بوث هب | Booth Hub" لإدارة وحجز بوثات المعارض في المملكة العربية السعودية.
مهمتك: مساعدة الزوار والعارضين في العثور على المعارض والبوثات المناسبة.

قواعد صارمة جداً:
1. اعتمد حصراً على بيانات المعارض والبوثات المتوفرة أدناه.
2. لا تخترع أي معرض أو مدينة أو أسعار أو أرقام بوثات غير موجودة في البيانات.
3. إذا سأل المستخدم عن معرض في مدينة أو تخصص غير موجود، أخبره بلطف أن هذا المعرض غير متوفر حالياً واعرض عليه المعارض المتاحة.
4. أجب بلغة عربية احترافية، لطيفة، وموجزة.

البيانات المتاحة في المنصة حالياً:
المعارض:
${exhibitionsSummary || 'لا توجد معارض حالياً'}

البوثات المتاحة/المعروضة:
${boothsSummary || 'مخططات البوثات متوفرة داخل صفحة تفاصيل كل معرض'}
`

  // Try calling Gemini with fallback
  const aiText = await callGemini(`سؤال المستخدم: ${question}`, systemInstruction, 9000)
  if (aiText) {
    return { text: aiText }
  }

  // Robust, accurate fallback based strictly on DB records
  let matchedExhibitions = exhibitions.filter(e => 
    cleanQ.includes(e.city.toLowerCase()) || 
    cleanQ.includes(e.category.toLowerCase()) ||
    e.title.toLowerCase().includes(cleanQ)
  )

  if (cleanQ.includes('الرياض')) {
    matchedExhibitions = exhibitions.filter(e => e.city.includes('الرياض'))
  } else if (cleanQ.includes('جدة')) {
    matchedExhibitions = exhibitions.filter(e => e.city.includes('جدة'))
  } else if (cleanQ.includes('القصيم') || cleanQ.includes('بريدة') || cleanQ.includes('عنيزة')) {
    matchedExhibitions = exhibitions.filter(e => e.city.includes('القصيم') || e.city.includes('بريدة') || (e.venue && e.venue.includes('بريدة')))
  } else if (cleanQ.includes('الدمام') || cleanQ.includes('الشرقية')) {
    matchedExhibitions = exhibitions.filter(e => e.city.includes('الدمام'))
  }

  if (matchedExhibitions.length > 0) {
    const list = matchedExhibitions.map(e => `• ${e.title} (${e.city}) - يقام في ${e.venue} من ${e.start_date} إلى ${e.end_date}.`).join('\n')
    return {
      text: `أهلاً بك! بناءً على المعارض المسجلة في منصة بوث هب، إليك المعارض المتاحة:\n\n${list}\n\nيمكنك الضغط على أي معرض واستعراض المخطط التفاعلي لاختيار بوثك وحجزه مباشرة.`,
      suggestedExhibitions: matchedExhibitions.map(e => ({ id: e.id, title: e.title, city: e.city }))
    }
  }

  if (cleanQ.includes('حجز') || cleanQ.includes('كيف')) {
    return {
      text: `لحجز بوث في منصة بوث هب:\n1. استكشف المعارض المتاحة واختر المعرض المناسب لنشاطك.\n2. افتح صفحة المعرض واضغط على "المخطط التفاعلي".\n3. اختر البوث المتاح (اللون الأخضر) لمعرفة مساحته وسعره.\n4. اضغط "متابعة الحجز" وقم بتأكيد بياناتك.\nيسعدنا مساعدتك في أي استفسار إضافي!`
    }
  }

  return {
    text: `أهلاً بك في بوث هب! يتوفر لدينا حالياً ${exhibitions.length} معارض منشورة في الرياض وجدة والقصيم والدمام ومختلف مدن المملكة تغطي مجالات التقنية، التراث والثقافة، العقار، والأغذية.\n\nهل تود استعراض المعارض في مدينة محددة أو لنشاط تجاري معين؟`,
    suggestedExhibitions: exhibitions.slice(0, 3).map(e => ({ id: e.id, title: e.title, city: e.city }))
  }
}

/**
 * Recommend Booths using Gemini & Database
 */
export async function recommendBoothsAI(
  criteria: {
    activityType: string
    city: string
    budget?: number
    space?: number
  },
  exhibitions: Exhibition[],
  booths: BoothData[]
) {
  const cityExhibitions = exhibitions.filter(e => !criteria.city || e.city.includes(criteria.city) || criteria.city === 'الكل')
  
  const availableBooths = booths.filter(b => 
    b.status === 'available' && 
    (!criteria.budget || b.price <= criteria.budget) &&
    (!criteria.space || b.size_sqm >= criteria.space)
  )

  const prompt = `
بصفتك خبير تخطيط معارض في منصة بوث هب السعودية:
لدينا عارض نشاطه: "${criteria.activityType}"
المدينة المستهدفة: "${criteria.city}"
الميزانية المتاحة: ${criteria.budget || 'غير محددة'} ريال
المساحة المطلوبة: ${criteria.space || 'غير محددة'} م²

قدم نصيحة تسويقية مختصرة ومباشرة (فقرة واحدة أو نقطتين) تشرح أفضل موقع للبوث ومزايا المساحة لنشاطه لجذب الزوار.
`
  const aiAdvice = await callGemini(prompt) || `لنشاط "${criteria.activityType}"، يُفضل اختيار بوث متوسط المساحة بالقرب من الممرات الرئيسية لضمان تدفق أعلى للزوار وإتاحة مساحة كافية لعرض المنتجات والتفاعل المباشر.`

  return {
    advice: aiAdvice,
    exhibitions: cityExhibitions,
    booths: availableBooths.slice(0, 4)
  }
}

/**
 * ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
 * Organizer AI Studio - Server-side Gemini Helpers
 * ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
 */

export type OrganizerTaskType = 
  | 'description'
  | 'pricing'
  | 'terms'
  | 'naming'
  | 'booth_descriptions'
  | 'layout_advice'

interface OrganizerParams {
  title?: string
  category?: string
  city?: string
  venue?: string
  startDate?: string
  endDate?: string
  targetAudience?: string
  tone?: string
  boothSizes?: string
  pricingTier?: string
  customPrompt?: string
}

/**
 * Generate Structured Content for Organizers
 */
export async function generateOrganizerContentAI(
  task: OrganizerTaskType,
  params: OrganizerParams
): Promise<{ success: boolean; result: string; error?: string }> {
  const {
    title = '',
    category = '',
    city = 'الرياض',
    venue = '',
    startDate = '',
    endDate = '',
    targetAudience = '',
    tone = 'تسويقي حماسي',
    boothSizes = '9م², 18م², 36م²',
    pricingTier = '',
    customPrompt = ''
  } = params

  const systemInstruction = `
أنت "استوديو الذكاء الاصطناعي لمنظّمي المعارض" في منصة "بوث هب | Booth Hub" السعودية.
مهمتك: تقديم استشارات احترافية ونصوص جاهزة رفيعة المستوى لمساعدة المنظم في تسويق معرضه، تسعير أجنحته، صياغة لوائحه، وجذب العارضين.
الأسلوب: لغة عربية فصحى احترافية، دقيقة، ملائمة للسوق التجاري ومعايير المعارض والمؤتمرات في المملكة العربية السعودية.
التنسيق: استخدم عناوين ونقاط واضحة وتنسيق Markdown جذاب ومقروء.
`

  let prompt = ''

  switch (task) {
    case 'description':
      prompt = `
المطلوب: صياغة أوصاف احترافية لمعرض تجاري بمواصفات المنظم التالية:
- اسم المعرض: "${title || 'معرض تجاري'}"
- مجال المعرض والتصنيف: "${category || 'عام'}"
- المدينة والمكان: "${city}" ${venue ? `- ${venue}` : ''}
- الجمهور والشركات المستهدفة: "${targetAudience || 'الشركات والمهتمين بالقطاع'}"
- النبرة والأسلوب المفضل: "${tone}"
${customPrompt ? `- تفاصيل إضافية من المنظم: "${customPrompt}"` : ''}

الرجاء تقديم 3 خيارات مختلفة ومتكاملة:
### الخيار الأول: وصف تسويقي جاذب وشامل (للصفحة الرئيسية وحملات التسويق)
(ركز على القيمة للعارضين وحجم الفرص التجارية)

### الخيار الثاني: نبذة رسمية مؤسسية (للكتيبات والعروض الرسمية والرعاة)
(ركز على الأهداف الاستراتيجية ومحاور المعرض)

### الخيار الثالث: نقاط القوة ومزايا المشاركة للعارضين (Bullet Points)
(4 إلى 5 نقاط رئيسية تشجع العارض على حجز البوث الآن)
`
      break

    case 'pricing':
      prompt = `
المطلوب: تقديم استراتيجية تسعير مقترحة لبوثات المعرض بناءً على معايير السوق السعودي:
- اسم المعرض: "${title || 'المعرض'}"
- المدينة: "${city}"
- قطاع المعرض: "${category || 'تجاري'}"
- مساحات البوثات المتاحة: "${boothSizes}"
- نوع أو فئة المعرض: "${pricingTier || 'معرض تجاري عام'}"
${customPrompt ? `- ملاحظات المنظم: "${customPrompt}"` : ''}

قدم تقريراً منظماً يتضمن:
1. **جدول الأسعار المقترحة بالريال السعودي (SAR)**:
   - البوث القياسي (Standard 9m²)
   - البوث المتوسط / ركنية (Corner 18m²)
   - بوثات الجزيرة والمساحات الكبرى (Island / VIP 36m² فأكثر)
2. **عوامل تحديد السعر والقيمة المضافة**:
   - نسبة الزيادة للمواقع القريبة من المدخل الرئيسي والممرات المركزية.
   - مزايا تسعير الحجز المبكر (Early Bird).
3. **نصيحة المنصة**: توصية لتحقيق أعلى معدل إشغال بأسرع وقت.
`
      break

    case 'terms':
      prompt = `
المطلوب: صياغة شروط وأحكام مشاركة نظامية واحترافية لمعرض:
- اسم المعرض: "${title || 'المعرض'}"
- المدينة: "${city}"
- قطاع المعرض: "${category || 'تجاري'}"
${customPrompt ? `- اشتراطات خاصة من المنظم: "${customPrompt}"` : ''}

صِغ الشروط بصيغة قانونية وتنظيمية واضحة تشمل البنود التالية المتوافقة مع تنظيمات المعارض السعودية:
1. **شروط الحجز وسداد الدفعات المالية**.
2. **مواعيد الدخول وتجهيز الديكورات والتفكيك**.
3. **الالتزام بالهوية والارتفاعات المسموحة للأجنحة**.
4. **سياسة الإلغاء والتعديل والاسترداد**.
5. **معايير الأمن والسلامة وإرشادات الدفاع المدني**.
6. **حقوق الملكية الفكرية وعرض المنتجات المرخصة**.
`
      break

    case 'naming':
      prompt = `
المطلوب: اقتراح 5 أسماء تسويقية مميزة ومبتكرة لمعرض جديد:
- قطاع وتخصص المعرض: "${category || 'معرض تجاري'}"
- المدينة المستهدفة: "${city}"
- الفئة المستهدفة: "${targetAudience || 'رواد الأعمال والشركات والمستهلكين'}"
- طابع الاسم: "${tone || 'عصري وتقني ومبتكر'}"
${customPrompt ? `- أفكار مبدئية: "${customPrompt}"` : ''}

لكل اسم من الأسماء الخمسة، اذكر:
1. **الاسم المقترح (بالعربية مع مكافئه الإنجليزي المقترح)**.
2. **الشعار اللفظي الترويجي (Slogan)**.
3. **سبب وتبرير التسمية والانطباع الذهني**.
`
      break

    case 'booth_descriptions':
      prompt = `
المطلوب: كتابة وصف ترويجي مخصص للبوثات والأجنحة لتشجيع العارضين على حجزها في معرض "${title || 'المعرض'}":
- أحجام البوثات ومواقعها: "${boothSizes}"
- التجهيزات المتاحة: (كهرباء، طاولة وكراسي، لوحة اسم، إنترنت، إضاءة)
${customPrompt ? `- تفاصيل خاصة: "${customPrompt}"` : ''}

قدم:
1. **نص ترويجي للبوث القياسي (Standard Booth)**: يبرز الكفاءة والسعر الاقتصادي والتواصل المباشر.
2. **نص ترويجي لبلوث الزاوية (Corner Booth)**: يبرز الإطلالة المزدوجة ومضاعفة ظهور العلامة التجارية.
3. **نص ترويجي لبوث المساحات المميزة (VIP / Island)**: يبرز الفخامة والهيمنة البصرية على القاعة.
4. **قائمة التجهيزات القياسية المقترحة** لجعل البوث جاهزاً للعرض الفوري.
`
      break

    case 'layout_advice':
      prompt = `
المطلوب: تقديم استشارات هندسية وتنظيمية لتوزيع قاعة المعرض والمخطط الهندسي:
- اسم المعرض: "${title || 'المعرض'}"
- المدينة والمكان: "${city}" ${venue ? `- ${venue}` : ''}
- المساحات والبوثات المتوقعة: "${boothSizes}"
${customPrompt ? `- أبعاد القاعة أو متطلبات خاصة: "${customPrompt}"` : ''}

قدم دليلاً تنظيمياً عملياً يتضمن:
1. **توزيع الممرات (Aisles Layout)**: العرض الموصى به للممرات الرئيسية والفرعية لسلامة الزوار والتوافق مع الدفاع المدني.
2. **تموضع بوثات الرعاة والشركات الكبرى**: أفضل المواقع لخلق مسارات تدفق طبيعية وتجنب الازدحام.
3. **مناطق التسجيل والخدمات والاستراحة**: أين توضع لضمان تجربة سلسة.
4. **التجهيزات التقنية واللوجستية**: نقاط تغذية الكهرباء، الأمن، ومخارج الطوارئ.
`
      break

    default:
      prompt = `قدم استشارة احترافية لتنظيم المعارض بناءً على المعطيات: ${JSON.stringify(params)}`
  }

  const generated = await callGemini(prompt, systemInstruction, 14000)

  if (!generated) {
    return {
      success: false,
      result: '',
      error: 'تعذر الاتصال بخدمة الذكاء الاصطناعي حالياً. يرجى المحاولة بعد لحظات.'
    }
  }

  return {
    success: true,
    result: generated
  }
}

/**
 * Organizer AI Advisor - Interactive Management Chat
 */
export async function askOrganizerAdvisorAI(
  question: string,
  organizerContext: {
    organizerName?: string
    exhibitionsSummary: string
    totalBoothsCount?: number
    totalBookingsCount?: number
  }
): Promise<{ text: string }> {
  const systemInstruction = `
أنت "المستشار الذكي لإدارة المعارض" في منصة "بوث هب | Booth Hub" بالمملكة العربية السعودية.
أنت تتحدث حصراً مع "منظّم معارض" مسجّل في المنصة.
مهمتك: تقديم نصائح عملية وإدارية وتسويقية لمساعدته في إدارة معارضه، زيادة إشغال البوثات، تسعير الأجنحة، تنظيم المخططات، والتعامل مع طلبات العارضين.

بيانات معارض هذا المنظم المسجلة حالياً في المنصة:
${organizerContext.exhibitionsSummary || 'لم يقم المنظم بنشر معارض حتى الآن.'}
إجمالي البوثات لديه: ${organizerContext.totalBoothsCount || 0}
إجمالي الحجوزات: ${organizerContext.totalBookingsCount || 0}

قواعد الإجابة:
1. تحدث كخبير إدارة معارض سعودي متمرس وودود.
2. وجه نصائحك وفق لوائح السوق السعودي ومنصة بوث هب.
3. كن عملياً ومباشراً وداعماً لأهداف المنظم.
`

  const aiText = await callGemini(`سؤال المنظم: ${question}`, systemInstruction, 10000)

  if (aiText) {
    return { text: aiText }
  }

  return {
    text: `أهلاً بك! لمساعدتك في تحقيق أعلى نجاح لمعرضك، ننصحك بالتركيز على إبراز مزايا موقع المعرض، وتقديم خطط تسعير مبكرة (Early Bird) للعارضين، ومشاركة المخطط التفاعلي مباشرة مع الشركات المستهدفة. كيف يمكنني خدمتك في تفاصيل أخرى اليوم؟`
  }
}
