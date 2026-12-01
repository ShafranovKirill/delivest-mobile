export type OrderDayHours = {
  enabled: boolean;
  open?: string | null;
  close?: string | null;
  order_until?: string | null;
};

export type BranchSchedule = {
  timezone?: string | null;
  working_hours?: Record<string, OrderDayHours> | null;
  special_hours?: Record<string, OrderDayHours> | null;
  intake?: {mode?: string; extra_minutes?: number | null} | null;
  timing_mode?: string | null;
  fixed_delivery_minutes?: number | null;
  delivery_time?: number | null;
  kitchen_minutes?: number | null;
  packing_minutes?: number | null;
  travel_minutes?: number | null;
};

const dayMinutes = 1440;
const weekdays = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const iso = (minute: number) => new Date(minute * 60_000).toISOString();
const dateKey = (minute: number) => iso(minute).slice(0, 10);
const clockLabel = (minute: number) => iso(minute).slice(11, 16);

function wallMinute(now: Date, zone?: string | null) {
  let formatter: Intl.DateTimeFormat;
  const options = {
    year: 'numeric', month: 'numeric', day: 'numeric',
    hour: 'numeric', minute: 'numeric', second: 'numeric', hourCycle: 'h23',
  } as const;
  try {
    formatter = new Intl.DateTimeFormat('en-GB', {...options, timeZone: zone || undefined});
  } catch {
    formatter = new Intl.DateTimeFormat('en-GB', {...options, timeZone: 'UTC'});
  }
  const part = Object.fromEntries(formatter.formatToParts(now).map(({type, value}) => [type, Number(value)]));
  return Date.UTC(part.year, part.month - 1, part.day, part.hour, part.minute, part.second) / 60_000;
}

function parseClock(value?: string | null) {
  const match = /^(\d{1,2}):([0-5]\d)(?::[0-5]\d)?$/.exec(value ?? '');
  if (!match) return null;
  const minute = Number(match[1]) * 60 + Number(match[2]);
  return minute <= dayMinutes ? minute : null;
}

function windowFor(info: BranchSchedule, day: number) {
  const weekly = info.working_hours;
  const hasWeek = !!weekly && Object.keys(weekly).length > 0;
  const exception = info.special_hours?.[dateKey(day)];
  const row = exception ?? weekly?.[weekdays[new Date(day * 60_000).getUTCDay()]];
  if (!row) return hasWeek ? null : {start: day, end: day + dayMinutes, explicit: false, continuous: true};
  if (!row.enabled) return null;
  const open = parseClock(row.open) ?? 0;
  const cutoff = /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(row.order_until ?? '') ? parseClock(row.order_until) : null;
  const end = cutoff ?? parseClock(row.close) ?? dayMinutes;
  return {start: day + open, end: day + end + (end <= open ? dayMinutes : 0), explicit: cutoff !== null, continuous: false};
}

export function branchHoursToday(info: BranchSchedule = {}, now = new Date()): OrderDayHours | null {
  const day = Math.floor(wallMinute(now, info.timezone) / dayMinutes) * dayMinutes;
  return info.special_hours?.[dateKey(day)] ??
    info.working_hours?.[weekdays[new Date(day * 60_000).getUTCDay()]] ?? null;
}

export function orderTimes(
  info: BranchSchedule = {},
  mode: 'delivery' | 'pickup' | 'dine_in',
  zoneMinutes: number | null,
  now = new Date(),
  cartPrep?: number | null,
) {
  const at = wallMinute(now, info.timezone);
  const today = Math.floor(at / dayMinutes) * dayMinutes;
  const configuredMinutes = info.fixed_delivery_minutes ?? info.delivery_time;
  const fixed = configuredMinutes != null && configuredMinutes > 0 ? configuredMinutes : 60;
  const preparation = cartPrep != null && cartPrep > 0
    ? cartPrep
    : (info.kitchen_minutes ?? 25) + (info.packing_minutes ?? 0) + (info.intake?.extra_minutes ?? 0);
  const travel = zoneMinutes != null && zoneMinutes > 0 ? zoneMinutes : info.travel_minutes ?? 35;
  const onlyPickup = mode !== 'delivery';
  const lead = info.timing_mode === 'calculated'
    ? preparation + (onlyPickup ? 0 : travel)
    : onlyPickup ? Math.max(20, Math.round(fixed / 2)) : fixed;
  const earliest = Math.ceil(at) + lead;
  const eta = Math.ceil(earliest / 10) * 10;
  const paused = info.intake?.mode === 'paused';
  const windows = paused ? [] : [-1, 0, 1, 2].map(offset => windowFor(info, today + offset * dayMinutes));
  const matching = windows.find(window => window && at >= window.start && at < window.end &&
    (window.explicit || earliest < window.end));
  const estimate = matching ? clockLabel(matching.explicit || eta < matching.end ? eta : earliest) : null;

  const days = [0, 1, 2].map(offset => {
    const day = today + offset * dayMinutes;
    const ranges: Array<{start: number; end: number}> = [];
    for (const window of windows) {
      if (!window) continue;
      const start = Math.max(day, earliest, window.start + (window.continuous ? 0 : lead));
      const end = Math.min(window.end, day + dayMinutes);
      if (start >= end) continue;
      const previous = ranges.at(-1);
      if (previous && start <= previous.end) previous.end = Math.max(previous.end, end);
      else ranges.push({start, end});
    }
    const slots = ranges.flatMap(({start, end}) => {
      const starts = [start];
      for (let minute = Math.ceil((start + 1) / 15) * 15; minute < end; minute += 15) starts.push(minute);
      return starts.map(minute => ({value: iso(minute).slice(0, 19), label: clockLabel(minute)}));
    });
    return {
      date: dateKey(day),
      label: ['Сегодня', 'Завтра', 'Послезавтра'][offset],
      ranges,
      slots,
      times: slots.map(slot => slot.value),
    };
  });

  return {
    asap: estimate !== null,
    estimate,
    lead,
    paused,
    days,
    isAvailable(value: string | null) {
      if (value === null) return estimate !== null;
      if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:00$/.test(value)) return false;
      const minute = Date.parse(value + 'Z') / 60_000;
      return Number.isFinite(minute) && iso(minute).slice(0, 19) === value &&
        days.some(day => day.ranges.some(({start, end}) => minute >= start && minute < end));
    },
  };
}
