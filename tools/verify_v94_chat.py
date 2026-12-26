"""V9.4 conversation UX in the authenticated disposable HTTPS lab.
All intercepted responses/players are synthetic; no real chat is sent.
"""
from datetime import datetime,timedelta,timezone
from pathlib import Path
from tempfile import TemporaryDirectory
import copy
import os
from playwright.sync_api import expect
import verify_v6
import verify_v7_overlays
from verify_v81_data_trust import fixture
from verify_v92_players import png


def check(page, lab, origin, instance):
    assert origin.startswith('https://127.0.0.1:')
    root=Path(os.getenv('QA_V94_CHAT_EVIDENCE','/tmp/v94-chat-evidence'));root.mkdir(parents=True,exist_ok=True)
    now=datetime.now(timezone.utc)
    stamp=lambda seconds=0:(now+timedelta(seconds=seconds)).isoformat().replace('+00:00','Z')
    roster=fixture('api_players');person=roster['online'][0];person['name']='FixtureAlice'
    other='qa-smp'
    inv=fixture('api_instance_summary');inv.update(id=instance,name='Fixture Lobby',edition='java',software='paper',status='online');inv['capabilities']['management_protocol']=True
    second=copy.deepcopy(inv);second.update(id=other,name='Fixture SMP')
    chat=fixture('api_chat');chat['targets']=[{'id':instance,'name':'Fixture Lobby','connected':True},{'id':other,'name':'Fixture SMP','connected':True}]
    outbound=chat['messages'][0];outbound.update(id='broadcast',at=stamp(-300),target='universal',delivery='partial',retryable=False,destinations=[{'id':instance,'name':'Fixture Lobby','status':'delivered'},{'id':other,'name':'Fixture SMP','status':'unknown'}])
    chat['messages']=[outbound]
    def incoming(n,server=instance,seconds=None):
        value=copy.deepcopy(outbound);value.update(id=f'fixture-{n}',at=stamp(seconds if seconds is not None else -299+n),kind='player',author=person['name'],player_uuid=person['id'],channel='universal',server_id=server,server_name='Fixture Lobby' if server==instance else 'Fixture SMP',target=None,delivery='received',destinations=[],retryable=False)
        value['segments'][0]['text']=f'Fixture line {n}';value['segments'][0]['bold']=True
        return value
    chat['messages'] += [incoming(n) for n in range(30)] + [incoming(31,other)]
    state={'roster_error':False,'pending':None,'requests':0}
    def roster_reply(route):
        assert route.request.method=='GET'
        if route.request.url.endswith(f'/{other}/players') and state['roster_error']:
            route.fulfill(status=503,json={'error':'Unavailable'});return
        route.fulfill(status=200,json=roster)
    def chat_reply(route):
        if route.request.method=='POST':
            assert route.request.post_data_json=={'target':'universal','kind':'chat','message':'Delayed fixture send'}
            state['requests']+=1;state['pending']=route;return
        assert route.request.method=='GET', 'Only the delayed synthetic send is intercepted'
        route.fulfill(status=200,json=chat)
    page.route(origin+'/api/chat',chat_reply)
    page.route(origin+'/api/instances',lambda r:r.fulfill(status=200,json={'instances':[inv,second]}))
    page.route(origin+'/api/instances/*/players',roster_reply)
    page.route(origin+'/api/chat/avatar/**',lambda r:r.fulfill(status=200,content_type='image/png',body=png('FixtureAlice')))
    page.set_viewport_size({'width':1440,'height':900});page.goto(origin+'/#chat')
    heading=page.get_by_role('heading',name='Chat',exact=True);expect(heading).to_be_visible()
    stream=page.locator('.chat-stream');composer=page.get_by_role('textbox',name='Message',exact=True)
    nav=page.get_by_role('navigation',name='Workspace');dest=page.locator('.chat-destination')
    expect(stream.locator('.chat-line')).to_have_count(32)
    expect(stream.locator('.chat-line[data-continuation=true]')).to_have_count(29)
    expect(stream.get_by_text('Fixture line 14',exact=True)).to_have_css('font-weight','700')
    composer.fill('Universal draft')
    dest.filter(has_text='Fixture Lobby').click();expect(stream.locator('.chat-line')).to_have_count(31)
    expect(stream.get_by_text('Fixture line 31',exact=True)).to_have_count(0)
    expect(composer).to_have_value('');composer.fill('Lobby draft')
    dest.filter(has_text='Fixture SMP').click();expect(stream.locator('.chat-line')).to_have_count(2);expect(composer).to_have_value('')
    dest.filter(has_text='Universal').click();expect(composer).to_have_value('Universal draft')
    nav.get_by_role('link',name='Overview',exact=True).click();nav.get_by_role('link',name='Chat',exact=True).click()
    expect(composer).to_have_value('Universal draft')
    dest.filter(has_text='Fixture Lobby').click();expect(composer).to_have_value('Lobby draft')
    verify_v6.report('server threads use actual source/dispatch scope; separate drafts survive route change')
    dest.filter(has_text='Universal').click();composer.fill('Delayed fixture send')
    page.get_by_role('button',name='Send',exact=True).click()
    expect(page.get_by_role('button',name='Sending…',exact=True)).to_be_disabled()
    nav.get_by_role('link',name='Overview',exact=True).click();nav.get_by_role('link',name='Chat',exact=True).click()
    expect(page.get_by_role('button',name='Sending…',exact=True)).to_be_disabled();expect(composer).to_have_attribute('readonly','')
    page.locator('.chat-composer').evaluate('(form)=>form.requestSubmit()');assert state['requests']==1
    assert state['pending'] is not None
    sent=copy.deepcopy(outbound);sent.update(id='fixture-delayed',at=stamp(-2),delivery='queued',destinations=[{'id':instance,'name':'Fixture Lobby','status':'queued'},{'id':other,'name':'Fixture SMP','status':'queued'}]);sent['segments'][0]['text']='Delayed fixture send'
    chat['messages'].append(sent);state['pending'].fulfill(status=200,json=sent);state['pending']=None
    expect(page.get_by_role('button',name='Send',exact=True)).to_be_disabled();expect(composer).to_have_value('')
    expect(stream.get_by_text('Delayed fixture send',exact=True)).to_be_visible(timeout=12000)
    assert state['requests']==1
    dest.filter(has_text='Fixture Lobby').click();expect(composer).to_have_value('Lobby draft')
    verify_v6.report('pending send remains locked across route remount; one request, verified receipt, scoped draft clear')
    stream.evaluate('(e)=>e.scrollTop=0');page.wait_for_timeout(150)
    chat['messages'].append(incoming(32,seconds=-1));expect(page.get_by_role('button',name='Jump to latest (1 new)').first).to_be_visible(timeout=12000)
    assert stream.evaluate('(e)=>e.scrollTop')<80
    page.get_by_role('button',name='Jump to latest (1 new)').click();expect(page.locator('.chat-jump')).to_have_count(0)
    assert stream.evaluate('(e)=>e.scrollHeight-e.scrollTop-e.clientHeight')<36
    verify_v6.report('no forced scroll when inspecting history; new-message jump follows latest')
    first=stream.locator('.chat-line--dashboard').first;first.press('Shift+F10');page.get_by_role('menuitem',name='Info',exact=True).click()
    info=page.get_by_role('dialog',name='Message info');expect(info.get_by_text('Delivery by server',exact=True)).to_be_visible();expect(info.get_by_text('Fixture SMP',exact=True)).to_be_visible();page.keyboard.press('Escape')
    expect(first).to_be_focused()
    dest.filter(has_text='Universal').click()
    expect(page.locator('.chat-roster-summary')).to_contain_text('1 online',timeout=15000)
    state['roster_error']=True;expect(page.locator('.chat-roster-summary')).to_contain_text('1 observed online · 1/2 targets reporting',timeout=15000)
    state['roster_error']=False
    expect(page.locator('.chat-roster-summary')).to_contain_text('1 online',timeout=15000)
    page.get_by_role('button',name='Inspect FixtureAlice on Fixture Lobby',exact=True).click()
    expect(page.get_by_role('heading',name='Players',exact=True)).to_be_visible()
    expect(page.get_by_role('complementary',name='Player inspector').get_by_text(person['id'],exact=True)).to_be_visible(timeout=15000)
    nav.get_by_role('link',name='Chat',exact=True).click()
    verify_v6.report('keyboard Info exact server receipts, partial roster, real Players inspector handoff')
    # System theme follows browser media; use existing settings control.
    page.get_by_role('button',name='Profile and settings, lab-owner').click();page.get_by_role('button',name='Settings',exact=True).click();page.get_by_role('radiogroup',name='Theme',exact=True).get_by_role('radio',name='System').click();page.keyboard.press('Escape')
    for theme in ('dark','light'):
        page.emulate_media(color_scheme=theme,reduced_motion='reduce')
        for width,height in ((1920,959),(1440,900),(1024,768),(768,900),(375,812),(320,568)):
            page.set_viewport_size({'width':width,'height':height});expect(heading).to_be_visible()
            assert page.evaluate('document.documentElement.scrollWidth<=innerWidth+1')
            assert page.evaluate("[...document.querySelectorAll('.chat-panel,.chat-room,.chat-conversation,.chat-send,.chat-sidebar')].every(e=>e.scrollWidth<=e.clientWidth+1)")
            if width==1920:
                assert stream.bounding_box()['height']>410,stream.bounding_box()
            if width<=768:
                toggle=page.get_by_role('button',name='Show players',exact=True);toggle.click();expect(page.locator('.chat-roster-summary')).to_be_visible();page.get_by_role('button',name='Hide players',exact=True).click()
            if width in (1440,375):
                page.evaluate('scrollTo(0,0)');page.screenshot(path=str(root/f'{theme}-{width}-thread.png'))
        verify_v6.report(f'{theme} layout at 1920,1440,1024,768,375,320; mobile roster disclosure and no overflow')

if __name__=='__main__':
    verify_v7_overlays.check_overlays=check
    with TemporaryDirectory(prefix='tonimpanel-v94-chat-qa-') as temp:
        verify_v6.run(Path(temp),False,overlays_only=True)
