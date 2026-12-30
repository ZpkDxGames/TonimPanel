import { useMutation, useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { BedrockConsole, BedrockTelemetry, bedrockCommand, commandResult, currentBedrockTelemetry, maxSampleAge } from './bedrockRuntimeContract';
import { request } from '../api/request';
import { CompactMetric, Readout, SegmentedControl } from './UI';
import { clock } from './model';

const gib = (bytes?: number | null) => bytes == null ? null : bytes / 2 ** 30;

export function useBedrockRuntime(enabled = true, poll = true) {
  const [, expire] = useState(0);
  const telemetry = useQuery({
    queryKey: ['v6', 'bedrock', 'telemetry'],
    queryFn: async ({ signal }) => BedrockTelemetry.parse(await request('/api/bedrock/telemetry', { signal, cache: 'no-store' })),
    enabled,
    refetchInterval: enabled && poll ? 5000 : false,
    gcTime: 0,
  });
  useEffect(() => {
    const delay = Date.parse(telemetry.data?.sampled_at ?? '') + maxSampleAge - Date.now();
    if (!Number.isFinite(delay) || delay <= 0) return;
    const timer = setTimeout(() => expire((revision) => revision + 1), delay + 25);
    return () => clearTimeout(timer);
  }, [telemetry.data?.sampled_at]);
  const sample = currentBedrockTelemetry(!enabled || telemetry.isError ? undefined : telemetry.data, Date.now());
  return {telemetry, sample};
}

export function BedrockRuntime({ fixedView }: {fixedView?: 'stats' | 'console'}) {
  const [pickedView, setView] = useState<'stats' | 'console'>('stats');
  const view = fixedView ?? pickedView;
  const {telemetry, sample} = useBedrockRuntime();
  const log = useQuery({
    queryKey: ['v6', 'bedrock', 'console'],
    queryFn: async ({ signal }) => BedrockConsole.parse(await request('/api/bedrock/console', { signal, cache: 'no-store' })),
    enabled: view === 'console',
    refetchInterval: 5000,
    gcTime: 0,
  });
  const command = useMutation({
    mutationFn: async (action: 'list') => commandResult.parse(await request('/api/bedrock/commands', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(bedrockCommand.parse({ action })),
    })),
  });
  function send(action: 'list') {
    const current = currentBedrockTelemetry(telemetry.isError ? undefined : telemetry.data, Date.now());
    if (!current?.commands_available || command.isPending) return;
    command.mutate(action);
  }
  return (
    <div className="pilot-policy">
      <div className="row">
        <h3>{fixedView === 'console' ? 'Console' : 'Bedrock runtime'}</h3>
        {!fixedView && <SegmentedControl label="Bedrock runtime view" options={[['stats','Statistics'], ['console','Console']]} value={view} change={setView}/>}
      </div>
      {view === 'stats' ? (
        sample ? (
          <div className="health">
            <Readout label="Runtime state">{sample.state ?? 'Not available'}</Readout>
            <Readout label="CPU (100% = 1 vCPU)"><CompactMetric value={sample.cpu_percent} digits={1} unit="%"/></Readout>
            <Readout label="Container memory"><CompactMetric value={gib(sample.memory_bytes)} digits={2} unit=" GiB"/> / <CompactMetric value={gib(sample.memory_limit_bytes)} digits={2} unit=" GiB"/></Readout>
            <Readout label="Player slots"><CompactMetric value={sample.players_online}/> / <CompactMetric value={sample.players_max}/></Readout>
          </div>
        ) : <p>{telemetry.isPending ? 'Reading runtime statistics…' : 'Current runtime statistics are unavailable. The private pilot status above is read only.'}</p>
      ) : (
        <>
          <p>Recent lifecycle output only. Raw server chat and unrestricted commands are not exposed.</p>
          {log.isPending ? <output>Reading lifecycle output…</output> : log.isError || !log.data?.available ? <p>Lifecycle output is unavailable.</p> : log.data.lines.length === 0 ? <p>No lifecycle events reported.</p> : (
            <ol className="pilot-console" aria-label="Bedrock lifecycle output">
              {log.data.lines.map((line) => <li key={line.id}>{line.at && <time dateTime={line.at}>{clock(Date.parse(line.at))} </time>}{line.text}</li>)}
            </ol>
          )}
          <h4>Quick commands</h4>
          <div className="actions">
            <button type="button" className="button" disabled={!sample?.commands_available || command.isPending} onClick={() => send('list')}>List players</button>
            <button type="button" className="button" disabled>Query time</button>
          </div>
          <p>Query time is unavailable while cheats are disabled.</p>
          {!sample?.commands_available && <p>Quick commands are unavailable until a secured command channel is verified.</p>}
          {command.isError || command.data?.accepted === false ? <p role="alert">Command not accepted.</p> : command.data?.accepted && <output>List submitted. Watch Statistics for a fresh player count.</output>}
        </>
      )}
    </div>
  );
}
