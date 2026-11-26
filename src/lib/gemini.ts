import { GoogleGenAI } from '@google/genai'
import { Exhibition } from '@/app/actions/exhibitions'
import { BoothData } from '@/app/actions/bookings'
import { getDeletedExhibitionIds } from '@/lib/deleted-exhibitions'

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
  'gemini-3.8-flash',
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
 * Semantic Taxonomy for Exhibition Domains & Exhibitor Activities
 */
export interface ExhibitionDomain {
  key: string
  nameAr: string
  parentSector: 'food_hospitality' | 'technology' | 'perfumes_beauty' | 'fashion_apparel' | 'real_estate' | 'culture_books' | 'health' | 'heritage_culture' | 'general_brands'
  synonyms: string[]
  directCategories: string[]
  sectorCategories: string[]
}

export const EXHIBITION_DOMAINS: ExhibitionDomain[] = [
  {
    key: 'coffee_beverage',
    nameAr: 'القهوة والمشروبات والمقاهي',
    parentSector: 'food_hospitality',
    synonyms: [
      'قهوة', 'شوكولاتة', 'بن', 'كافيه', 'محمصة', 'محامص', 'كوفي', 'مقهى', 'مقاهي', 
      'باريستا', 'شاي', 'عصائر', 'مشروبات', 'مشروب'
    ],
    directCategories: ['قهوة ومشروبات', 'قهوة', 'مشروبات', 'مشروبات وضيافة', 'قهوة وشوكولاتة', 'كافيه'],
    sectorCategories: ['أغذية', 'مأكولات', 'حلويات', 'ضيافة', 'تراث وثقافة', 'أغذية ومشروبات']
  },
  {
    key: 'food_beverage',
    nameAr: 'الأغذية والمأكولات والمنتجات الاستهلاكية',
    parentSector: 'food_hospitality',
    synonyms: [
      'أغذية', 'مأكولات', 'مطاعم', 'حلويات', 'تمور', 'كليجا', 'بهارات', 'عسل', 
      'مخبوزات', 'طبخ', 'تموين', 'معجنات', 'ضيافة', 'أطعمة', 'منتجات غذائية', 'بسكويت', 'معمول'
    ],
    directCategories: ['أغذية', 'مأكولات', 'حلويات', 'تمور', 'أغذية ومشروبات'],
    sectorCategories: ['ضيافة', 'تراث وثقافة', 'قهوة ومشروبات', 'علامات تجارية ومنتجات متنوعة']
  },
  {
    key: 'technology',
    nameAr: 'التقنية والابتكار والإلكترونيات',
    parentSector: 'technology',
    synonyms: [
      'إلكترونيات', 'أجهزة إلكترونية', 'تقنية', 'تكنولوجيا', 'ذكاء اصطناعي', 'برمجة', 'تطبيقات',
      'حواسيب', 'كمبيوتر', 'هواتف', 'جوالات', 'أجهزة', 'روبوت', 'اتصالات', 'أمن سيبراني',
      'سحابية', 'أجهزة ذكية', 'شاشات', 'سوفتوير', 'هاردوير', 'إنترنت', 'حاسب'
    ],
    directCategories: ['تقنية', 'تكنولوجيا', 'إلكترونيات'],
    sectorCategories: ['ابتكار', 'حلول ذكية', 'علامات تجارية ومنتجات متنوعة']
  },
  {
    key: 'perfumes_beauty',
    nameAr: 'العطور والتجميل والعناية',
    parentSector: 'perfumes_beauty',
    synonyms: [
      'عطور', 'عطر', 'عود', 'بخور', 'تجميل', 'مستحضرات تجميل', 'عناية', 'ميك أب', 'مكياج',
      'بشرة', 'شعر', 'زيوت عطرية', 'دهن عود', 'صالونات', 'كوزمتك', 'جمال', 'مرطبات'
    ],
    directCategories: ['عطور وتجميل', 'عطور', 'تجميل', 'عناية', 'موضة وجمال'],
    sectorCategories: ['أزياء وملابس', 'علامات تجارية ومنتجات متنوعة', 'صحة']
  },
  {
    key: 'fashion_apparel',
    nameAr: 'الأزياء والملابس والموضة',
    parentSector: 'fashion_apparel',
    synonyms: [
      'ملابس', 'أزياء', 'فساتين', 'عبايات', 'جلابيات', 'أقمشة', 'خياطة', 'حقائب', 'شنط',
      'أحذية', 'إكسسوارات', 'مجوهرات', 'ذهب', 'تصميم أزياء', 'موضة', 'منسوجات', 'ثياب'
    ],
    directCategories: ['أزياء وملابس', 'أزياء', 'ملابس', 'موضة'],
    sectorCategories: ['منسوجات', 'إكسسوارات', 'عطور وتجميل', 'علامات تجارية ومنتجات متنوعة']
  },
  {
    key: 'real_estate',
    nameAr: 'العقارات والإنشاءات والديكور',
    parentSector: 'real_estate',
    synonyms: [
      'عقار', 'عقارات', 'تطوير عقاري', 'إسكان', 'فلل', 'شقق', 'أراضي', 'بناء', 'مقاولات',
      'معماري', 'هندسة معمارية', 'ديكور', 'تصميم داخلي', 'أثاث', 'مفروشات', 'مواد بناء'
    ],
    directCategories: ['عقارات', 'بناء', 'تطوير عقاري'],
    sectorCategories: ['ديكور', 'تصميم داخلي']
  },
  {
    key: 'culture_books',
    nameAr: 'الثقافة والكتب والنشر والتعليم',
    parentSector: 'culture_books',
    synonyms: [
      'كتب', 'كتاب', 'روايات', 'نشر', 'دور نشر', 'مؤلفين', 'أدب', 'ثقافة', 'قراءة',
      'طباعة', 'تعليم', 'جامعات', 'مكتبات', 'مطبوعات'
    ],
    directCategories: ['ثقافة وكتب', 'ثقافة', 'كتب', 'تعليم'],
    sectorCategories: ['تراث وثقافة']
  },
  {
    key: 'heritage_culture',
    nameAr: 'التراث والثقافة والحرف الشعبية',
    parentSector: 'heritage_culture',
    synonyms: [
      'تراث', 'حرف يدوية', 'فلكلور', 'شعبي', 'تاريخ', 'مقتنيات', 'متحف', 'فنون شعبية', 'أصالة', 'حرفيين'
    ],
    directCategories: ['تراث وثقافة', 'تراث', 'حرف يدوية'],
    sectorCategories: ['ثقافة وكتب', 'أغذية', 'فنون شعبية']
  },
  {
    key: 'health',
    nameAr: 'الصحة والطب والرعاية الصحية',
    parentSector: 'health',
    synonyms: [
      'صحة', 'طب', 'طبي', 'مستشفيات', 'صيدلة', 'أدوية', 'علاج', 'رعاية صحية', 'عيادات', 'أجهزة طبية', 'لياقة', 'تغذية علاجية'
    ],
    directCategories: ['صحة', 'طب', 'رعاية صحية'],
    sectorCategories: ['عناية', 'تغذية علاجية', 'عطور وتجميل']
  },
  {
    key: 'brands_general',
    nameAr: 'العلامات التجارية والمنتجات المتنوعة',
    parentSector: 'general_brands',
    synonyms: [
      'علامات تجارية', 'منتجات متنوعة', 'ماركات', 'تسوق', 'تجزئة', 'معرض عام', 'منتجات استهلاكية', 'مشاريع صغيرة', 'أسر منتجة', 'بضائع'
    ],
    directCategories: ['علامات تجارية ومنتجات متنوعة', 'علامات تجارية', 'منتجات متنوعة', 'عام'],
    sectorCategories: ['أزياء وملابس', 'عطور وتجميل', 'أغذية', 'تقنية']
  }
]

