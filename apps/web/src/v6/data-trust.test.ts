import { describe, expect, it } from 'vitest';
import { cpuText, hostCPU, inventoryScope, measuredSum, uniqueInventoryIdentities } from './data-trust';
import { healthyInstance, healthUnknown, totals, readInstances, type SampledInstance } from './model';
import type { Snapshot } from './fixtures';

const server: SampledInstance = {
  id: 'test', name: 'Test', software: 'Paper', version: 'test', state: 'online',
  proxy: false, cpu: 7.5, memory: 2, disk: 1, allocated: 4, freeDisk: 10,
  diskCapacity: 10, players: 0, capacity: 20, tps: 20, mspt: .1, ping: null,
};
describe('V8.1 reporting semantics', () => {
  it('never authorizes writes when inventory contains ambiguous or malformed identities',()=>{
    expect(uniqueInventoryIdentities([])).toBe(true);
    expect(uniqueInventoryIdentities(['lobby','tonim-smp','towny','velocity'])).toBe(true);
    expect(uniqueInventoryIdentities(['lobby','lobby'])).toBe(false);
    expect(uniqueInventoryIdentities(['lobby','../towny'])).toBe(false);
    expect(uniqueInventoryIdentities(['Lobby'])).toBe(false);
    expect(uniqueInventoryIdentities(['a'.repeat(64)])).toBe(false);
  });
  it.each([[6.76,4,1.69],[0,4,0],[400,4,100],[100,1,100],[1,null,null],[null,4,null],[4,0,null],[4,2.5,null],[900,4,null],[-1,4,null]])('normalizes %j / %j -> %j', (raw,cores,want) => {
    expect(hostCPU(raw,cores)).toBe(want);
  });
  it('does not equate minor use, exact zero and no reading', () => {
    expect(cpuText(.035)).toBe('<0.1%');
    expect(cpuText(0)).toBe('0.0%');
    expect(cpuText(null)).toBe('—');
    expect(measuredSum([0,4])).toBe(4);
    expect(measuredSum([0,null])).toBeNull();
    expect(measuredSum([])).toBeNull();
    expect(measuredSum([0,Number.NaN])).toBeNull();
  });
  it('keeps the private pilot separate and inventory unavailable honest', () => {
    expect(inventoryScope(4,true)).toBe('5 instances · 4 managed + 1 private pilot');
    expect(inventoryScope(4,false)).toBe('4 managed instances');
    expect(inventoryScope(4,true,true)).toMatch(/^Last reported:/);
    expect(inventoryScope(0,false,true)).toBe('Managed inventory unavailable');
  });
  it('does not count proxy-advertised players twice or average proxy/Bedrock TPS', () => {
    const a=totals([server,{...server,id:'paper2',players:1,tps:18},
      {...server,id:'proxy',software:'Velocity',proxy:true,players:12,capacity:50,tps:null,mspt:null,ping:1},
      {...server,id:'local-bds',software:'Bedrock',bedrock:true,players:2,tps:null,mspt:null,allocated:null,ping:.5}]);
    expect(a).toMatchObject({players:3,slots:60,worlds:3,tps:19,tpsContributors:2,paperCount:2});
  });
  it('cannot report healthy when resource readings or game metrics are missing/stale', () => {
    expect(healthyInstance(server)).toBe(true);
    for (const patch of [{cpu:null},{memory:null},{disk:NaN},{mspt:null},{tps:null},{telemetryStale:true}]) {
      const incomplete={...server,...patch};
      expect(healthUnknown(incomplete)).toBe(true);
      expect(healthyInstance(incomplete)).toBe(false);
    }
    expect(healthyInstance({...server,tps:18})).toBe(false);
    expect(totals([{...server,players:null}]).players).toBeNull();
    expect(totals([{...server,telemetryStale:true}])).toMatchObject({players:null,slots:null,tps:null,healthy:0,unverified:1});
  });
  it('preserves original per-core CPU and does not guess the core count', () => {
    const snap: Snapshot = {authoritative:true, updatedAt:0,servers:[{...server,cpu:28}],history:[],events:[],logs:[],players:[],backups:[],host:{cpu:0,memory:0,disk:0,network:0}};
    expect(readInstances(snap)[0]).toMatchObject({cpu:null,cpuPerCore:28});
    snap.hostData={rows:[],hostname:null,vcpus:4,ramGiB:null,availableRamGiB:null,diskGiB:null,freeDiskGiB:null,swapGiB:null,uptimeSeconds:null,stale:false};
    expect(readInstances(snap)[0]).toMatchObject({cpu:7,cpuPerCore:28});
    snap.hostData.stale=true;
    expect(readInstances(snap)[0]).toMatchObject({telemetryStale:true});
  });
});
