import { readFile, writeFile, mkdir } from 'fs/promises'
import path from 'path'

// Known pre-deleted test exhibition IDs and demo exhibitions deleted by the organizer
const INITIAL_DELETED_IDS = [
  '7acf3dde-268b-4a0e-91e8-37b7f1b7b2dd', // "ت"
  '7344b7b5-38b1-42fc-94cc-b4c0045df35e', // "o"
  '7a5fa51b-4797-4565-a3ab-dc97f4ff9756', // "h"
  '14ea5a76-abbb-4014-a516-a604cbba0daa', // "معرض التمور"
  // The 6 fake and development test exhibitions:
  'a7569820-9fc0-4bcd-bb0a-ad37f6d39f37', // معرض التقنية السعودي 2026
  'bde40e86-72c3-47f3-b90f-ed4510e4298b', // معرض الكتاب الدولي
  'e06ecf0a-421d-431a-9fb7-72e2405ff77d', // قمة العقار والابتكار المعماري
  'd1823810-9069-43fa-bef8-485c95863d98', // معرض القهوة والشوكولاتة الدولي
  '6581a3d2-28c4-49f4-8661-b143d8b21dcd', // معرض "i"
  '2401aaf6-817b-4b8f-89e6-ff211fdd091c', // معرض "ghg"
  // Legacy hardcoded fallback IDs:
  '11111111-1111-1111-1111-111111111111',
  '22222222-2222-2222-2222-222222222222',
  '33333333-3333-3333-3333-333333333333',
  '44444444-4444-4444-4444-444444444444',
]

const DATA_FILE_PATH = path.join(process.cwd(), 'src', 'data', 'deleted_exhibitions.json')

// In-memory cache for fast sync lookups
let inMemoryDeletedSet: Set<string> | null = null

export async function getDeletedExhibitionIds(): Promise<Set<string>> {
  if (inMemoryDeletedSet) {
    return inMemoryDeletedSet
  }

  try {
    const raw = await readFile(DATA_FILE_PATH, 'utf-8')
    const parsed = JSON.parse(raw)
    if (Array.isArray(parsed)) {
      inMemoryDeletedSet = new Set([...INITIAL_DELETED_IDS, ...parsed])
      return inMemoryDeletedSet
    }
  } catch {
    // If file does not exist yet, initialize it with INITIAL_DELETED_IDS
    try {
      const dir = path.dirname(DATA_FILE_PATH)
      await mkdir(dir, { recursive: true })
      await writeFile(DATA_FILE_PATH, JSON.stringify(INITIAL_DELETED_IDS, null, 2), 'utf-8')
    } catch (writeErr) {
      console.warn('Notice writing initial deleted_exhibitions.json:', writeErr)
    }
  }

  inMemoryDeletedSet = new Set(INITIAL_DELETED_IDS)
  return inMemoryDeletedSet
}

export async function addDeletedExhibitionId(id: string): Promise<void> {
  if (!id) return
  const currentSet = await getDeletedExhibitionIds()
  currentSet.add(id)
  inMemoryDeletedSet = currentSet

  try {
    const dir = path.dirname(DATA_FILE_PATH)
    await mkdir(dir, { recursive: true })
    await writeFile(DATA_FILE_PATH, JSON.stringify(Array.from(currentSet), null, 2), 'utf-8')
  } catch (err) {
    console.warn('Notice persisting deleted exhibition ID:', err)
  }
}

export async function isExhibitionDeleted(id: string): Promise<boolean> {
  if (!id) return false
  const set = await getDeletedExhibitionIds()
  return set.has(id)
}
