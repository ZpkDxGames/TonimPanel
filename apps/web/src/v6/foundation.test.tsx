import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { InitialWorkspaceSkeleton, SkeletonRows, WorkspaceSkeleton } from './Skeleton';
import { RoutePositions } from './view-continuity';

describe('Nightfall workspace loading contract', () => {
  it('uses passive Nightfall Network comparison and roster silhouette',()=>{
    const html=renderToStaticMarkup(<WorkspaceSkeleton page="overview"/>);
    for (const marker of ['nf-sk-panorama','nf-sk-tabs','nf-sk-network','nf-sk-comparison','nf-sk-roster','nf-sk-chart','nf-sk-events']) {
      expect(html).toContain(marker);
    }
    expect(html).not.toContain('atlas-skeleton-map');
    expect(html.match(/class="sk-line"/g)?.length ?? 0).toBeGreaterThan(6);
    expect(html).not.toMatch(/<button|<input|<a |Running|GiB/);
  });
  it.each(['overview', 'fleet', 'players', 'metrics', 'activity', 'processes', 'services', 'events', 'chat', 'server', 'bedrock', 'preferences', 'create', 'recovery'])('renders passive %s geometry', page => {
    const html = renderToStaticMarkup(<WorkspaceSkeleton page={page} />);
    expect(html).toContain('aria-busy="true"');
    expect(html).toContain('Loading workspace…');
    expect(html).toContain('aria-hidden="true"');
    expect(html).not.toMatch(/<button|<input|<a |[0-9]+%|GiB|Online|Healthy/);
  });
  it('removes the panorama from non-Summary instance loading',()=>{
    const summary=renderToStaticMarkup(<WorkspaceSkeleton page="server"/>);
    const console=renderToStaticMarkup(<WorkspaceSkeleton page="server" tab="console"/>);
    const files=renderToStaticMarkup(<WorkspaceSkeleton page="server" tab="files"/>);
    expect(summary).toContain('nf-sk-panorama');
    for (const html of [console,files]) {
      expect(html).toContain('nf-sk-instance');
      expect(html).toContain('nf-sk-tabs');
      expect(html).not.toContain('nf-sk-panorama');
      expect(html).not.toMatch(/<button|<a |<input|Online|Running/);
    }
  });
  it('keeps conversation and analytical skeleton geometry passive',()=>{
    const chat=renderToStaticMarkup(<WorkspaceSkeleton page="chat"/>);
    const activity=renderToStaticMarkup(<WorkspaceSkeleton page="activity"/>);
    expect(chat).toContain('sk-chat-recent');expect(chat).toContain('sk-chat-roster');expect(chat).toContain('sk-chat-compose');
    const players=renderToStaticMarkup(<WorkspaceSkeleton page="players"/>);
    expect(players).toContain('sk-player-scope');expect(players).toContain('sk-player-directory');expect(players).toContain('sk-player-inspector');
    const metrics=renderToStaticMarkup(<WorkspaceSkeleton page="metrics"/>);
    expect(activity).toContain('sk-activity-table');expect(activity).toContain('sk-analysis-strip');
    expect(activity.indexOf('sk-analysis-strip')).toBeLessThan(activity.indexOf('sk-activity-table'));
    expect(metrics.match(/class="panel sk-analysis-chart"/g)).toHaveLength(4);
    expect(metrics.indexOf('sk-analysis-charts')).toBeLessThan(metrics.indexOf('sk-analysis-ledger'));
    expect(chat+players+activity+metrics).not.toMatch(/<button|<a |<input|<textarea|Sent|Delivered/);
  });
  it('shows a retryable error rather than indefinite loading or fake empty data', () => {
    const html = renderToStaticMarkup(<WorkspaceSkeleton page="fleet" error="Inventory unavailable" retry={() => undefined} />);
    expect(html).toContain('role="alert"');
    expect(html).toContain('Retry connection');
    expect(html).toContain('aria-busy="false"');
    expect(html).not.toContain('sk-instance');
  });
  it('does not expose identity or interactive actions before session confirmation', () => {
    const html = renderToStaticMarkup(<InitialWorkspaceSkeleton page="overview" retry={() => undefined} />);
    expect(html).toContain('Connecting to the TonimPanel daemon');
    expect(html).toContain('nf-sk-sidebar');
    expect(html).not.toMatch(/<button|<a |<input/);
  });
  it('uses one descriptive loading state for local skeleton rows', () => {
    const html = renderToStaticMarkup(<SkeletonRows label="Loading players…" rows={2}/>);
    expect(html).toContain('<output class="sk-status">Loading players…</output>');
    expect(html.match(/class="sk-row"/g)).toHaveLength(2);
    expect(html).not.toContain('No players');
  });
});

describe('V9 route view continuity', () => {
  it('keeps route-specific scroll values, with new routes at the top', () => {
    const positions = new RoutePositions();
    positions.remember('#fleet', 230);
    positions.remember('#server/example/console', 130);
    expect(positions.position('#fleet')).toBe(230);
    expect(positions.position('#server/example/console')).toBe(130);
    expect(positions.position('#overview')).toBe(0);
    positions.remember('#fleet', 60);
    expect(positions.position('#fleet')).toBe(60);
  });
  it('bounds memory, validates offsets and clears on logout', () => {
    const positions = new RoutePositions(2);
    positions.remember('#one', -1);
    positions.remember('#two', Number.NaN);
    positions.remember('#three', 100);
    expect(positions.position('#one')).toBe(0);
    expect(positions.position('#two')).toBe(0);
    expect(positions.position('#three')).toBe(100);
    positions.clear();
    expect(positions.position('#three')).toBe(0);
  });
});
