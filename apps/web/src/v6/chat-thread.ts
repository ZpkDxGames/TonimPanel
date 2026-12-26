import type { z } from 'zod';
import type { ApiChatMessage } from '../contracts';
import { localDay } from './presentation-groups';

export type ChatItem = z.infer<typeof ApiChatMessage>;

/** Universal is an aggregate view. Individual threads never imply that an
 * incoming message was observed by any server other than its actual source. */
export function threadMessages(messages: readonly ChatItem[], target: string) {
  if (target === 'universal') return messages;
  return messages.filter(item => item.kind === 'player' ? item.server_id === target :
    item.target === target || (item.target === 'universal' && item.destinations?.some(peer => peer.id === target)));
}

export function continuesSender(previous: ChatItem | undefined, item: ChatItem | undefined) {
  if (!item || !previous || previous.kind !== item.kind || item.kind === 'announcement' ||
      previous.author !== item.author || previous.channel !== item.channel ||
      previous.server_id !== item.server_id || previous.target !== item.target ||
      localDay(previous.at) !== localDay(item.at)) return false;
  if (item.kind === 'player' && (!item.player_uuid || previous.player_uuid !== item.player_uuid)) return false;
  const gap = Date.parse(item.at) - Date.parse(previous.at);
  return gap >= 0 && gap <= 3 * 60 * 1000;
}

/** Receipt updates never count as new messages. When the bounded history
 * rotates, count only IDs following the latest retained overlap. */
export function appendedCount(previous: readonly string[], next: readonly string[]) {
  if (!previous.length) return next.length;
  const known = new Set(previous);
  let overlap = -1;
  for (let i = next.length - 1; i >= 0; i--) {
    if (known.has(next[i] ?? '')) { overlap = i; break; }
  }
  return next.length - overlap - 1;
}

export type ChatOperation = {id:string;kind:'send'|'retry'|'clear'};
export type ChatOperationStatus = {text:string;error:boolean};
export interface ChatViewState { target:string; drafts:Record<string,string>; operation?:ChatOperation; operationStatus?:ChatOperationStatus }
/** Never let an abandoned operation overwrite a new auth session or operation. */
export function settleOperation(current:ChatViewState,id:string,status?:ChatOperationStatus,sent?:{target:string;draft:string}):ChatViewState {
  if(current.operation?.id!==id)return current;
  const next={...current,operation:undefined,operationStatus:status};
  return sent&&getDraft(next,sent.target)===sent.draft ? updateDraft(next,sent.target,'') : next;
}
export const defaultChatView:ChatViewState = {target:'universal', drafts:{}};

export function getDraft(current:ChatViewState,target:string) {
  return Object.hasOwn(current.drafts,target) ? current.drafts[target] ?? "" : "";
}

/** At most 32 destination drafts, in in-memory authenticated view state only. */
export function updateDraft(current:ChatViewState,target:string,value:string):ChatViewState {
  const drafts=Object.entries(current.drafts).filter(([key])=>key!==target);
  if(value) drafts.push([target,value.slice(0,400)]);
  return {...current,drafts:Object.fromEntries(drafts.slice(-32))};
}