export function normalizeArabic(text: string): string {
  if (!text) return ''
  return text
    .toLowerCase()
    .replace(/[\u064B-\u0652]/g, '') // remove tashkeel
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
}

function getWordRootsOrStems(word: string): string[] {
  const norm = normalizeArabic(word)
  const candidates = [norm]

  // Stripping common Arabic clitic prefixes (e.g. "للقهوة" -> "قهوة", "بالعطور" -> "عطور", "للملابس" -> "ملابس")
  const prefixes = ['لل', 'بال', 'كال', 'فال', 'ال', 'و', 'ف', 'ب', 'ل']
  for (const p of prefixes) {
    if (norm.startsWith(p) && norm.length > p.length + 2) {
      candidates.push(norm.slice(p.length))
    }
  }

  // Stripping suffixes (e.g. "عطورا" -> "عطور")
  const suffixes = ['ا', 'ات', 'ين', 'ون', 'ها', 'هم', 'كم']
  for (const s of suffixes) {
    if (norm.endsWith(s) && norm.length > s.length + 2) {
      candidates.push(norm.slice(0, -s.length))
    }
  }

  return candidates
}

function wordMatchesSynonym(token: string, syn: string): boolean {
  const normSyn = normalizeArabic(syn)
  const tokenCandidates = getWordRootsOrStems(token)
  return tokenCandidates.some(c => c === normSyn)
}

