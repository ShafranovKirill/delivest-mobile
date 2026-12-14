type Range = { start: number; end: number }
type ZonedRange = Range & { offset: number }

const dayMinutes = 24 * 60
const minuteMillis = 60_000

export function mergeOrderWindows(windows: Range[]): Range[] {
  const merged: Range[] = []
  for (const window of [...windows].sort((left, right) => left.start - right.start)) {
    const previous = merged.at(-1)
    if (previous && window.start <= previous.end) previous.end = Math.max(previous.end, window.end)
    else merged.push({ start: window.start, end: window.end })
  }
  return merged
}

// Half-open branch calendar ranges in real minutes. A skipped minute has no
// range and a repeated minute belongs to its first occurrence, as on the API.
export function orderTimeTimeline(toWall: (date: Date) => number) {
  const cache = new Map<number, ZonedRange[]>()
  const offsetAt = (minute: number) => toWall(new Date(minute * minuteMillis)) - minute

  function segments(day: number) {
    const cached = cache.get(day)
    if (cached) return cached

    const result: ZonedRange[] = []
    const limit = day + 2 * dayMinutes
    let start = day - dayMinutes
    let offset = offsetAt(start)
    let covered = day

    function append(end: number) {
      const wallStart = Math.max(covered, start + offset)
      const wallEnd = Math.min(day + dayMinutes, end + offset)
      if (wallStart < wallEnd) {
        result.push({ start: wallStart, end: wallEnd, offset })
        covered = wallEnd
      }
    }

    // Sample the interval around this calendar date, then locate an offset
    // change to the minute. Sampling outside the date covers all UTC offsets.
    for (let probe = start + dayMinutes / 2; probe <= limit; probe += dayMinutes / 2) {
      const next = offsetAt(probe)
      if (next === offset) continue
      let low = probe - dayMinutes / 2
      let high = probe
      while (high - low > 1) {
        const middle = Math.floor((low + high) / 2)
        if (offsetAt(middle) === offset) low = middle
        else high = middle
      }
      append(high)
      start = high
      offset = next
    }
    append(limit)
    cache.set(day, result)
    return result
  }

  function boundary(wall: number): number {
    const day = Math.floor(wall / dayMinutes) * dayMinutes
    for (const date of [day, day + dayMinutes]) {
      const segment = segments(date).find(({ end }) => end > wall)
      // A schedule boundary in a gap begins at the first valid minute.
      if (segment) return Math.max(wall, segment.start) - segment.offset
    }
    return wall
  }

  function selectableRanges(day: number, intervals: Range[]) {
    const result: Range[] = []
    for (const segment of segments(day)) {
      for (const interval of intervals) {
        const start = Math.max(segment.start, interval.start + segment.offset)
        const end = Math.min(segment.end, interval.end + segment.offset)
        if (start >= end) continue
        const previous = result.at(-1)
        if (previous && start <= previous.end) previous.end = Math.max(previous.end, end)
        else result.push({ start, end })
      }
    }
    return result
  }

  return { boundary, selectableRanges }
}
