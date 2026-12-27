import type { Event, Server } from '../fixtures';
import { eventId } from '../model';

export const severity = { warn: 'Warning', good: 'Verified', info: 'Info' };
export const initialFilters = {
  query: '',
  level: 'all',
  category: 'all',
  source: 'all',
  urgency: 'all',
};
export type Filters = typeof initialFilters;

export function notifications(events: Event[], read: string[], removed: string[]) {
  const seen = new Set(read),
    hidden = new Set(removed);
  const history = [...events].sort((a, b) => b.at - a.at);
  const grouped=new Map<string,Event>(), inbox:Event[]=[];
  // Only server-issued correlation IDs can join stages. Older rows and
  // overlapping operations with the same action are not inferred from time.
  for(const e of history){
    const op=e.operation;
    if(!op){if(!hidden.has(eventId(e)))inbox.push(e);continue;}
    const key=JSON.stringify([e.serverId,op.action,op.id]);
    if(grouped.has(key))continue;
    grouped.set(key,e);
    if(!hidden.has(eventId(e)))inbox.push(e);
  }
  const readIds = inbox.map(eventId).filter((id) => seen.has(id));
  return { inbox, history, readIds, unread: inbox.length - readIds.length };
}
export function remember(previous: string[], keys: string[]) {
  // Never trim the current batch when the live feed exceeds the usual retention size.
  const fresh = new Set(keys);
  return [...previous.filter((id) => !fresh.has(id)), ...fresh].slice(-Math.max(512, fresh.size));
}
export function filterEvents(events: Event[], servers: Server[], filters: Filters) {
  const names = new Map(servers.map((s) => [s.id, s.name]));
  const words = filters.query.trim().toLowerCase().split(/\s+/);
  return events.filter(
    (e) =>
      (filters.source === 'all' || e.serverId === filters.source) &&
      (filters.level === 'all' || e.level === filters.level) &&
      (filters.category === 'all' || e.category === filters.category) &&
      (filters.urgency === 'all' || e.urgency === filters.urgency) &&
      words.every((word) =>
        [e.title, e.message, e.serverId, names.get(e.serverId), e.category, e.urgency, severity[e.level]]
          .join(' ')
          .toLowerCase()
          .includes(word),
      ),
  );
}
export function notificationTarget(serverId: string) {
  return serverId === 'vps' ? '#metrics' : `#server/${serverId}/events`;
}
