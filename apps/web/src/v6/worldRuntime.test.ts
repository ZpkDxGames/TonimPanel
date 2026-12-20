import { describe, expect, it } from 'vitest';
import { groupWorldRuntime } from './worldRuntime';

const overworld = {folder:'world',dimension:'minecraft:overworld',players:2,loadedChunks:64};
const nether = {folder:'world',dimension:'minecraft:the_nether',players:1,loadedChunks:32};

describe('logical world runtime', () => {
  it('aggregates unique dimensions only within the same logical folder', () => {
    const grouped = groupWorldRuntime({at:1,complete:true,worlds:[
      overworld, nether, {...overworld}, {...overworld,folder:'another_world'},
    ]});
    expect(grouped.get('world')).toEqual({partial:false,players:3,loadedChunks:96,dimensions:[
      {dimension:overworld.dimension,players:2,loadedChunks:64},
      {dimension:nether.dimension,players:1,loadedChunks:32},
    ]});
    expect(grouped.get('another_world')).toMatchObject({partial:false,players:2,loadedChunks:64});
  });

  it('marks a reported zero as partial and does not invent unreported folders', () => {
    const grouped = groupWorldRuntime({at:1,complete:false,worlds:[{...overworld,players:0,loadedChunks:0}]});
    expect(grouped.get('world')).toMatchObject({partial:true,players:0,loadedChunks:0});
    expect(grouped.has('unreported')).toBe(false);
    expect(groupWorldRuntime(null).size).toBe(0);
  });

  it('omits contradictory duplicates from totals and keeps their dimension unknown', () => {
    const worlds = [overworld, {...overworld,players:5}, nether];
    for (const entries of [worlds, [...worlds].reverse()]) {
      const row = groupWorldRuntime({at:1,complete:true,worlds:entries}).get('world');
      expect(row).toMatchObject({partial:true,players:1,loadedChunks:32});
      expect(row?.dimensions.find((entry) => entry.dimension===overworld.dimension)).toMatchObject({players:null,loadedChunks:null});
    }
    expect(groupWorldRuntime({at:1,complete:true,worlds:worlds.slice(0,2)}).get('world')).toMatchObject({partial:true,players:null,loadedChunks:null});
  });
});
