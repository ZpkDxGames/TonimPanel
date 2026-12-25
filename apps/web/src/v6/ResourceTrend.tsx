import { useId } from 'react';
import { CompactMetric, HostCpuMetric } from './UI';
import { useGraph } from './Overlays';
import { resourceTrend } from './resource-trend';
import { cpuText } from './data-trust';
import type { ChartPoint } from './orbit-chart-math';
import { usageBand } from './telemetry';
export function ResourceTrend({id, label, kind, current, coreCPU, points, capacity, seconds}: {
  id:string; label:string; kind:'cpu'|'memory'; current:number|null; coreCPU?:number|null;
  points: ChartPoint[]; capacity:number|null; seconds:number;
}) {
  const cpu=kind==='cpu';
  const graph=useGraph('instance:'+id+':'+kind,label,cpu?'towny':'lobby',cpu || (capacity??0)>0);
  const data=resourceTrend(points,capacity,cpu);
  const gradient=useId().replace(/[^a-zA-Z0-9_-]/g,'');
  const formatted=(value:number|null)=>cpu?cpuText(value):value===null?'—':value.toFixed(1)+' GiB';
  const change=data.delta===null?'—':(data.delta>0?'+':'')+data.delta.toFixed(1)+(cpu?' pp':' GiB');
  return (
    <section className="resource resource-trend" aria-label={label+' trend'} data-usage={cpu?usageBand(current):undefined} style={graph.style}>
      <div className="row">
        <div className="readout"><small>{label}</small><b>{cpu?<HostCpuMetric value={current} coreValue={coreCPU}/>:<CompactMetric value={current} digits={1} unit=" GiB"/>}</b></div>
        {data.count===0 && graph.button}
      </div>
      <div className="resource-stat"><small>Peak {formatted(data.peak)}</small><small>Δ sampled {change}</small></div>
      {data.count>0 ? <button type="button" className="graph-mini" {...graph.trigger}>
        <svg viewBox="0 0 200 54" preserveAspectRatio="none" role="img" aria-label={label+' · observed history, up to '+seconds/60+' minutes; peak '+formatted(data.peak)}>
          <defs><linearGradient id={gradient} x1="0" x2="0" y1="0" y2="1"><stop offset="0%" stopColor="var(--tone)" stopOpacity=".24"/><stop offset="100%" stopColor="var(--tone)" stopOpacity="0"/></linearGradient></defs>
          <path d="M3 4H197 M3 26.5H197 M3 49H197" className="resource-gridline" fill="none"/>
          <path d={data.path.fill} fill={'url(#'+gradient+')'}/>
          <path d={data.path.line} stroke="var(--tone)" fill="none" strokeWidth="2" vectorEffect="non-scaling-stroke"/>
          {data.latest && <circle className="resource-last" cx={data.latest.x} cy={data.latest.y} r="3" fill="var(--tone)"/>}
        </svg>
      </button>:<div className="resource-idle">Awaiting a resource sample</div>}
      <div className="resource-stat"><small>0–{data.maximum.toFixed(cpu?0:1)}{cpu?'%':' GiB'}</small><small>{data.count} {data.count===1?"sample":"samples"} · up to {seconds / 60}m window</small></div>
    </section>
  );
}
