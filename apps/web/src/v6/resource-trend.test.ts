import { describe,it,expect } from 'vitest';
import { resourceTrend } from './resource-trend';

describe('real resource mini charts',()=>{
  it('never invents an empty trend',()=>{
    const v=resourceTrend([{at:1,value:null}],null,true);
    expect(v).toMatchObject({peak:null,count:0,delta:null,maximum:100,path:{line:'',fill:''}});
    expect(v.latest).toBeUndefined();
  });
  it('keeps missing samples as gaps and does not mark a stale point as latest',()=>{
    const v=resourceTrend([{at:1,value:0},{at:2,value:20},{at:3,value:null},{at:4,value:30},{at:5,value:null}],null,true);
    expect(v.peak).toBe(30); expect(v.delta).toBe(30); expect(v.count).toBe(3);
    expect(v.path.line.match(/ M /g)).toHaveLength(2);
    expect(v.latest).toBeUndefined();
  });
  it('uses fixed host CPU scale and respects explicit memory overage without clipping',()=>{
    expect(resourceTrend([{at:1,value:5}],null,true).maximum).toBe(100);
    const v=resourceTrend([{at:1,value:3},{at:2,value:6}],4,false);
    expect(v.maximum).toBe(6);expect(v.peak).toBe(6);expect(v.latest?.y).toBe(4);expect(v.delta).toBe(3);
  });
  it('retains an actual zero/latest point',()=>{
    const v=resourceTrend([{at:1,value:0}],null,true);
    expect(v.peak).toBe(0);expect(v.latest?.y).toBe(49);expect(v.latest?.x).toBe(197);expect(v.delta).toBeNull();
  });
});
