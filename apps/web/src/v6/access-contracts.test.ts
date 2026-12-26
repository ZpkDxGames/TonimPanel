import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { AccessCapabilities, AccessWhitelistSnapshot, AccessWhitelistMutation, PermissionsView, PermissionsMutation, PermissionsResult } from './access-contracts';
const fixture=(name:string):unknown=>JSON.parse(readFileSync(new URL(`../../../../contracts/fixtures/${name}.json`,import.meta.url),'utf8'));
const whitelist=AccessWhitelistSnapshot.parse(fixture('api_access_whitelist'));
const permission=PermissionsView.parse(fixture('api_permissions_view'));
const mutation=PermissionsMutation.parse(fixture('api_permissions_mutation'));
describe('V9.3 access contracts',()=>{
 it('does not expose configured credentials, arbitrary targets or unsafe paths',()=>{
  expect(AccessCapabilities.safeParse({whitelist_instance_id:'../velocity',permissions_instance_id:null}).success).toBe(false);
  expect(AccessCapabilities.safeParse({whitelist_instance_id:'velocity',permissions_instance_id:'towny',secret:'example'}).success).toBe(false);
 });
 it('rejects duplicate nicknames and missing owner protection',()=>{
  expect(AccessWhitelistSnapshot.safeParse({...whitelist,players:[...whitelist.players,{name:whitelist.players[0]?.name.toLowerCase(),protected:false}]}).success).toBe(false);
  expect(AccessWhitelistSnapshot.safeParse({...whitelist,players:whitelist.players.map(p=>({...p,protected:false}))}).success).toBe(false);
  expect(AccessWhitelistSnapshot.safeParse({...whitelist,available:false}).success).toBe(false);
 });
 it('requires exact revisions and confirmation for both nickname operations',()=>{
  const m=AccessWhitelistMutation.parse(fixture('api_access_whitelist_mutation'));
  for(const bad of [{nickname:'Friend\nOwner'},{revision:'stale'},{operation:'replace'},{confirm:false},{path:'players.txt'}])expect(AccessWhitelistMutation.safeParse({...m,...bad}).success).toBe(false);
 });
 it('rejects owner escalation and name-only mutation',()=>{
  for(const bad of [{role:'owner'},{role:'*'},{uuid:'FixturePlayer'},{confirm:false},{revision:'bad'},{command:'op FixturePlayer'}])expect(PermissionsMutation.safeParse({...mutation,...bad}).success).toBe(false);
 });
 it('rejects fake success and mismatched provider status',()=>{
  expect(PermissionsView.safeParse({...permission,status:'unavailable'}).success).toBe(false);
  expect(PermissionsView.safeParse({...permission,roles:[...permission.roles,permission.roles[0]]}).success).toBe(false);
  expect(PermissionsResult.safeParse({outcome:'applied',message:'Success',view:null}).success).toBe(false);
  expect(PermissionsResult.safeParse({outcome:'uncertain',message:'Unknown',view:permission}).success).toBe(false);
 });
 it('preserves inherited node context, expiry and negative values',()=>{
  const node=permission.nodes[1];
  expect(node?.source).toBe('inherited');expect(node?.contexts[0]?.value).toBe('fixture');expect(node?.expires_at).toBe('2030-01-01T00:00:00Z');
  expect(PermissionsView.safeParse({...permission,nodes:[{...node,value:false}]}).success).toBe(true);
 });
});
