import { describe, expect, it } from 'vitest';
import { readGraphColors, graphTone } from './graph-colors';

describe('Graph colors', () => {
  it('inherits the active theme and usage band by default', () => {
    expect(graphTone('accent')).toBe('var(--usage-fill, var(--accent))');
    expect(graphTone('accent', {color:null, dynamic:false})).toBe('var(--accent)');
  });
  it('keeps the chosen color when switching modes', () => {
    const custom = {color:'#112233', dynamic:true};
    expect(graphTone('towny', custom)).toBe('var(--usage-fill, #112233)');
    expect(graphTone('towny', {...custom, dynamic:false})).toBe('#112233');
  });
  it('separates host and instance choices and rejects arbitrary CSS or invalid keys', () => {
    const fixed = {color:'#bbccff', dynamic:false};
    const settings = {'host:cpu':fixed, 'instance:bedrock-one:cpu':{color:null,dynamic:false}};
    expect(readGraphColors({
      ...settings, 'instance:java:memory':{...fixed, color:'url(/external)'},
      'host:disk':{...fixed, dynamic:'true'}, 'host:networkRx':null, other:fixed,
      'instance:../../bad:cpu':fixed, constructor:fixed,
    })).toEqual(settings);
    expect(readGraphColors([])).toEqual({});
    expect(readGraphColors(null)).toEqual({});
  });
});
