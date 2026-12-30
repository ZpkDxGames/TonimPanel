import { TaskView } from './activity/TaskView';
import type { ActivityViewState } from './activity/task-adapters';
export { defaultActivityView, type ActivityViewState } from './activity/task-adapters';
import './styles/activity.css';
import { useEventMenu } from './Operations';
import { useState } from 'react';
import { Icon } from './Icon';
import { categories } from './fixtures';
import { eventTarget, clock, type Workspace } from './model';
import { PageHeader, SegmentedControl, Signal, Picker } from './UI';
const severity = { warn: 'Warning', info: 'Info', good: 'Verified' };
export function Activity(props: Workspace & { view?: ActivityViewState; change?: (next: ActivityViewState) => void }) {
  return <TaskView {...props} />;
}
export function EventHistory({ data, all, source }: Workspace & { source?: string }) {
  const menu = useEventMenu();
  const [level, filter] = useState('all'),
    [instance, select] = useState(source ?? 'all'),
    [category, chooseCategory] = useState('all'),
    [urgency, chooseUrgency] = useState('all'),
    [query, search] = useState('');
  const [expanded, expand] = useState<string | number | null>(null);
  function clear() {
    expand(null);
    filter('all');
    select(source ?? 'all');
    chooseCategory('all');
    chooseUrgency('all');
    search('');
  }
  const results = data.events
    .filter(
      (e) =>
        (instance === 'all' || instance === e.serverId) &&
        (category === 'all' || category === e.category) &&
        (urgency === 'all' || urgency === e.urgency) &&
        (level === 'all' || level === e.level) &&
        query
          .toLowerCase()
          .trim()
          .split(/\s+/)
          .every((word) =>
            [e.title, e.message, e.serverId, e.urgency, e.category, severity[e.level]]
              .join(' ')
              .toLowerCase()
              .includes(word),
          ),
    )
    .sort((a, b) => b.at - a.at);
  return (
    <>
      <PageHeader
        title={source ? 'Events' : 'Network events'}
        subtitle={source ? 'Instance event history' : 'Instance and VPS events'}
      >
        <span className="live">
          <i className="dot good" />
          {results.length} of {data.events.filter((e) => !source || e.serverId === source).length}{' '}
          events
        </span>
        <button type="button" className="button" onClick={clear}>
          Reset filters
        </button>
      </PageHeader>
      <div className="toolbar">
        <SegmentedControl
          label="Severity"
          value={level}
          change={filter}
          options={[
            ['all', 'All'],
            ['warn', 'Warnings'],
            ['info', 'Info'],
            ['good', 'Verified'],
          ]}
        />
        <Picker
          label="Urgency"
          items={[
            ['all', 'All priorities'],
            ['High', 'High'],
            ['Medium', 'Medium'],
            ['Low', 'Low'],
          ]}
          value={urgency}
          change={chooseUrgency}
        />
        <Picker
          label="Category"
          items={[['all', 'All categories'], ...categories.map((v) => [v, v])]}
          value={category}
          change={chooseCategory}
        />
        {!source && (
          <Picker
            label="Source"
            items={[['all', 'All sources'], ['vps', 'VPS'], ...all.map((s) => [s.id, s.name])]}
            value={instance}
            change={select}
          />
        )}
        <label className="field">
          <Icon name="search" size={18} />
          <input
            type="search"
            aria-label="Search events"
            placeholder="Search events…"
            value={query}
            onChange={(e) => search(e.target.value)}
          />
        </label>
      </div>
      <section className="event-grid" aria-label="Event cards">
        {results.map((e) => {
          const name = e.serverId === 'vps' ? 'VPS' : all.find((s) => s.id === e.serverId)?.name;
          const actions = menu(e);
          const open = expanded === e.id;
          const date = new Date(e.at);
          return (
            <article className="panel event-card" key={e.id} {...actions}>
              <header>
                <Signal event={e} />
                <div>
                  <h3>
                    <button type="button"
                      aria-expanded={open}
                      aria-controls={'record-' + e.id}
                      onClick={() => expand(open ? null : e.id)}
                      onKeyDown={(event) => {
                        if (event.key === 'Escape') expand(null);
                      }}
                    >
                      {e.title}
                      <Icon name="chevron" size={14} />
                    </button>
                  </h3>
                  <time dateTime={date.toISOString()}>
                    {date.toLocaleDateString('en', { month: 'short', day: 'numeric' })} ·{' '}
                    {clock(e.at)}
                  </time>
                </div>
                <button type="button"
                  className="square"
                  aria-label={'Actions for ' + e.title}
                  aria-haspopup="menu"
                  onClick={actions.onContextMenu}
                  data-tip="Event actions"
                >
                  <Icon name="more" size={17} />
                </button>
              </header>
              <p>{e.message}</p>
              <div id={'record-' + e.id} className="recorded" hidden={!open}>
                {severity[e.level]} ·{' '}
                {date.toLocaleString('en', { dateStyle: 'full', timeStyle: 'long' })}
              </div>
              <footer>
                <span
                  className="badge priority"
                  data-urgency={e.urgency}
                  data-tip={e.urgency + ' priority'}
                >
                  <i className="dot" />
                  {e.urgency}
                </span>
                <span className="badge category">{e.category}</span>
                <a className="link" href={eventTarget(e.serverId)}>
                  {name}
                  <Icon name="up" size={14} />
                </a>
              </footer>
            </article>
          );
        })}
        {!results.length && (
          <div className="panel empty">
            <h3>No matching events</h3>
            <button type="button" className="link" onClick={clear}>
              Clear filters
            </button>
          </div>
        )}
      </section>
    </>
  );
}
