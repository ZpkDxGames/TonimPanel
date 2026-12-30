import { describe, expect, it } from 'vitest';
import {instanceAdminTabs,routeFor} from './routing';
describe('single v6 dashboard entry',()=>{
 it.each([
  ['/overview','','#overview'],['/login','','#overview'],['/activity','','#activity'],
  ['/','#bedrock','#bedrock'],['/','#bedrock/console','#bedrock/console'],['/','#bedrock/files','#overview'],
  ['/players','','#players'],['/','#players','#players'],['/instances/lobby/players','','#server/lobby/players'],['/chat','','#chat'],['/','#chat','#chat'],
  ['/recovery','','#recovery'],['/','#recovery','#recovery'],['/preferences','','#preferences'],['/health','','#metrics'],['/history/','','#metrics'],
  ['/instances','','#fleet'],['/instances/new','','#create'],['/','#activity','#activity'],['/','#health','#metrics'],['/','#history','#history'],['/instances/survival','','#server/survival'],
  ['/instances/creative-world/settings','','#server/creative-world/settings'],
  ['/instances/lobby/gamerules','','#server/lobby/gamerules'],['/instances/lobby/files','','#server/lobby/files'],
  ['/instances/lobby/mods/','','#server/lobby/mods'],['/console/lobby','','#server/lobby/console'],
  ['/instances/lobby/worlds','','#server/lobby/worlds'],['/instances/lobby/backups','','#server/lobby/backups'],
  ['/instances/lobby/console','#fleet','#fleet'],['/','#server/lobby/events','#server/lobby/events'],
  ['/instances/%2e%2e/console','','#overview'],['/','#server/bad%2Fid','#overview'],
 ])('maps %s without a legacy shell', (path, hash, expected)=>{
  expect(routeFor(path,hash)).toBe(expected);
 });
});

describe('Nightfall preserves deep links and the new scoped workspace views',()=>{
 it.each([
  '#overview','#fleet','#metrics','#activity','#processes','#services','#events','#players','#chat',
  '#server/test','#server/test/console','#server/test/files','#server/test/mods','#server/test/worlds',
  '#server/test/backups','#server/test/events','#server/test/players','#server/test/settings',
  '#server/test/gamerules','#bedrock','#bedrock/console','#preferences','#recovery','#create','#history',
 ])('retains %s without redirecting to unrelated content', hash=>expect(routeFor('/',hash)).toBe(hash));
 it.each(['#server/test/console/extra','#server/test%2Fescape','#server/%00','#server/UPPER','#bedrock/commands','#server/test/unavailable'])('rejects malformed or unrecognized route %s', hash=>expect(routeFor('/',hash)).toBe('#overview'));
});

describe('instance capability deep-link guard',()=>{
 it('exposes Java admin tabs while restricting Velocity and Bedrock',()=>{
  expect(instanceAdminTabs(false,false)).toEqual(['Settings','Gamerules','Mods','Files']);
  expect(instanceAdminTabs(true,false)).toEqual(['Files','Mods']);
  expect(instanceAdminTabs(false,true)).toEqual(['Settings','Files']);
 });
});