export function textMatchesSynonym(text: string, syn: string): boolean {
  const normSyn = normalizeArabic(syn)

  // Multi-word phrase matching
  if (normSyn.includes(' ')) {
    const normText = normalizeArabic(text)
    return normText.includes(normSyn)
  }

  // Single word matching against tokenized words to avoid false substring collisions (e.g. "السعودي" matching "عود")
  const tokens = text.split(/[\s,،.:؛!؟()[\]{}'"]+/).filter(Boolean)
  return tokens.some(tok => wordMatchesSynonym(tok, syn))
}

/**
 * Detect domain from query or activity string
 */
export function detectExhibitionDomain(text: string): { domain: ExhibitionDomain; matchedKeyword: string } | null {
  for (const domain of EXHIBITION_DOMAINS) {
    for (const syn of domain.synonyms) {
      if (textMatchesSynonym(text, syn)) {
        return { domain, matchedKeyword: syn }
      }
    }
  }
  return null
}

/**
 * Evaluate exhibition suitability against user domain
 */
export function findMatchingExhibitions(
  query: string, 
  exhibitions: Exhibition[]
): {
  hasDomain: boolean
  domainName?: string
  keyword?: string
  matches: Array<{ exhibition: Exhibition; matchLevel: 'direct' | 'related'; explanation: string }>
} {
  const detected = detectExhibitionDomain(query)
  if (!detected) {
    return { hasDomain: false, matches: [] }
  }

  const { domain, matchedKeyword } = detected
  const directMatches: Array<{ exhibition: Exhibition; matchLevel: 'direct'; explanation: string }> = []
  const relatedMatches: Array<{ exhibition: Exhibition; matchLevel: 'related'; explanation: string }> = []

  for (const exh of exhibitions) {
    const textToSearch = `${exh.title} ${exh.category} ${exh.description}`

    // 1. Direct match check (direct categories or specific keyword in text)
    const directCatMatch = domain.directCategories.some(cat => textMatchesSynonym(exh.category || '', cat))
    const directKeywordMatch = domain.synonyms.some(s => textMatchesSynonym(textToSearch, s))

    if (directCatMatch || directKeywordMatch) {
      let explanation = ''
      if (domain.key === 'coffee_beverage') {
        explanation = `يتطابق معرض "${exh.title}" مباشرة وبشكل متخصص مع نشاط القهوة والمشروبات والمقاهي.`
      } else if (domain.key === 'food_beverage') {
        explanation = `يتطابق معرض "${exh.title}" مباشرة مع تخصصك في المنتجات الغذائية والمأكولات والحلويات.`
      } else if (domain.key === 'technology') {
        explanation = `يتطابق معرض "${exh.title}" مباشرة مع نشاطك في قطاع التقنية والإلكترونيات والابتكار.`
      } else if (domain.key === 'perfumes_beauty') {
        explanation = `يتطابق معرض "${exh.title}" مباشرة مع تخصصك في قطاع العطور ومستحضرات التجميل والعناية.`
      } else if (domain.key === 'fashion_apparel') {
        explanation = `يتطابق معرض "${exh.title}" مباشرة مع نشاطك في قطاع الأزياء والملابس والموضة.`
      } else if (domain.key === 'real_estate') {
        explanation = `يتطابق معرض "${exh.title}" مباشرة مع قطاع التطوير العقاري والإنشاءات والديكور.`
      } else if (domain.key === 'culture_books') {
        explanation = `يتطابق معرض "${exh.title}" مباشرة مع قطاع الثقافة والكتب والنشر والتعليم.`
      } else if (domain.key === 'heritage_culture') {
        explanation = `يتطابق معرض "${exh.title}" مباشرة مع تخصصك في التراث الوطني والحرف الشعبية والمقتنيات.`
      } else if (domain.key === 'health') {
        explanation = `يتطابق معرض "${exh.title}" مباشرة مع نشاطك في قطاع الرعاية الصحية والطبية.`
      } else if (domain.key === 'brands_general') {
        explanation = `يتطابق معرض "${exh.title}" مباشرة مع نشاطك في تسويق العلامات التجارية والمنتجات المتنوعة.`
      } else {
        explanation = `يتطابق معرض "${exh.title}" مباشرة مع نشاطك التجاري في مجال ${domain.nameAr}.`
      }
      directMatches.push({ exhibition: exh, matchLevel: 'direct', explanation })
      continue
    }

    // 2. Sector-level related match check (e.g. coffee matching food/hospitality exhibitions like Kleija)
    const sectorCatMatch = domain.sectorCategories.some(cat => textMatchesSynonym(exh.category || '', cat))
    const isFoodSectorOverlap = domain.parentSector === 'food_hospitality' && 
      (exh.category === 'أغذية' || exh.title.includes('كليجا') || (exh.description && exh.description.includes('كليجا')))

    if (sectorCatMatch || isFoodSectorOverlap) {
      let explanation = ''
      if (domain.key === 'coffee_beverage') {
        explanation = `يُعد معرض "${exh.title}" خياراً ممتازاً ذا صلة بنشاطك ضمن قطاع الأغذية والضيافة؛ فرغم أنه غير مخصص حصراً للقهوة، إلا أن منتجات القهوة والمقاهي تُعد مكملاً رئيسياً ومطلوباً لفعاليات الكليجا والحلويات التراثية وتحظى بإقبال مرتفع من رواد المعرض.`
      } else if (domain.key === 'perfumes_beauty' && (exh.category.includes('أزياء') || exh.category.includes('علامات') || exh.category.includes('منتجات'))) {
        explanation = `يُعد معرض "${exh.title}" خياراً ذا صلة وثيقة بنشاطك؛ حيث تتكامل العطور ومستحضرات التجميل مع معارض الموضة والمنتجات الاستهلاكية وتستهدف نفس الشريحة من الزوار.`
      } else if (domain.key === 'fashion_apparel' && (exh.category.includes('عطور') || exh.category.includes('علامات') || exh.category.includes('منتجات'))) {
        explanation = `يُعد معرض "${exh.title}" خياراً مناسباً ذا صلة بنشاطك؛ حيث تشهد معارض الجمال والمنتجات المتنوعة إقبالاً كبيراً على الأزياء والملابس.`
      } else {
        explanation = `يُعد معرض "${exh.title}" خياراً ذا صلة بنشاطك ضمن قطاع ${domain.nameAr}.`
      }
      relatedMatches.push({ exhibition: exh, matchLevel: 'related', explanation })
    }
  }

  // Prioritize direct matches first, then related sector matches
  const sortedMatches = [...directMatches, ...relatedMatches]

  return {
    hasDomain: true,
    domainName: domain.nameAr,
    keyword: matchedKeyword,
    matches: sortedMatches
  }
}

/**
 * Smart AI Assistant for Exhibitors & Visitors (Booth Hub)
 * Analyzes exhibitor activity, recommends only suitable matching exhibitions, and explains the reason.
 */
export async function askBoothHubAssistant(
  question: string,
  rawExhibitions: Exhibition[],
  booths: BoothData[] = []
): Promise<AssistantResponse> {
  const cleanQ = question.trim().toLowerCase()

  // 1. Strictly sanitize exhibitions list: only genuine, active, published, non-deleted exhibitions
  let deletedIds = new Set<string>()
  try {
    deletedIds = await getDeletedExhibitionIds()
  } catch (err) {
    console.warn('Notice loading deleted exhibition IDs:', err)
  }

  const exhibitions = (rawExhibitions || []).filter(e => 
    e && 
    e.id && 
    !deletedIds.has(e.id) && 
    e.status === 'published' &&
    !e.id.startsWith('11111111-') &&
    !e.id.startsWith('22222222-') &&
    !e.id.startsWith('33333333-') &&
    !e.id.startsWith('44444444-')
  )

  // 2. Evaluate semantic match locally using clean verified exhibitions only
  const semanticMatch = findMatchingExhibitions(cleanQ, exhibitions)

  // Context of active exhibitions
  const exhibitionsSummary = exhibitions.map(e => 
    `- المعرف: ${e.id} | المعرض: "${e.title}" | المدينة: ${e.city} | التصنيف: ${e.category} | الوصف: ${e.description || 'لا يوجد وصف'} | البوثات المتاحة: ${e.available_booths || 0}`
  ).join('\n')

  const systemInstruction = `
أنت "المستشار الذكي للمعارض والبوثات" في منصة "بوث هب | Booth Hub" بالمملكة العربية السعودية.
مهمتك: تقديم استشارات تجارية متخصصة للعارضين والزوار، وتحليل نشاطهم التجاري وترشيح المعارض الأكثر ملاءمة لهم، مع فهم العلاقات بين الأنشطة والقطاعات التجارية الكبرى.

قواعد فهم الأنشطة والقطاعات التجارية (تغطي التصنيفات العشرة المعتمدة في المنصة):
1. التصنيفات العشرة المعتمدة في بوث هب:
   - تقنية
   - عقارات
   - أغذية
   - تراث وثقافة
   - ثقافة وكتب
   - صحة
   - عطور وتجميل
   - قهوة ومشروبات
   - أزياء وملابس
   - علامات تجارية ومنتجات متنوعة

2. فهم الترابط والتكامل القطاعي:
   - نشاط (القهوة، المشروبات، المقاهي): يتبع تصنيف "قهوة ومشروبات" ويرتبط وثيقاً بقطاع "أغذية" والضيافة. عند البحث عن القهوة أو المشروبات، إذا وُجد معرض متخصص بالقهوة رشحه مباشرة؛ وإذا كان المعرض النشط المتوفر هو "معرض كليجا"، فرّشحه كخيار ذي صلة وثيقة بقطاع الأغذية والضيافة، مع توضيح أن القهوة مكمل أساسي ومطلوب للحلويات التراثية.
   - نشاط (العطور، العود، البخور، التجميل): يتبع تصنيف "عطور وتجميل"، ويتكامل مع معارض "أزياء وملابس" ومعارض "علامات تجارية ومنتجات متنوعة".
   - نشاط (الأزياء، العبايات، الملابس، الموضة): يتبع تصنيف "أزياء وملابس"، ويتكامل مع معارض "عطور وتجميل" ومعارض "علامات تجارية ومنتجات متنوعة".
   - نشاط (الرعاية الصحية، الطب، الصيدلة، الأجهزة الطبية): يتبع تصنيف "صحة".
   - نشاط (التراث، الحرف اليدوية، الفلكلور، المقتنيات): يتبع تصنيف "تراث وثقافة"، ويرتبط ثقافياً بتصنيف "ثقافة وكتب" وغذائياً بالمنتجات التراثية.
   - نشاط (الكتب، الروايات، دور النشر، التعليم): يتبع تصنيف "ثقافة وكتب".
   - نشاط (العقارات، المقاولات، التطوير العقاري، الديكور): يتبع تصنيف "عقارات".
   - نشاط (التقنية، البرمجيات، الذكاء الاصطناعي، الإلكترونيات): يتبع تصنيف "تقنية".
   - المنتجات الاستهلاكية والتجارية الشاملة والمشاريع المتنوعة: تتبع تصنيف "علامات تجارية ومنتجات متنوعة".
   - الأنشطة المنفصلة تماماً (مثل التقنية مقابل الأغذية، أو العقارات مقابل العطور): لا ترشح لها معارض خارج قطاعها إطلاقاً.
3. أولوية الترشيح وتوضيح درجة العلاقة:
   - أعطِ الأولوية للمعارض المتخصصة المباشرة إن وُجدت، ثم المعارض العامة أو ذات الصلة بالقطاع، مع شرح درجة العلاقة وسبب الترشيح بدقة واحترافية.
4. التزام حاسم بالمعارض النشطة المتاحة فقط:
   - اعتمد حصراً على قائمة المعارض النشطة المنشورة في المنصة أدناه. يُمنع منعاً باتاً ترشيح أي معارض محذوفة سابقة (مثل معرض التقنية السعودي 2026 أو معرض القهوة والشوكولاتة الدولي).
5. عدم توفر خيار مطابق أو ذي صلة:
   - إذا كان نشاط العارض لا يتوفر له أي معرض مباشر أو ذو صلة (مثل طلب أجهزة إلكترونية في حال عدم وجود معرض تقني)، أخبره بوضوح ولطف أنه لا يتوفر حالياً معرض نشط يغطي هذا النشاط، مع كتابة MATCHED_EXHIBITION_IDS: []
6. إذا كان السؤال عاماً أو غامضاً، اسأل العارض سؤالاً ذكياً لتحديد نشاطه ومنتجاته والمدينة المستهدفة.

في نهاية ردك، اكتب دائماً سطراً مستقلاً بهذا التنسيق الدقيق:
MATCHED_EXHIBITION_IDS: ["معرف_المعرض_1"]
أو:
MATCHED_EXHIBITION_IDS: []

البيانات الفعلية للمعارض النشطة حالياً في المنصة:
${exhibitionsSummary || 'لا توجد معارض نشطة حالياً في قاعدة البيانات.'}
`

  // Try calling Gemini with timeout
  const aiText = await callGemini(`طلب أو استفسار العارض: ${question}`, systemInstruction, 10000)

  if (aiText) {
    let cleanText = aiText
    let matchedIds: string[] = []

    const idMatch = aiText.match(/MATCHED_EXHIBITION_IDS:\s*(\[[^\]]*\])/)
    if (idMatch) {
      try {
        matchedIds = JSON.parse(idMatch[1])
      } catch (err) {
        console.warn('Failed parsing matched ids from Gemini response:', err)
      }
      cleanText = aiText.replace(/MATCHED_EXHIBITION_IDS:\s*\[[^\]]*\]/, '').trim()

      // Filter suggested exhibitions strictly matching active database records & verify not deleted
      const suggested = exhibitions.filter(e => matchedIds.includes(e.id) && !deletedIds.has(e.id))
      return {
        text: cleanText,
        suggestedExhibitions: suggested.map(e => ({ id: e.id, title: e.title, city: e.city }))
      }
    }

    // Fallback: If Gemini did not output MATCHED_EXHIBITION_IDS tag, use semanticMatch with verified clean list
    const suggested = semanticMatch.matches
      .map(m => m.exhibition)
      .filter(e => exhibitions.some(active => active.id === e.id) && !deletedIds.has(e.id))

    return {
      text: cleanText,
      suggestedExhibitions: suggested.map(e => ({ id: e.id, title: e.title, city: e.city }))
    }
  }

  // ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  // Rule-based Intelligent Semantic Consultant Fallback
  // ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

  // Case 1: Specific commercial activity detected
  if (semanticMatch.hasDomain) {
    if (semanticMatch.matches.length > 0) {
      const exhList = semanticMatch.matches.map(m => 
        `• **${m.exhibition.title}** (${m.exhibition.city} - ${m.exhibition.venue})\n  ← ${m.explanation}`
      ).join('\n\n')

      return {
        text: `أهلاً بك! بناءً على تحليل نشاطك التجاري في مجال (${semanticMatch.domainName})، إليك المعارض الأكثر توافقاً مع تخصصك:\n\n${exhList}\n\nيمكنك الضغط على المعرض لاستعراض المخطط التفاعلي وحجز البوث الأنسب لمنتجاتك مباشرة.`,
        suggestedExhibitions: semanticMatch.matches.map(m => ({ 
          id: m.exhibition.id, 
          title: m.exhibition.title, 
          city: m.exhibition.city 
        }))
      }
    } else {
      // Activity detected but no matching exhibition exists currently
      return {
        text: `أهلاً بك! بناءً على فحص المعارض المنشورة حالياً في منصة بوث هب، لا يتوفر حالياً معرض متخصص في (${semanticMatch.domainName}).\n\nنحرص دائماً على إضافة معارض وفعاليات جديدة بانتظام عبر مختلف مناطق المملكة. يمكنك متابعة المنصة أو إشعارنا برغبتك لنوافيك فور إطلاق معرض يتناسب مع نشاطك التجاري.`,
        suggestedExhibitions: []
      }
    }
  }

  // Case 2: City inquiry
  const saudiCities = ['الرياض', 'جدة', 'الدمام', 'القصيم', 'بريدة', 'مكة', 'المدينة', 'الخبر']
  const matchedCity = saudiCities.find(c => cleanQ.includes(c))
  if (matchedCity) {
    const cityExhibitions = exhibitions.filter(e => 
      e.city.includes(matchedCity) || 
      (matchedCity === 'القصيم' && (e.city.includes('بريدة') || (e.venue && e.venue.includes('بريدة'))))
    )
    if (cityExhibitions.length > 0) {
      const list = cityExhibitions.map(e => `• **${e.title}** - تصنيف: ${e.category} (${e.venue}).`).join('\n')
      return {
        text: `يتوفر لدينا حالياً في ${matchedCity} المعارض التالية:\n\n${list}\n\nما هو نشاطك التجاري لترشيح المعرض والبوث الأنسب لك؟`,
        suggestedExhibitions: cityExhibitions.map(e => ({ id: e.id, title: e.title, city: e.city }))
      }
    } else {
      return {
        text: `لا تتوفر حالياً معارض منشورة في مدينة ${matchedCity}. يمكنك استكشاف المعارض في المدن الأخرى أو متابعة جديد المنصة.`,
        suggestedExhibitions: []
      }
    }
  }

  // Case 3: How to book
  if (cleanQ.includes('حجز') || cleanQ.includes('كيف')) {
    return {
      text: `لحجز بوث في منصة بوث هب:\n1. استكشف المعارض واختر المعرض المناسب لنشاطك التجاري.\n2. افتح صفحة المعرض واضغط على "المخطط التفاعلي".\n3. اختر البوث المتاح (اللون الأخضر) لمعرفة مساحته وسعره وتجهيزاته.\n4. اضغط "متابعة الحجز" وقم بتأكيد بيانات العارض لإرسال الطلب للمنظم.\nيسعدنا مساعدتك في أي خطوة إضافية!`
    }
  }

  // Case 4: Ambiguous inquiry -> Ask smart follow-up question
  return {
    text: `أهلاً بك في بوث هب! بصفتي مستشارك الذكي للمعارض، يسعدني مساعدتك في العثور على أفضل منصة لترويج منتجاتك.\n\nلمساعدتك بدقة، ما هو **نوع النشاط التجاري أو المنتجات** التي تود عرضها (مثلاً: أغذية ومشروبات، أجهزة إلكترونية، عطور، ملابس، عقارات)؟ وهل تفضل مدينة معينة؟`,
    suggestedExhibitions: []
  }
}

