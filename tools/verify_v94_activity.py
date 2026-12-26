"""V9.4 host Activity workbench QA on the existing disposable HTTPS lab only."""
from datetime import datetime, timedelta, timezone
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.parse import parse_qs, urlsplit
import copy
import os
from playwright.sync_api import expect
import verify_v6
import verify_v7_overlays
from verify_v81_data_trust import fixture


def check(page, lab, origin, instance):
    assert origin.startswith('https://127.0.0.1:')
    evidence = Path(os.getenv('QA_V94_ACTIVITY_EVIDENCE', '/tmp/v94-activity-evidence'))
    evidence.mkdir(parents=True, exist_ok=True)
    data = fixture('api_vps_tasks_latest')
    process = next(r for r in data['rows'] if r['kind'] == 'process')
    for i in range(180):
        row = copy.deepcopy(process)
        row.update(task_id=f'process:{20000+i}:{5000+i}', pid=20000+i, start_ticks=5000+i,
                   label=f'QA process {i:03d}', instance_id=None, parent_id=None, service_id=None,
                   cpu_host_percent=i/100, read_bps=i, write_bps=180-i)
        data['rows'].append(row)
    data['process_count'] += 180
    # Read and write rankings intentionally differ; no invented sum for unknowns.
    for r in data['rows']:
        if r['task_id'] == 'instance:lobby': r.update(read_bps=4096, write_bps=1024)
        if r['task_id'] == 'instance:smp': r.update(read_bps=1024, write_bps=4096)
    polled = {'latest': 0, 'history': 0, 'fail': False}
    def stamp(delta=0):
        return (datetime.now(timezone.utc) - timedelta(seconds=delta)).isoformat().replace('+00:00','Z')
    def tasks(route):
        assert route.request.method == 'GET'
        polled['latest'] += 1
        if polled['fail']:
            return route.fulfill(status=503, json={'error':'fixture disconnected'})
        d=copy.deepcopy(data)
        now=stamp()
        d.update(sampled_at=now, stale_age_ms=0, stale=False)
        for row in d['rows']:
            if row['observed_at']: row['observed_at']=now
        route.fulfill(status=200,json=d)
    def history(route):
        assert route.request.method == 'GET'
        polled['history'] += 1
        task_id=parse_qs(urlsplit(route.request.url).query)['task_id'][0]
        row=next((r for r in data['rows'] if r['task_id']==task_id),None)
        result=fixture('api_vps_tasks_history')
        result['task_id']=task_id
        if row is None:
            result.update(state='exited',tracking=False,points=[])
        else:
            fields=['pid','start_ticks','cpu_host_percent','rss_bytes','memory_bytes','read_bps','write_bps']
            result['points']=[dict(observed_at=stamp(delta),**{k:row[k] for k in fields}) for delta in (9,3,0)]
            result['points'][0]['cpu_host_percent']=None
        route.fulfill(status=200,json=result)
    page.route(origin+'/api/vps/tasks/latest',tasks)
    page.route(origin+'/api/vps/tasks/history?*',history)
    page.set_viewport_size({'width':1440,'height':900})
    page.goto(origin+'/#overview');page.reload()
    page.get_by_role('button',name='Retry connection',exact=True).wait_for(state='hidden',timeout=20000)
    page.get_by_role('button',name='Profile and settings, lab-owner').click()
    page.get_by_role('button',name='Settings',exact=True).click()
    page.get_by_role('radiogroup',name='Theme',exact=True).get_by_role('radio',name='System').click()
    page.keyboard.press('Escape')
    nav=page.get_by_role('navigation',name='Workspace')
    def visit(name):
        nav.get_by_role('link',name=name,exact=True).click()
        expect(page.get_by_role('heading',name=name,exact=True)).to_be_visible()
    visit('Activity')
    scope=page.get_by_role('radiogroup',name='Task view')
    resources=page.get_by_role('radiogroup',name='Resource mode')
    table=page.locator('.tv-scroll table')
    expect(table).to_be_visible(timeout=15000)
    expect(page.get_by_role('region',name='Read-only host activity monitor')).to_be_visible()
    expect(resources.get_by_role('radio',name='Overview',exact=True)).to_have_attribute('aria-checked','true')
    expect(table.locator('tbody tr[data-active]')).to_have_count(5)
    expect(page.locator('.tv-summary')).to_contain_text('8.2%')
    assert page.locator('.tv-workspace .tv-summary').bounding_box()['y'] >= page.locator('.tv-split').bounding_box()['y']
    resources.get_by_role('radio',name='CPU',exact=True).press('Enter')
    expect(table).to_have_attribute('data-resource','cpu')
    expect(table.locator('tbody tr[data-active]').first).to_contain_text('TonimSMP')
    expect(table.get_by_role('columnheader').filter(has_text='Threads')).to_be_visible()
    resources.get_by_role('radio',name='Memory',exact=True).press('Enter')
    expect(table).to_have_attribute('data-resource','memory')
    expect(table.get_by_role('columnheader').filter(has_text='Memory basis')).to_be_visible()
    expect(table.locator('tbody tr[data-active]').filter(has_text='TonimBedrock')).to_contain_text('Container memory')
    resources.get_by_role('radio',name='Disk I/O',exact=True).press('Enter')
    expect(table.locator('tbody tr[data-active]').first).to_contain_text('Lobby')
    expect(table.get_by_role('columnheader').filter(has_text='Total/s')).to_be_visible()
    expect(table.locator('tbody tr[data-active]').first.locator('.tv-total')).to_have_text('5.0 KiB/s')
    expect(table.locator('tbody tr[data-active]').filter(has_text='TonimBedrock').locator('.tv-total')).to_contain_text('—')
    assert page.locator('.tv-workspace .tv-summary').bounding_box()['y'] + page.locator('.tv-workspace .tv-summary').bounding_box()['height'] < 900
    assert page.locator('.tv-split > .tv-inspector').bounding_box()['height'] <= 381
    table.get_by_role('button',name='Sort by Write/s. Observed disk write throughput',exact=True).press('Enter')
    expect(table.locator('tbody tr[data-active]').first).to_contain_text('TonimSMP')
    expect(table.locator('tbody tr[data-active]').last).to_contain_text('TonimBedrock')
    assert resources.get_by_role('radio',name='Network').count()==0
    page.screenshot(path=str(evidence/'desktop-disk-workspace.png'))
    verify_v6.report('V9.4 Activity focused CPU, Memory and Disk columns; real null rates last, host footer and no unsupported modes')
    scope.get_by_role('radio',name='All processes',exact=True).click()
    expect(table.locator('tbody tr[data-active]').first).to_be_visible()
    assert table.locator('tbody tr[data-active]').count()<55
    table_scroll=page.locator('.tv-scroll')
    table_scroll.evaluate('(el)=>{el.scrollTop=el.scrollHeight}')
    page.wait_for_function("() => document.querySelector('.tv-scroll tbody tr[aria-rowindex=\"187\"]')")
    assert table.locator('tbody tr[data-active]').count()<55
    search=page.get_by_role('searchbox',name='Search tasks')
    search.fill('QA process 123')
    chosen=table.locator('.tv-select').filter(has_text='QA process 123')
    chosen.click()
    inspector=page.get_by_role('complementary',name='Task inspector')
    expect(inspector).to_contain_text('5123')
    expect(chosen).to_have_attribute('aria-pressed','true')
    inspector.get_by_role('radio',name='Resources',exact=True).click()
    expect(inspector.locator('figure').first).to_contain_text('Disk read')
    expect(inspector.get_by_text('View samples as a table')).to_be_visible(timeout=12000)
    inspector.get_by_role('radio',name='Overview',exact=True).click()
    # Leave and return: the exact task id, scope, mode and search must survive.
    visit('Metrics');visit('Activity')
    expect(resources.get_by_role('radio',name='Disk I/O',exact=True)).to_have_attribute('aria-checked','true')
    expect(scope.get_by_role('radio',name='All processes',exact=True)).to_have_attribute('aria-checked','true')
    expect(search).to_have_value('QA process 123')
    expect(chosen).to_have_attribute('aria-pressed','true')
    expect(inspector).to_contain_text('5123')
    assert page.evaluate("() => !Object.values(localStorage).some(v=>v.includes('QA process 123') || v.includes('process:20123:5123')) && !Object.values(sessionStorage).some(v=>v.includes('QA process 123') || v.includes('process:20123:5123'))")
    # A reused PID is not a new identity for the selected inspector.
    reused=next(r for r in data['rows'] if r['task_id']=='process:20123:5123')
    reused.update(task_id='process:20123:9123',start_ticks=9123)
    expect(inspector).to_contain_text('Exited task',timeout=12000)
    expect(inspector).to_contain_text('5123')
    expect(chosen).to_have_attribute('aria-pressed','false')
    page.get_by_role('button',name='Pause view',exact=True).click()
    expect(page.get_by_role('button',name='Resume view',exact=True)).to_be_visible()
    page.wait_for_timeout(350)
    before=(polled['latest'],polled['history'])
    page.wait_for_timeout(3300)
    assert (polled['latest'],polled['history'])==before,(before,polled)
    page.get_by_role('button',name='Resume view',exact=True).click()
    page.wait_for_function('()=>document.querySelector(".task-view .page-head p").textContent.includes("Live host tasks")')
    verify_v6.report('V9.4 Activity virtualized 186-process table, scoped route continuity, exact PID lifetime, read-only history and paused requests')
    page.get_by_role('button',name='Reset view',exact=True).click()
    expect(scope.get_by_role('radio',name='Minecraft',exact=True)).to_have_attribute('aria-checked','true')
    # Retain last report during disconnection, explicitly label unavailable.
    polled['fail']=True
    expect(page.locator('.task-view [role="alert"]')).to_be_visible(timeout=12000)
    expect(table.locator('tbody tr[data-active]')).to_have_count(5)
    polled['fail']=False
    page.locator('.task-view [role="alert"]').get_by_role('button',name='Retry',exact=True).click()
    expect(page.locator('.task-view [role="alert"]')).to_have_count(0,timeout=12000)
    # Native table at desktop, measured cards on mobile; all modes across themes.
    for theme in ('dark','light'):
        page.emulate_media(color_scheme=theme,reduced_motion='reduce')
        page.wait_for_function('(t)=>document.documentElement.dataset.theme===t',arg=theme)
        for width,height in ((1920,959),(1440,900),(1024,768),(768,900),(375,812),(320,568),(667,375)):
            page.set_viewport_size({'width':width,'height':height})
            for mode in ('CPU','Memory','Disk I/O'):
                resources.get_by_role('radio',name=mode,exact=True).click()
                if width<=768:
                    expect(page.locator('.tv-card')).to_have_count(5)
                    expect(table).to_have_count(0)
                    assert page.locator('.tv-controls .segments button,.tv-card .tv-select,.tv-card .tv-expand').evaluate_all('(els)=>els.every(e=>e.getBoundingClientRect().height>=44 && e.getBoundingClientRect().width>=44)')
                else:
                    expect(table.locator('tbody tr[data-active]')).to_have_count(5)
                assert not page.evaluate('document.documentElement.scrollWidth > innerWidth+1'),(theme,width,mode)
                assert page.evaluate("() => [...document.querySelectorAll('.tv-workspace,.tv-controls,.tv-card')].every(e=>e.scrollWidth<=e.clientWidth+1)"),(theme,width,mode)
            if width in (1920,375): page.screenshot(path=str(evidence/f'{theme}-{width}-disk.png'))
            if width<=768:
                choice=page.locator('.tv-card .tv-select').filter(has_text='Lobby')
                choice.click()
                modal=page.get_by_role('dialog',name='Task inspector')
                expect(modal).to_be_visible()
                expect(modal).to_contain_text('Lobby')
                if width==375: page.screenshot(path=str(evidence/f'{theme}-375-inspector.png'))
                page.keyboard.press('Escape');expect(modal).to_have_count(0);expect(choice).to_be_focused()
        verify_v6.report(f'V9.4 Activity {theme}: 7 desktop/mobile layouts, resource columns/cards, no overflow, 44px touch and modal focus return')


if __name__=='__main__':
    verify_v7_overlays.check_overlays=check
    with TemporaryDirectory(prefix='tonimpanel-v94-activity-qa-') as folder:
        verify_v6.run(Path(folder),False,overlays_only=True)
