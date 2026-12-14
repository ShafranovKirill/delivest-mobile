import {mergeOrderWindows, orderTimeTimeline} from './orderTimeTimeline.ts';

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
  preorder_enabled?: boolean | null;
  preorder_when_closed?: boolean | null;
  preorder_days?: number | null;
};

const dayMinutes = 1440;
const weekdays = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const iso = (minute: number) => new Date(minute * 60_000).toISOString();
const dateKey = (minute: number) => iso(minute).slice(0, 10);
const clockLabel = (minute: number) => iso(minute).slice(11, 16);

const formatters = new Map<string | null | undefined, Intl.DateTimeFormat>();

function wallMinute(now: Date, zone?: string | null) {
  let formatter = formatters.get(zone);
  const options = {
    year: 'numeric', month: 'numeric', day: 'numeric',
    hour: 'numeric', minute: 'numeric', second: 'numeric', hourCycle: 'h23',
  } as const;
  if (!formatter) {
    try {
      formatter = new Intl.DateTimeFormat('en-GB', {...options, timeZone: zone || undefined});
    } catch {
      formatter = new Intl.DateTimeFormat('en-GB', {...options, timeZone: 'UTC'});
    }
    formatters.set(zone, formatter);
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
  if (!row) return hasWeek ? null : {start: day, end: day + dayMinutes, explicit: false};
  if (String(row.enabled) !== 'true') return null;
  const open = parseClock(row.open) ?? 0;
  const cutoff = useCutoff && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(row.order_until ?? '') ? parseClock(row.order_until) : null;
  const end = cutoff ?? parseClock(row.close) ?? dayMinutes;
  return {start: day + open, end: day + end + (end <= open ? dayMinutes : 0), explicit: cutoff !== null};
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
  const instant = now.getTime() / 60_000;
  const earliest = Math.ceil(instant) + lead;
  const wallAt = (minute: number) => wallMinute(new Date(minute * 60_000), info.timezone);
  const localEta = wallAt(earliest);
  const roundedEta = earliest + Math.ceil(localEta / 10) * 10 - localEta;
  const maintenance = info.maintenance?.enabled === true;
  const paused = maintenance || info.intake?.mode === 'paused';
  const daysAhead = Number.isInteger(info.preorder_days)
    ? Math.max(0, Math.min(30, info.preorder_days!)) : 2;
  const timeline = orderTimeTimeline(date => wallMinute(date, info.timezone));
  const windows: Array<{start: number; end: number; explicit: boolean}> = [];
  if (!paused) {
    for (let offset = -1; offset <= Math.max(2, daysAhead); offset++) {
      const window = windowFor(info, today + offset * dayMinutes);
      if (!window) continue;
      const start = timeline.boundary(window.start);
      const end = timeline.boundary(window.end);
      if (end > start) windows.push({start, end, explicit: window.explicit});
    }
  }
  const merged = mergeOrderWindows(windows);
  const currentWindow = merged.find(({start, end}) => start <= instant && instant < end);
  const explicitNow = windows.some(({start, end, explicit}) => explicit && start <= instant && instant < end);
  const intervals = merged.map(({start, end}) => ({start: Math.max(earliest, start + lead), end}));
  const asap = currentWindow != null && (explicitNow || earliest < currentWindow.end);
  const canRound = explicitNow || (currentWindow != null && roundedEta < currentWindow.end);
  const estimate = asap ? clockLabel(canRound ? wallAt(roundedEta) : localEta) : null;

  const dayCount = info.preorder_enabled === false ||
    (info.preorder_when_closed === false && !currentWindow) ? 0 : daysAhead + 1;
  const days = Array.from({length: dayCount}, (_, offset) => {
    const day = today + offset * dayMinutes;
    const ranges = timeline.selectableRanges(day, intervals);
    const slots = ranges.flatMap(({start, end}) => {
      const starts = [start];
      for (let minute = Math.ceil((start + 1) / 15) * 15; minute < end; minute += 15) starts.push(minute);
      return starts.map(minute => ({value: iso(minute).slice(0, 19), label: clockLabel(minute)}));
    });
    return {
      date: dateKey(day),
      label: ['Сегодня', 'Завтра', 'Послезавтра'][offset] ??
        new Date(day * 60_000).toLocaleDateString('ru-RU', {weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC'}),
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
