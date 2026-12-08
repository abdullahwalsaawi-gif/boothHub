/** Today's date in Riyadh as YYYY-MM-DD, directly comparable with exhibition DATE columns. */
export function todayInRiyadh(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh' }).format(new Date())
}

/** Booking closes on the exhibition's first day. Migration 011 enforces the same rule. */
export function isBookingClosed(exhibition: { start_date: string }): boolean {
  return exhibition.start_date <= todayInRiyadh()
}

export function hasExhibitionEnded(exhibition: { end_date: string }): boolean {
  return exhibition.end_date < todayInRiyadh()
}
