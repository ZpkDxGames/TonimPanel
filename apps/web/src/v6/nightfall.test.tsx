import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, describe, expect, it, vi } from 'vitest';
import type { SampledInstance } from './model';

vi.stubGlobal('location', { search: '' });
const { NightfallNavigation, Panorama, sortedJavaInstances, stateSummary, workspaceArea } = await import('./NightfallShell');
afterAll(() => { vi.unstubAllGlobals(); });

function instance(id: string, software = 'Paper', extra: Partial<SampledInstance> = {}): SampledInstance {
  return {
    id, name: id, software, version: 'test', state: 'online',
    players: 0, capacity: 20, cpu: 5, memory: 1, tps: 20, ping: 5,
    disk: 2, proxy: software === 'Velocity',
    diskCapacity: 100, freeDisk: 98, allocated: 4, mspt: 5,
    ...extra,
  };
}

describe('Nightfall navigation and evidence', () => {
  it.each([
    ['overview', 'network'], ['fleet', 'network'], ['players', 'network'], ['events', 'network'],
    ['metrics', 'host'], ['activity', 'host'], ['processes', 'host'], ['services', 'host'],
    ['server', 'instance'], ['bedrock', 'instance'], ['chat', 'chat'], ['preferences', 'settings'],
    ['recovery', 'settings'], ['create', 'settings'],
  ])('places %s under %s', (page, area) => expect(workspaceArea(page)).toBe(area));

  it('distinguishes stopped, transitional, crashed, attention, unverified and current health', () => {
    expect(stateSummary(instance('s'))).toEqual(['good', 'Running']);
    expect(stateSummary(instance('s', 'Paper', { state: 'offline' }))).toEqual(['idle', 'Stopped']);
    expect(stateSummary(instance('s', 'Paper', { state: 'crashed' }))).toEqual(['bad', 'Crashed']);
    expect(stateSummary(instance('s', 'Paper', { state: 'starting' }))[0]).toBe('warn');
    expect(stateSummary(instance('s', 'Paper', { runtimeIssue: 'test issue' }))[0]).toBe('warn');
    expect(stateSummary(instance('s', 'Paper', { tps: 12 }))[0]).toBe('warn');
    expect(stateSummary(instance('s', 'Paper', { tps: null }))).toEqual(['unknown', 'Running · health unverified']);
    expect(stateSummary(instance('s', 'Paper', { telemetryStale: true }))).toEqual(['unknown', 'Stale · current state unconfirmed']);
  });

  it('orders Java runtimes without mutating inventory or inferring a route', () => {
    const data = [instance('towny'), instance('smp'), instance('lobby'), instance('velocity','Velocity')];
    expect(sortedJavaInstances(data).map(s => s.id)).toEqual(['velocity','lobby','smp','towny']);
    expect(data.map(s => s.id)).toEqual(['towny','smp','lobby','velocity']);
  });

  it('renders selected identity, exact unique routes and no deleted or ambiguous navigation', () => {
    const all = [
      instance('proxy','Velocity'),
      instance('world', 'Paper', { name: 'Same display' }),
      instance('other','Paper',{name:'Same display'}),
      instance('duplicate'), instance('duplicate','Fabric'),
      instance('retired','Paper',{deleted:true}), instance('bad/id'),
    ];
    const html = renderToStaticMarkup(<NightfallNavigation page="server" id="world" all={all} />);
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain('aria-controls="nf-primary-navigation"');
    expect(html).toContain('href="#server/world" aria-current="page"');
    expect(html).toContain('href="#server/other"');
    expect(html).not.toContain('#server/duplicate');
    expect(html).not.toContain('#server/retired');
    expect(html).not.toContain('#server/bad');
    expect(html.match(/aria-current="page"/g)).toHaveLength(1);
    expect(html.match(/class="nf-status"/g)).toHaveLength(3);
  });

  it('retains the independent pilot route without duplicating a managed identity', () => {
    const pilot = { sample: null, stale: true, busy: false, refresh: () => undefined };
    const independent = renderToStaticMarkup(<NightfallNavigation all={[instance('world')]} pilot={pilot} page="bedrock" id="console" />);
    expect(independent).toContain('href="#bedrock" aria-current="page"');
    expect(independent).toContain('Current state unconfirmed');
    expect(independent).toContain('Read-only pilot');
    const managed = renderToStaticMarkup(<NightfallNavigation all={[instance('tonimbedrock','Bedrock', {bedrock:true})]} pilot={pilot} page="server" id="tonimbedrock" />);
    expect(managed).not.toContain('href="#bedrock"');
    expect(managed).toContain('href="#server/tonimbedrock" aria-current="page"');
  });

  it('keeps each responsive panorama decorative and local', () => {
    const network = renderToStaticMarkup(<Panorama world="network" />);
    const lobby = renderToStaticMarkup(<Panorama world="lobby" />);
    expect(network).toContain('<picture');
    expect(network).toContain('media="(max-width:720px)"');
    expect(network).toContain('alt=""');
    expect(network).toContain('decoding="async"');
    expect(network).not.toMatch(/https?:\/\//);
    expect(lobby).not.toBe(network);
    expect(network).not.toMatch(/<button|<a |Running|Online/);
  });
});
