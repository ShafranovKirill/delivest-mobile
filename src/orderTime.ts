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
  intake?: {mode?: string; extra_minutes?: number | null; until?: string | null; reason?: string | null} | null;
  maintenance?: {enabled?: boolean} | null;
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

function windowFor(info: BranchSchedule, day: number, useCutoff = true) {
  const weekly = info.working_hours;
  const hasWeek = !!weekly && Object.keys(weekly).length > 0;
  const exception = info.special_hours?.[dateKey(day)];
  const row = exception ?? weekly?.[weekdays[new Date(day * 60_000).getUTCDay()]];
  if (!row) return hasWeek ? null : {start: day, end: day + dayMinutes, explicit: false, continuous: true};
  if (String(row.enabled) !== 'true') return null;
  const open = parseClock(row.open) ?? 0;
  const cutoff = useCutoff && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(row.order_until ?? '') ? parseClock(row.order_until) : null;
  const end = cutoff ?? parseClock(row.close) ?? dayMinutes;
  return {start: day + open, end: day + end + (end <= open ? dayMinutes : 0), explicit: cutoff !== null, continuous: false};
}

export type BranchNotice = {
  state: 'closed' | 'paused' | 'cutoff';
  description: string | null;
  reason?: string | null;
};

export function branchNotice(info: BranchSchedule, now: Date): BranchNotice | null {
  const at = wallMinute(now, info.timezone);
  const today = Math.floor(at / dayMinutes) * dayMinutes;
  const isOpen = (cutoff: boolean) => [-1, 0].some(offset => {
    const window = windowFor(info, today + offset * dayMinutes, cutoff);
    return window != null && window.start <= at && at < window.end;
  });
  const paused = info.maintenance?.enabled === true || info.intake?.mode === 'paused';
  const state = !isOpen(false) ? 'closed' : paused ? 'paused' : !isOpen(true) ? 'cutoff' : null;
  if (!state) return null;
  let description: string | null = null;
  if (state === 'paused') {
    const until = info.intake?.until ? new Date(info.intake.until) : null;
    if (until && Number.isFinite(until.getTime()) && until > now) {
      description = `До ${clockLabel(wallMinute(until, info.timezone))}`;
    }
  } else if (paused) {
    description = 'Приём заказов временно приостановлен';
  } else {
    for (let offset = 0; offset <= 7; offset++) {
      const window = windowFor(info, today + offset * dayMinutes, state === 'cutoff');
      if (!window || window.start <= at) continue;
      const day = offset === 0 ? 'Сегодня' : offset === 1 ? 'Завтра'
        : new Date(window.start * 60_000).toLocaleDateString('ru-RU', {weekday: 'short', day: 'numeric', month: 'long', timeZone: 'UTC'});
      description = `${day} ${state === 'cutoff' ? 'начнём принимать заказы' : 'откроемся'} в ${clockLabel(window.start)}`;
      break;
    }
  }
  return {state, description, reason: state === 'paused' ? info.intake?.reason : null};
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
  const maintenance = info.maintenance?.enabled === true;
  const paused = maintenance || info.intake?.mode === 'paused';
  const windows = paused
    ? []
    : [-1, 0, 1, 2].flatMap(offset => {
        const window = windowFor(info, today + offset * dayMinutes);
        return window ? [window] : [];
      });
  const currentWindows = windows.filter(({start, end}) => at >= start && at < end);
  const explicitNow = currentWindows.some(window => window.explicit);
  const continuous = !Object.keys(info.working_hours ?? {}).length &&
    !Object.keys(info.special_hours ?? {}).length;
  const intervals = !paused && continuous
    ? [{start: earliest, end: today + 3 * dayMinutes}]
    : windows.map(window => ({
        start: Math.max(earliest, window.start + (window.continuous ? 0 : lead)),
        end: window.end,
      }));
  const asap = currentWindows.length > 0 &&
    (explicitNow || intervals.some(({start, end}) => earliest >= start && earliest < end));
  const canRound = explicitNow || intervals.some(({start, end}) => earliest >= start && eta < end);
  const estimate = asap ? clockLabel(canRound ? eta : earliest) : null;

  const days = [0, 1, 2].map(offset => {
    const day = today + offset * dayMinutes;
    const ranges: Array<{start: number; end: number}> = [];
    for (const window of intervals) {
      const start = Math.max(day, window.start);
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
    asap,
    estimate,
    lead,
    paused,
    maintenance,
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
