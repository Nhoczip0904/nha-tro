// part of total as a whole percent; 0 when total is 0, and never 100 while part < total (99.6% owed-on is not "all").
export const pct = (part: number, total: number) => {
  if (total <= 0) return 0
  const whole = Math.round((part / total) * 100)
  return whole === 100 && part < total ? 99 : whole
}

// Share of what is due that is paid.
export const collectedPct = (collected: number, outstanding: number) => pct(collected, collected + outstanding)

// Change of what is due against the month before, whole percent; null when the month before was 0.
export const changePct = (due: number, prevDue: number) =>
  prevDue > 0 ? Math.round(((due - prevDue) / prevDue) * 100) : null