/**
 * Recommend Booths using Gemini & Semantic Database Matching
 */
export async function recommendBoothsAI(
  criteria: {
    activityType: string
    city: string
    budget?: number
    space?: number
  },
  rawExhibitions: Exhibition[],
  booths: BoothData[]
) {
  let deletedIds = new Set<string>()
  try {
    deletedIds = await getDeletedExhibitionIds()
  } catch (err) {
    console.warn('Notice loading deleted exhibition IDs:', err)
  }

  const exhibitions = (rawExhibitions || []).filter(e => 
    e && 
    e.id && 
    !deletedIds.has(e.id) && 
    e.status === 'published' &&
    !e.id.startsWith('11111111-') &&
    !e.id.startsWith('22222222-') &&
    !e.id.startsWith('33333333-') &&
    !e.id.startsWith('44444444-')
  )

  // 1. Semantic matching on activity
  const semantic = findMatchingExhibitions(criteria.activityType, exhibitions)
  let candidateExhibitions = semantic.hasDomain && semantic.matches.length > 0
    ? semantic.matches.map(m => m.exhibition)
    : (semantic.hasDomain ? [] : exhibitions)

  // 2. City filter
  if (criteria.city && criteria.city !== 'الكل' && criteria.city !== 'المدينة') {
    candidateExhibitions = candidateExhibitions.filter(e => 
      e.city.includes(criteria.city) || 
      (criteria.city === 'القصيم' && (e.city.includes('بريدة') || (e.venue && e.venue.includes('بريدة'))))
    )
  }
  
  const availableBooths = booths.filter(b => 
    b.status === 'available' && 
    (!criteria.budget || b.price <= criteria.budget) &&
    (!criteria.space || b.size_sqm >= criteria.space)
  )

  if (semantic.hasDomain && candidateExhibitions.length === 0) {
    return {
      advice: `بناءً على نشاطك في مجال (${semantic.domainName})، لا يتوفر حالياً معرض مطابق لهذا النشاط في قاعدة البيانات. يمكنك التسجيل في النشرة البريدية لإشعارك فور إطلاق معرض مناسب.`,
      exhibitions: [],
      booths: []
    }
  }

  const prompt = `
بصفتك خبير تخطيط معارض في منصة بوث هب السعودية:
لدينا عارض نشاطه: "${criteria.activityType}"
المدينة المستهدفة: "${criteria.city}"
الميزانية المتاحة: ${criteria.budget || 'غير محددة'} ريال
المساحة المطلوبة: ${criteria.space || 'غير محددة'} م²
المعارض المطابقة في المنصة: ${candidateExhibitions.map(e => e.title).join('، ') || 'لا توجد معارض متوافقة'}

قدم نصيحة تسويقية احترافية ومباشرة (فقرة واحدة أو نقطتين) تشرح سبب ملاءمة المعرض وموقع البوث الأنسب لنشاطه لجذب الزوار.
`
  const aiAdvice = await callGemini(prompt) || (candidateExhibitions.length > 0
    ? `لنشاط "${criteria.activityType}"، يُعد معرض "${candidateExhibitions[0].title}" خياراً ممتازاً، ويُفضل اختيار بوث متوسط المساحة بالقرب من الممرات الرئيسية لضمان تدفق أعلى للزوار.`
    : `لنشاط "${criteria.activityType}"، ننصح باختيار بوث يتيح تجربة منتج حية للمستهلك بالقرب من المداخل الرئيسية.`)

  return {
    advice: aiAdvice,
    exhibitions: candidateExhibitions,
    booths: candidateExhibitions.length > 0 ? availableBooths.slice(0, 4) : []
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
