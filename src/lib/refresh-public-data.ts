import { updateTag } from 'next/cache'
import { PUBLIC_EXHIBITIONS_TAG } from '@/lib/public-data'

/**
 * Clears the shared exhibition cache after an organizer change, so the next visitor gets
 * fresh data instead of a stale copy. Call it only from Server Actions (updateTag's rule).
 */
export function refreshPublicExhibitions() {
  updateTag(PUBLIC_EXHIBITIONS_TAG)
}
