"""Exercise the V9.3 operator workflow on a disposable daemon with synthetic
provider replies. Go/JVM tests separately exercise the real access providers.
No production accounts, network access or external avatar traffic.
"""
from collections import Counter
from pathlib import Path
from tempfile import TemporaryDirectory
import copy, hashlib, os
from playwright.sync_api import expect
import verify_v6, verify_v7_overlays
from verify_v81_data_trust import fixture
from verify_v92_players import player, png

def check(page,lab,origin,instance):
    assert origin.startswith('https://127.0.0.1:')
    # Real authenticated disabled endpoint from the native daemon.
    result=page.evaluate("async()=>{let r=await fetch('/api/access/capabilities');return [r.status,await r.json()];}")
    assert result==[200,{'whitelist_instance_id':None,'permissions_instance_id':None}],result
    owner=player(1,'FixtureOwner');friend=player(2,'FixtureFriend');other=player(3,'NewPlayer'); ambiguous=player(4,'SharedName');ambiguous2=player(5,'SharedName')
    names={owner['id']:owner['name'],friend['id']:friend['name'],other['id']:other['name']}
    base=fixture('api_instance_summary'); servers=[]
    for ident,software,name in [('towny','paper','Towny'),('velocity','velocity','Velocity'),('smp','paper','SMP')]:
        v=copy.deepcopy(base);v.update(id=ident,software=software,name=name,status='online',edition='java',pid=5555+len(servers));v['capabilities'].update(management_protocol=software=='paper',deep_metrics_adapter=False);servers.append(v)
    state={'names':[{'name':owner['name'],'protected':True},{'name':friend['name'],'protected':False}], 'role':'friend','whitelist_version':0,'permissions_version':0,'conflict':False,'uncertain':False,'available':True}
    reads=Counter(); writes=[]
    def digest(n): return hashlib.sha256(str(n).encode()).hexdigest()
    def whitelisted():
        if not state['available']:return dict(available=False,instance_id='velocity',revision=None,players=[],reason='Provider unavailable.')
        return dict(available=True,instance_id='velocity',revision=digest(state['whitelist_version']),players=copy.deepcopy(state['names']),reason=None)
    def whitelist(route):
        if route.request.method=='GET':reads['whitelist']+=1;return route.fulfill(json=whitelisted())
        req=route.request.post_data_json;writes.append(('whitelist',req));assert req['confirm'] is True
        assert req['revision']==digest(state['whitelist_version'])
        if req['operation']=='add':state['names'].append({'name':req['nickname'],'protected':False})
        else:state['names']=[p for p in state['names'] if p['name']!=req['nickname']]
        state['whitelist_version']+=1;route.fulfill(json=whitelisted())
    def view(ident,name):
        v=fixture('api_permissions_view');v.update(instance_id='towny',uuid=ident,name=name,revision=digest(state['permissions_version']),role=state['role'])
        v['nodes'][0]['key']='group.fixture-'+state['role']
        if ident==owner['id']:v.update(status='protected',message='Protected Owner account.',role=None)
        if not state['available']:v.update(status='unavailable',message='Provider unavailable.',revision=None,role=None,roles=[],nodes=[])
        return v
    def permissions(route):
        if route.request.method=='GET':
            from urllib.parse import parse_qs,urlparse
            q=parse_qs(urlparse(route.request.url).query);ident=q['uuid'][0];name=q['name'][0]
            assert names.get(ident)==name, q
            reads['permissions']+=1;return route.fulfill(json=view(ident,name))
        req=route.request.post_data_json;writes.append(('permissions',req));assert req['confirm'] is True and req['uuid']==friend['id'] and req['name']==friend['name'] and req['instance_id']=='towny'
        if state['uncertain']:return route.fulfill(json={'outcome':'uncertain','message':'Result not verified.','view':None})
        if state['conflict']:state['permissions_version']+=1;return route.fulfill(json={'outcome':'conflict','message':'Permissions changed since review.','view':view(req['uuid'],req['name'])})
        assert req['revision']==digest(state['permissions_version'])
        state['role']=req['role'];state['permissions_version']+=1
        route.fulfill(json={'outcome':'applied','message':'Role verified.','view':view(req['uuid'],req['name'])})
    def roster(route):
        ident=route.request.url.split('/')[-2];assert route.request.method=='GET'
        online=[owner,friend,ambiguous] if ident=='towny' else [other,ambiguous2]
        route.fulfill(json={'connected':True,'online':online,'allowlist':online,'operators':[owner] if ident=='towny' else [],'bans':[],'history':[]})
    page.route(origin+'/api/instances',lambda r:r.fulfill(json={'instances':servers}))
    page.route(origin+'/api/instances/*/players',roster)
    page.route(origin+'/api/chat/avatar/**',lambda r:r.fulfill(status=200,body=png(r.request.url),content_type='image/png'))
    page.route(origin+'/api/access/capabilities',lambda r:r.fulfill(json={'whitelist_instance_id':'velocity','permissions_instance_id':'towny'}))
    page.route(origin+'/api/access/whitelist',whitelist)
    page.route(origin+'/api/access/permissions**',permissions)
    page.set_viewport_size({'width':1440,'height':900})
    page.goto(origin+'/#players');page.reload()
    expect(page.get_by_role('button',name='Network whitelist',exact=True)).to_be_enabled(timeout=15000)
    assert not reads,reads
    page.get_by_role('button',name='Network whitelist',exact=True).click()
    dialog=page.get_by_role('dialog',name='Network whitelist',exact=True)
    expect(dialog.get_by_text('FixtureOwner',exact=True)).to_be_visible()
    expect(dialog.get_by_text('Protected',exact=True)).to_be_visible()
    assert dialog.get_by_role('button',name='Remove network access for FixtureOwner').count()==0
    dialog.get_by_role('textbox',name='Allow a nickname').fill('NewPlayer');dialog.get_by_role('button',name='Add player',exact=True).click()
    confirm=page.get_by_role('dialog',name='Allow network access');expect(confirm).to_be_visible();assert not writes
    expect(confirm.get_by_role('button',name='Cancel')).to_be_focused();confirm.get_by_role('button',name='Cancel').click();expect(confirm).to_have_count(0);assert not writes
    dialog.get_by_role('button',name='Add player').click();confirm.get_by_role('button',name='Allow access',exact=True).click()
    expect(dialog.get_by_text('NewPlayer: added to the configured network whitelist.')).to_be_visible(timeout=10000)
    expect(dialog.get_by_text('NewPlayer',exact=True)).to_be_visible()
    dialog.get_by_role('button',name='Remove network access for NewPlayer').click()
    confirm=page.get_by_role('dialog',name='Remove network access');expect(confirm).to_contain_text('Future network joins will be denied');confirm.get_by_role('button',name='Remove access',exact=True).click()
    expect(dialog.get_by_text('NewPlayer: removed from the configured network whitelist.')).to_be_visible();assert len(writes)==2
    evidence=Path(os.environ.get('QA_V93_EVIDENCE','/tmp/v93-evidence'));evidence.mkdir(parents=True,exist_ok=True)
    page.screenshot(path=str(evidence/'network-whitelist.png'))
    dialog.get_by_role('button',name='Close',exact=True).click()
    verify_v6.report('network whitelist: protected owner, explicit add/remove confirmation, cancel, verified response, no automatic mutation')
    def select(p):return page.get_by_role('button',name=f"Inspect {p['name']} ({p['id']})",exact=True)
    select(ambiguous).click(button='right');menu=page.get_by_role('menu',name='Actions');expect(menu.get_by_role('menuitem',name='Towny permissions')).to_be_disabled();page.keyboard.press('Escape')
    select(owner).click(button='right');menu.get_by_role('menuitem',name='Towny permissions').click()
    dlg=page.get_by_role('dialog',name='Towny · LuckPerms');expect(dlg.get_by_text('Protected Owner account.')).to_be_visible();assert not dlg.get_by_role('button',name='Review rank change').count();dlg.get_by_role('button',name='Close').click()
    select(friend).press('Shift+F10');menu.get_by_role('menuitem',name='Towny permissions').click()
    expect(dlg.get_by_text('Existing player verified.')).to_be_visible();expect(dlg.get_by_text('fixture.home')).to_be_visible();expect(dlg.get_by_text('world=fixture',exact=False)).to_be_visible()
    def choose(label):
        dlg.get_by_role('button',name='New rank, '+({'BestFriend':'Friend','Visitor':'BestFriend'}[label])).click()
        page.get_by_role('menuitemradio',name=label,exact=True).click()
        dlg.get_by_role('button',name='Review rank change').click()
        conf=page.get_by_role('dialog',name='Confirm LuckPerms rank change');expect(conf).to_contain_text(label);return conf
    conf=choose('BestFriend');assert len(writes)==2;conf.get_by_role('button',name='Apply rank change').click();expect(dlg.get_by_text('FixtureFriend: BestFriend confirmed by LuckPerms.')).to_be_visible();assert len(writes)==3
    state['conflict']=True;conf=choose('Visitor');conf.get_by_role('button',name='Apply rank change').click();expect(dlg.get_by_text('Permissions changed since review. Refresh and verify before another change.')).to_be_visible();assert len(writes)==4 and state['role']=='bestfriend'
    state['conflict']=False;state['uncertain']=True;conf=choose('Visitor');conf.get_by_role('button',name='Apply rank change').click();expect(dlg.get_by_text('Result not verified. Refresh and verify before another change.')).to_be_visible();page.wait_for_timeout(1000);assert len(writes)==5
    page.screenshot(path=str(evidence/'permissions-inspector.png'))
    verify_v6.report('exact UUID context action: protected and ambiguous identity blocked; rank diff, verified write, stale rejection, uncertain acknowledgement without retry')
    dlg.get_by_role('button',name='Close').click()
    page.get_by_role('button',name='Profile and settings, lab-owner').click()
    page.get_by_role('button',name='Settings',exact=True).click()
    page.get_by_role('radiogroup',name='Theme',exact=True).get_by_role('radio',name='System').click()
    page.keyboard.press('Escape')
    for theme in ('dark','light'):
        page.emulate_media(color_scheme=theme,reduced_motion='reduce')
        page.wait_for_function('(t)=>document.documentElement.dataset.theme===t',arg=theme)
        for width in (1440,768,375,320):
            page.set_viewport_size({'width':width,'height':812})
            page.get_by_role('button',name='Network whitelist',exact=True).click();expect(dialog.get_by_text('FixtureOwner',exact=True)).to_be_visible()
            assert page.evaluate('document.documentElement.scrollWidth<=innerWidth+1'),width
            box=dialog.bounding_box();assert box['x']>=0 and box['x']+box['width']<=width+1,(theme,width,box)
            if width==375:page.screenshot(path=str(evidence/f'{theme}-mobile-whitelist.png'))
            dialog.get_by_role('button',name='Close',exact=True).click()
    state['available']=False;page.get_by_role('button',name='Network whitelist',exact=True).click();expect(dialog.get_by_text('Provider unavailable.')).to_be_visible();assert not dialog.get_by_role('button',name='Add player').count();dialog.get_by_role('button',name='Close',exact=True).click()
    verify_v6.report('access dialogs fit dark/light desktop and narrow viewport; unavailable provider has no mutation controls')

if __name__=='__main__':
    verify_v7_overlays.check_overlays=check
    with TemporaryDirectory(prefix='tonimpanel-v93-qa-') as temp:verify_v6.run(Path(temp),False,overlays_only=True)
