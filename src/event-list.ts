import { operations, type OperationName } from '../../mcp/src/contracts';
import type { CalendarData, CalendarSummary } from '../../astro/src/lib/types';
import { CliError } from './auth';
import { terminal, type OutputOptions } from './terminal';

type Request = (name: OperationName, input: Record<string, unknown>) => Promise<unknown>;
type EventGroup = CalendarData & { calendar: CalendarSummary };
type Event = CalendarData['events'][number];
type Occurrence = CalendarData['occurrences'][number];
type Destination = Pick<CalendarSummary, 'id' | 'name' | 'group'>;
export type EventList = { groups: EventGroup[]; range?: { from: string; to: string }; timeZone?: string; json: unknown };

export async function listEvents(value: unknown, request: Request, now = new Date()): Promise<EventList> {
  const input = operations.list_events.schema.partial().parse(value);
  if ((input.from === undefined) !== (input.to === undefined)) throw new CliError('Supply both --from and --to, or omit both to list all saved events.', 'invalid_input', 400);
  const range = input.from !== undefined && input.to !== undefined ? { from: input.from, to: input.to } : undefined;
  if (range) {
    const from = Date.parse(range.from), to = Date.parse(range.to);
    const hasOffset = (value: string) => /T.+(?:Z|[+-]\d{2}:\d{2})$/i.test(value);
    if (!hasOffset(range.from) || !hasOffset(range.to) || !Number.isFinite(from) || !Number.isFinite(to) || to <= from || to - from > 94 * 86400000) {
      throw new CliError('Use ISO datetimes with offsets and an increasing range of at most 93 days.', 'invalid_input', 400);
    }
  }
  if (input.time_zone) {
    try { new Intl.DateTimeFormat('en', { timeZone: input.time_zone }); }
    catch { throw new CliError('Choose a valid timezone.', 'invalid_input', 400); }
  }
  const { data: calendars } = await request('list_calendars', {}) as { data: CalendarSummary[] };
  let selected = calendars;
  if (input.calendar_id !== undefined) {
    const idMatch = calendars.find(calendar => calendar.id === input.calendar_id);
    selected = idMatch ? [idMatch] : calendars.filter(calendar => calendar.name.toLowerCase() === input.calendar_id!.toLowerCase());
    if (!selected.length) throw new CliError(`Calendar "${input.calendar_id}" not found. Run md calendars list to see your calendars.`, 'invalid_input', 400);
    if (selected.length > 1) throw new CliError(`More than one calendar is named "${input.calendar_id}". Omit --calendar to show them all, or use an ID from md calendars list.`, 'invalid_input', 400);
  }
  // The existing API always returns every stored series in `events`; the
  // required bounded range only controls its additional `occurrences` array.
  const queryRange = range ?? { from: now.toISOString(), to: new Date(now.getTime() + 86400000).toISOString() };
  const groups: EventGroup[] = [];
  let singleResult: unknown;
  for (const calendar of selected) {
    let result: unknown;
    try {
      result = await request('list_events', operations.list_events.schema.parse({ calendar_id: calendar.id, ...queryRange, time_zone: input.time_zone ?? calendar.time_zone }));
    } catch (error) {
      if (error instanceof CliError) throw new CliError(`${calendar.name}: ${error.message}`, error.code, error.status, error.recovery);
      throw error;
    }
    const { data } = result as { data: CalendarData };
    groups.push({ calendar, events: data.events, occurrences: range ? data.occurrences : [], exceptions: data.exceptions, personal_time: range ? data.personal_time : undefined });
    singleResult = result;
  }
  // Preserve the established JSON response for explicit calendar/range calls.
  const json = input.calendar_id !== undefined && range ? singleResult : {
    data: { calendars: groups.map(({ calendar, events, occurrences, exceptions, personal_time }) => ({ calendar, events, ...(range ? { occurrences } : {}), ...(range && personal_time ? { personal_time } : {}), ...(range && exceptions?.length ? { exceptions } : {}) })), ...(range ?? {}) },
  };
  return { groups, range, timeZone: input.time_zone, json };
}

function localTime(value: string | number, zone: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(value));
  const part = (type: string) => parts.find(item => item.type === type)!.value;
  return `${part('year')}-${part('month')}-${part('day')} ${part('hour')}:${part('minute')}`;
}

function when(start: string | number, end: string | number, allDay: boolean, zone: string): { sort: string; label: string } {
  if (allDay) {
    const first = String(start), last = new Date(Date.parse(`${end}T00:00:00Z`) - 86400000).toISOString().slice(0, 10);
    return { sort: first, label: `${first}${last === first ? '' : `–${last}`} · All day` };
  }
  const first = localTime(start, zone), last = localTime(end, zone);
  return { sort: first, label: `${first}–${first.slice(0, 10) === last.slice(0, 10) ? last.slice(11) : last}` };
}

// Revision IDs identify a saved change to one occurrence, including a cleared location.
function occurrenceLocations(edits: CalendarData['exceptions']) {
  const changed = new Map(edits?.map(edit => [edit.revision, edit.fields?.location]));
  return (occurrence: Occurrence, event?: Event) => changed.get(occurrence.extendedProps.revision ?? '') ?? event?.location;
}

