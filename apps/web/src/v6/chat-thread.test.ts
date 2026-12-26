import { describe, expect, it } from 'vitest';
import { appendedCount, continuesSender, threadMessages, updateDraft, settleOperation, defaultChatView, type ChatItem } from './chat-thread';
const base:ChatItem={id:'a',at:'2026-01-01T10:00:00Z',kind:'player',author:'Fixture',channel:'universal',player_uuid:'12345678-1234-1234-1234-123456789012',server_id:'lobby',server_name:'Lobby',target:null,segments:[{text:'Hello',color:null,bold:false,italic:false,underlined:false,strikethrough:false}],delivery:'received',destinations:[],retryable:false};
const outgoing:ChatItem={...base,id:'b',kind:'dashboard',author:'Owner',channel:null,player_uuid:null,server_id:null,server_name:null,target:'universal',delivery:'partial',destinations:[{id:'lobby',name:'Lobby',status:'delivered'},{id:'smp',name:'SMP',status:'unavailable'}],retryable:true};
describe('destination thread scoping',()=>{
  it('shows all data in Universal, but individual sources and exact dispatch targets only in server threads',()=>{
    const rows=[base,outgoing,{...outgoing,id:'c',target:'towny'}];
    expect(threadMessages(rows,'universal').map(row=>row.id)).toEqual(['a','b','c']);
    expect(threadMessages(rows,'smp').map(row=>row.id)).toEqual(['b']);
    expect(threadMessages(rows,'lobby').map(row=>row.id)).toEqual(['a','b']);
    expect(threadMessages(rows,'towny').map(row=>row.id)).toEqual(['c']);
    expect(threadMessages(rows,'other')).toEqual([]);
  });
  it('does not imply delivery when a universal message lacks destination receipts',()=>{
    expect(threadMessages([{...outgoing,destinations:[]}],'lobby')).toEqual([]);
  });
});
describe('grouping',()=>{
  it('groups nearby messages from the exact same player and source',()=>expect(continuesSender(base,{...base,id:'b',at:'2026-01-01T10:02:00Z'})).toBe(true));
  it.each([{player_uuid:null},{player_uuid:'99999999-9999-9999-9999-999999999999'},{server_id:'smp'},{channel:'global' as const},{author:'Other'},{at:'2026-01-01T10:04:00Z'},{at:'2026-01-02T10:00:00Z'}])('separates identity / context / time changes: %j',(patch)=>{
    expect(continuesSender(base,{...base,...patch})).toBe(false);
  });
  it('never groups announcements',()=>expect(continuesSender({...outgoing,kind:'announcement'},{...outgoing,kind:'announcement'})).toBe(false));
});
describe('jump count',()=>{
  it('ignores receipt changes, counts appended messages and handles retention rotation',()=>{
    expect(appendedCount(['a','b'],['a','b'])).toBe(0);
    expect(appendedCount(['a','b'],['b','c','d'])).toBe(2);
    expect(appendedCount(['a','b'],['c','d'])).toBe(2);
    expect(appendedCount(['a','b'],[])).toBe(0);
  });
});

it('keeps drafts per destination, bounded and separately clearable',()=>{
 const first=updateDraft(defaultChatView,'lobby','Lobby draft');
 const second=updateDraft(first,'smp','SMP draft');
 expect(updateDraft(second,'lobby','').drafts).toEqual({smp:'SMP draft'});
 expect(defaultChatView.drafts).toEqual({});
 let state=second;for(let i=0;i<50;i++)state=updateDraft(state,`target-${i}`,'x'.repeat(500));
 expect(Object.keys(state.drafts)).toHaveLength(32);
 expect(state.drafts['target-49']).toHaveLength(400);
});

it('settles only the matching operation and preserves newer drafts / signed out state',()=>{
 const initial={...updateDraft(defaultChatView,'lobby','Sending'),operation:{id:'one',kind:'send' as const}};
 const next=settleOperation(initial,'one',{text:'accepted',error:false},{target:'lobby',draft:'Sending'});
 expect(next.operation).toBeUndefined();expect(next.drafts).toEqual({});
 const newer=updateDraft(initial,'lobby','Newer');
 expect(settleOperation(newer,'one',undefined,{target:'lobby',draft:'Sending'}).drafts).toEqual({lobby:'Newer'});
 expect(settleOperation(defaultChatView,'one',{text:'old result',error:true})).toBe(defaultChatView);
 const other={...initial,operation:{id:'two',kind:'clear' as const}};
 expect(settleOperation(other,'one')).toBe(other);
});
