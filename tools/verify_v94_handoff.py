"""Cross-route V9.4 verification on a disposable authenticated daemon.
Synthetic roster and message fixtures only; no actual player writes.
"""
from pathlib import Path
from tempfile import TemporaryDirectory
import copy
import os
import re
from playwright.sync_api import expect
import verify_v6
import verify_v7_overlays
from verify_v81_data_trust import fixture
from verify_v92_players import player,png,stamp

def check(page,lab,origin,instance):
    assert origin.startswith('https://127.0.0.1:')
    evidence=Path(os.environ.get('QA_V94_HANDOFF_EVIDENCE','/tmp/v94-handoff-evidence')); evidence.mkdir(parents=True,exist_ok=True)
    base=fixture('api_instance_summary'); servers=[]
    a=player(1,'Avery'); old=player(2,'SharedName'); target=player(3,'SharedName'); builder=player(4,'Builder')
    ids=['lobby','smp','towny']; roster={'lobby':[a,old],'smp':[target],'towny':[builder]}
    for index,(ident,name) in enumerate(zip(ids,['Lobby','SMP','Towny'])):
        v=copy.deepcopy(base);v.update(id=ident,name=name,edition='java',software='paper',status='online',pid=701+index)
        v['capabilities'].update(management_protocol=True,deep_metrics_adapter=True);v['players'].update(online=len(roster[ident]),max=20);servers.append(v)
    def rosters(route):
        assert route.request.method=='GET'
        ident=route.request.url.split('/')[-2]; assert ident in roster
        route.fulfill(json={'connected':True,'online':roster[ident],'allowlist':[],'operators':[],'bans':[],'history':[]})
    def runtime(route):
        data=fixture('api_instance_runtime_details');data['sampled_at']=stamp();data['players']=[];route.fulfill(json=data)
    chat=fixture('api_chat');chat['messages']=[];chat['targets']=[{'id':s['id'],'name':s['name'],'connected':True} for s in servers]
    page.route(origin+'/api/instances',lambda r:r.fulfill(json={'instances':servers}));page.route(origin+'/api/instances/*/players',rosters);page.route(origin+'/api/instances/*/runtime-details',runtime)
    page.route(origin+'/api/chat/avatar/**',lambda r:r.fulfill(status=200,body=png(r.request.url),content_type='image/png'))
    page.route(origin+'/api/chat',lambda r:r.fulfill(json=chat))
    page.set_viewport_size({'width':1440,'height':900});page.goto(origin+'/#chat');page.reload()
    nav=page.get_by_role('navigation',name='Workspace')
    dest=page.get_by_role('navigation',name='Chat destinations')
    expect(dest).to_be_visible(timeout=15000)
    dest.get_by_role('button',name=re.compile('^SMP')).click()
    msg=page.get_by_role('textbox',name='Message',exact=True)
    msg.fill('SMP synthetic draft never sent')
    assert page.evaluate("() => !Object.values(localStorage).some(v=>v.includes('SMP synthetic draft never sent')) && !Object.values(sessionStorage).some(v=>v.includes('SMP synthetic draft never sent'))")
    page.get_by_role('button',name='Inspect SharedName on SMP',exact=True).click()
    expect(page.get_by_role('heading',name='Players',exact=True)).to_be_visible()
    inspector=page.get_by_role('complementary',name='Player inspector')
    expect(inspector.get_by_text(target['id'],exact=True)).to_be_visible(timeout=12000)
    assert inspector.get_by_text(old['id'],exact=True).count()==0
    expect(inspector.get_by_text('Multiple observed names or UUIDs share this nickname.',exact=False)).to_be_visible()
    assert page.evaluate("location.hash==='#players' && !location.href.includes('SharedName')")
    page.screenshot(path=str(evidence/'exact-chat-handoff.png'))
    nav.get_by_role('link',name='Chat',exact=True).click()
    expect(dest.get_by_role('button',name=re.compile('^SMP'))).to_have_attribute('aria-pressed','true')
    expect(msg).to_have_value('SMP synthetic draft never sent')
    dest.get_by_role('button',name=re.compile('^Lobby')).click();expect(msg).to_have_value('')
    msg.fill('Lobby separate draft')
    dest.get_by_role('button',name=re.compile('^SMP')).click();expect(msg).to_have_value('SMP synthetic draft never sent')
    verify_v6.report('exact Chat UUID handoff distinguishes same-name players, keeps scoped session-only drafts and avoids URL storage')
    page.set_viewport_size({'width':375,'height':812})
    dest.get_by_role('button',name=re.compile('^Lobby')).click();expect(msg).to_have_value('Lobby separate draft')
    # Mobile exposes roster through its explicit disclosure.
    player_button=page.get_by_role('button',name='Inspect Avery on Lobby',exact=True)
    if not player_button.is_visible():page.get_by_role('button',name='Show players',exact=True).click()
    expect(player_button).to_be_visible(timeout=12000);player_button.click()
    dlg=page.get_by_role('dialog',name='Player inspector')
    expect(dlg.get_by_text(a['id'],exact=True)).to_be_visible(timeout=12000)
    assert not page.evaluate('document.documentElement.scrollWidth > innerWidth+1')
    page.screenshot(path=str(evidence/'mobile-chat-handoff.png'))
    dlg.get_by_role('button',name='Close',exact=True).click();expect(dlg).to_have_count(0)
    nav.get_by_role('link',name='Chat',exact=True).click();expect(msg).to_have_value('Lobby separate draft')
    nav.get_by_role('link',name='Players',exact=True).click();expect(page.get_by_role('heading',name='Players')).to_be_visible();expect(dlg).to_have_count(0)
    verify_v6.report('mobile Chat opens the real Players inspector, restores draft, and does not reopen a dismissed request')

if __name__=='__main__':
    verify_v7_overlays.check_overlays=check
    with TemporaryDirectory(prefix='tonimpanel-v94-handoff-qa-') as folder:verify_v6.run(Path(folder),False,overlays_only=True)