export function formatEventList(list: EventList, options?: OutputOptions): string {
  const out = terminal(options);
  if (!list.groups.length) return `${out.muted('No calendars found.')}\n`;
  const heading = list.range ? `Events from ${list.range.from} to ${list.range.to} (end exclusive)` : 'All saved events · Repeating events shown once';
  const sections = list.groups.map(({ calendar, events, occurrences, exceptions, personal_time }) => {
    const locationFor = occurrenceLocations(exceptions);
    const zone = list.timeZone ?? calendar.time_zone;
    const row = (event: Event | undefined, title: string, start: string | number, end: string | number, allDay: boolean, repeating: boolean, location = event?.location) => {
      const time = when(start, end, allDay, zone);
      const recurrence = repeating && event && event.recurrence !== 'none' ? `Repeats ${event.recurrence}${event.repeat_until ? ` until ${event.repeat_until}` : ''}` : '';
      return { sort: time.sort, text: [out.title(title, 2), out.text(time.label, 4), event?.canceled ? out.text('Canceled', 4) : '',
        location ? out.text(`Location: ${location}`, 4) : '',
        event?.notes?.trim() ? out.text(`Notes: ${event.notes}`, 4) : '', recurrence ? out.muted(recurrence, 4) : '',
        out.field('ID', event?.id, true),
      ].filter(Boolean).join('\n') };
    };
    const byId = new Map(events.map(event => [event.id, event]));
    const rows = list.range
      ? occurrences.map(item => {
        const event = byId.get(item.extendedProps.seriesId);
        return row(event, item.title, item.start, item.end, item.allDay, false, locationFor(item, event));
      })
      : events.map(event => row(event, event.title, event.all_day ? event.start_date! : event.start_at!, event.all_day ? event.end_date! : event.end_at!, Boolean(event.all_day), true));
    if (list.range) rows.push(...personalTimeRows(personal_time, zone, options));
    rows.sort((a, b) => a.sort.localeCompare(b.sort));
    return `${out.title(calendar.name)}\n${out.field('Group', calendar.group)}\n${out.field('Time zone', zone)}\n\n${rows.length ? rows.map(item => item.text).join('\n\n') : out.muted(`No events${list.range ? ' in this range' : ''}.`, 2)}`;
  });
  return `${out.muted(heading)}\n\n${out.sections(sections)}\n`;
}

function personalTimeRows(blocks: CalendarData['personal_time'], zone: string, options?: OutputOptions) {
  const out = terminal(options);
  return (blocks ?? []).map(block => {
    const time = when(block.start, block.end, false, zone);
    return { sort: time.sort, text: out.record(block.title, [out.field('When', time.label), out.field('Event ID', block.extendedProps.seriesId, true)]) };
  });
}

function calendarLabels(calendars: Destination[]) {
  const count = new Map<string, number>();
  const groupCount = new Map<string, number>();
  for (const calendar of calendars) {
    count.set(calendar.name, (count.get(calendar.name) ?? 0) + 1);
    const key = JSON.stringify([calendar.group, calendar.name]);
    groupCount.set(key, (groupCount.get(key) ?? 0) + 1);
  }
  return new Map(calendars.map(calendar => {
    let label = calendar.name;
    if (count.get(label)! > 1 && calendar.group) label = `${calendar.group} / ${calendar.name}`;
    if (groupCount.get(JSON.stringify([calendar.group, calendar.name]))! > 1) label += ` (${calendar.id})`;
    return [calendar.id, label];
  }));
}

export function formatCombinedEvents(value: unknown, zone: string, options?: OutputOptions): string {
  const { data } = value as { data: CalendarData & { calendars?: Destination[] } };
  const names = calendarLabels((data.calendars ?? []).filter(calendar => calendar.name?.trim()));
  const locationFor = occurrenceLocations(data.exceptions);
  const series = new Map(data.events.map(event => [event.id, event]));
  const out = terminal(options);
  const rows = data.occurrences.map(occurrence => {
    const event = series.get(occurrence.extendedProps.seriesId);
    const time = when(occurrence.start, occurrence.end, occurrence.allDay, zone);
    const destinations = event?.calendar_ids.map(id => names.get(id) ?? id).join(', ');
    return { sort: time.sort, text: out.record(occurrence.title, [
      out.field('When', time.label), out.field('Calendars', destinations), out.field('Location', locationFor(occurrence, event)),
      event?.canceled ? out.field('Status', 'Canceled') : '', out.field('ID', event?.id, true),
    ].filter(Boolean)) };
  });
  rows.push(...personalTimeRows(data.personal_time, zone, options));
  rows.sort((a, b) => a.sort.localeCompare(b.sort));
  return out.sections([out.title('All calendars'), out.field('Time zone', zone),
    rows.length ? out.sections(rows.map(row => row.text)) : out.muted('No events in this range.')]) + '\n';
}

export function formatUnplacedEvents(events: Event[], options?: OutputOptions): string {
  const out = terminal(options);
  if (!events.length) return out.muted('No unplaced events.') + '\n';
  return out.sections(events.map(event => {
    const start = event.all_day ? event.start_date! : event.start_at!;
    const end = event.all_day ? event.end_date! : event.end_at!;
    return out.record(event.title, [
      out.field('When', when(start, end, event.all_day, event.time_zone).label),
      out.field('Time zone', event.time_zone), out.field('Location', event.location),
      event.recurrence !== 'none' ? out.field('Repeats', event.recurrence + (event.repeat_until ? ` until ${event.repeat_until}` : '')) : '',
      event.canceled ? out.field('Status', 'Canceled') : '', out.field('ID', event.id, true),
    ]);
  })) + '\n';
}
