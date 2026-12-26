import { z } from 'zod';

// This module may initialize before the shared contracts module. Disable JIT
// before constructing schemas so the production CSP never sees eval.
z.config({jitless:true});

const id=z.string().regex(/^[a-z0-9][a-z0-9_-]{0,62}$/);
const uuid=z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
export const AccessNickname=z.string().regex(/^[A-Za-z0-9_]{1,16}$/);
const revision=z.string().regex(/^[a-f0-9]{64}$/);
const safeText=(max:number)=>z.string().min(1).max(max).refine(v=>!/\p{Cc}/u.test(v)&&new TextEncoder().encode(v).length<=max);
const message=safeText(240);
export const AccessCapabilities=z.object({whitelist_instance_id:id.nullable(),permissions_instance_id:id.nullable()}).strict();
export const AccessWhitelistSnapshot=z.object({available:z.boolean(),instance_id:id.nullable(),revision:revision.nullable(),players:z.array(z.object({name:AccessNickname,protected:z.boolean()}).strict()).max(10000),reason:safeText(256).nullable()}).strict().superRefine((v,ctx)=>{
 if(v.available ? !v.instance_id||!v.revision||v.reason!==null||!v.players.some(p=>p.protected) : v.revision!==null||v.players.length!==0||!v.reason)ctx.addIssue({code:'custom',message:'Invalid availability'});
 if(new Set(v.players.map(p=>p.name.toLowerCase())).size!==v.players.length)ctx.addIssue({code:'custom',message:'Duplicate nickname'});
});
export const AccessWhitelistMutation=z.object({operation:z.enum(['add','remove']),nickname:AccessNickname,revision,confirm:z.literal(true)}).strict();
export const PermissionRole=z.enum(['visitor','friend','bestfriend']);
const Role=z.object({id:PermissionRole,label:message,group:z.string().regex(/^[a-z0-9_-]{1,64}$/)}).strict();
const Node=z.object({kind:z.enum(['group','permission','other']),key:safeText(256),value:z.boolean(),contexts:z.array(z.object({key:safeText(128),value:safeText(256)}).strict()).max(32),expires_at:z.string().datetime().nullable(),source:z.enum(['direct','inherited'])}).strict();
export const PermissionsView=z.object({instance_id:id,uuid,name:AccessNickname,status:z.enum(['ready','protected','unknown_identity','unavailable','unsupported']),message,revision:revision.nullable(),role:PermissionRole.nullable(),roles:z.array(Role).max(3),nodes:z.array(Node).max(1024)}).strict().superRefine((v,ctx)=>{
 if(['ready','protected'].includes(v.status)?!v.revision||v.roles.length!==3:!!v.revision||!!v.role||v.roles.length!==0||v.nodes.length!==0)ctx.addIssue({code:'custom',message:'Invalid provider state'});
 const labels={visitor:'Visitor',friend:'Friend',bestfriend:'BestFriend'};
 if(v.roles.some(r=>r.label!==labels[r.id])||new Set(v.roles.map(r=>r.group)).size!==v.roles.length)ctx.addIssue({code:'custom',message:'Invalid role definitions'});
 for(const n of v.nodes)if(new Set(n.contexts.map(c=>JSON.stringify([c.key,c.value]))).size!==n.contexts.length)ctx.addIssue({code:'custom',message:'Duplicate context'});
 if(new Set(v.roles.map(r=>r.id)).size!==v.roles.length)ctx.addIssue({code:'custom',message:'Duplicate role'});
});
export const PermissionsMutation=z.object({instance_id:id,uuid,name:AccessNickname,revision,role:PermissionRole,confirm:z.literal(true)}).strict();
export const PermissionsResult=z.object({outcome:z.enum(['applied','unchanged','conflict','protected','unknown_identity','unavailable','uncertain']),message,view:PermissionsView.nullable()}).strict().superRefine((v,ctx)=>{
 const valid= v.outcome==='applied'||v.outcome==='unchanged'?v.view?.status==='ready'&&!!v.view.role:v.outcome==='conflict'?!!v.view:v.outcome==='protected'?v.view?.status==='protected':v.outcome==='unknown_identity'?!v.view||v.view.status==='unknown_identity':v.outcome==='unavailable'?!v.view||['unavailable','unsupported'].includes(v.view.status):v.view===null;
 if(!valid)ctx.addIssue({code:'custom',message:'Unverified permission outcome'});
});
export type AccessCapabilities=z.infer<typeof AccessCapabilities>;
export type AccessWhitelistSnapshot=z.infer<typeof AccessWhitelistSnapshot>;
export type PermissionsView=z.infer<typeof PermissionsView>;
export type PermissionRole=z.infer<typeof PermissionRole>;
export const accessFixtures={api_access_capabilities:AccessCapabilities,api_access_whitelist:AccessWhitelistSnapshot,api_access_whitelist_disabled:AccessWhitelistSnapshot,api_access_whitelist_mutation:AccessWhitelistMutation,api_permissions_view:PermissionsView,api_permissions_mutation:PermissionsMutation,api_permissions_result:PermissionsResult};
