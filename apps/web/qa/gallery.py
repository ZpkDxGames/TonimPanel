"""Build a local, script-free comparison index after collecting the evidence folders."""
from pathlib import Path
from html import escape
import sys

VIEWS = [
    ("overview", "Overview", "Scan the four server names and open a console directly from its row."),
    ("fleet", "Fleet", "Compare status, process RSS and configured heap. Search and sort stay above the roster."),
    ("dashboard", "Instance dashboard", "The server identity and navigation stay in normal flow. Process readings follow the tabs."),
    ("console", "Console", "The command field names its target. Search and level filters sit above the log."),
    ("diff", "Settings review", "Check the original and proposed server list message before saving."),
    ("restore", "Backup confirmation", "Check the offline target and the snapshot filename. The action stays locked until the exact name matches."),
]
STYLES = """
*{box-sizing:border-box}html{scroll-padding-top:90px;background:#090f1c;color:#ecf1f9;font-family:system-ui,sans-serif}
body{margin:0}main,header,nav>div,footer{width:min(96%,1600px);margin:auto;padding-inline:2%}
header{padding-block:40px 30px}h1{font-size:clamp(28px,3.3vw,50px);letter-spacing:-.055em;margin:.2em 0}
small,figcaption{font:600 12px/1.4 ui-monospace,monospace;text-transform:uppercase;letter-spacing:.1em;color:#95c7ff}
p{color:#b4c5dc;font-size:15px;line-height:1.55;max-width:80ch;margin:6px 0 18px}
a{color:#a7cdff;text-underline-offset:4px}nav{position:sticky;top:0;z-index:2;background:#111c2f;border-block:1px solid #30405b}
nav>div{display:flex;gap:24px;overflow:auto}nav a{display:flex;align-items:center;min-height:54px;text-decoration:none;font-size:14px;white-space:nowrap}
nav a:hover{text-decoration:underline}section{padding:30px 0;border-bottom:1px solid #2c3a51}h2{font-size:23px;letter-spacing:-.03em;margin:0 0 8px}
h3{font-size:19px;letter-spacing:-.02em;margin:0 0 10px}figure{margin:0;min-width:0}figcaption{margin-bottom:9px}
img,video{display:block;width:100%;height:auto;border-radius:10px;border:1px solid #384b66;background:#101b2c}
a:focus-visible,video:focus-visible,label:has(:focus-visible){outline:3px solid #ffcd71;outline-offset:3px}
img:hover{border-color:#95c7ff}.pair,.story{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px;align-items:start}
.story{grid-template-columns:minmax(0,3.46fr) minmax(0,1fr);max-width:1350px}.phone{max-width:820px}.views .pair{display:none}
fieldset{display:flex;flex-wrap:wrap;gap:12px;border:0;margin:10px 0 16px;padding:0}
label{display:flex;align-items:center;gap:6px;min-height:44px;padding:8px 12px;border-radius:10px;background:#162136;color:#d4e3f4;cursor:pointer;font-size:14px}
label:has(:checked){box-shadow:inset 0 0 0 1px #9acaFF;background:#20395e}input{accent-color:#87bfff}
.views:has(#desktop:checked):has(#dark:checked) .desktop.dark,
.views:has(#desktop:checked):has(#light:checked) .desktop.light,
.views:has(#phone:checked):has(#dark:checked) .phone.dark,
.views:has(#phone:checked):has(#light:checked) .phone.light{display:grid}
details{margin:14px 0}summary{cursor:pointer;color:#bedaff;padding:12px 0}footer{padding-block:32px}
@media(max-width:740px){.pair,.story{grid-template-columns:minmax(0,1fr)}.story figure:last-child,.phone figure{max-width:390px}nav>div{gap:15px}header{padding-block:20px}}
@supports not selector(:has(*)){.views .pair{display:grid;margin-bottom:22px}}
"""

def figure(src, label):
    title = escape(label)
    return f'<figure><figcaption>{title}</figcaption><a href="{src}"><img src="{src}" loading="lazy" alt="{title}"></a></figure>'

def render(folder):
    parts = ['''<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>TonimPanel · Design verification</title>''', f'<style>{STYLES}</style>',
'''<header><small>TonimPanel / Frontend verification</small><h1>From a crash to the console</h1>
<p>Survival has stopped. Open <b>Crash log</b> in the first row, check the exit code and read the final lines. Back returns to Overview. Open Fleet for the full inventory.</p>
<a href="TonimPanel-Verification.md">Read the verification report</a></header>
<nav><div><a href="#incident">Incident</a><a href="#compare">Compare</a>''']
    parts += [f'<a href="#{view}">{title}</a>' for view,title,_ in VIEWS]
    parts.append('''<a href="#motion">Motion</a><a href="#concepts">Concepts</a></div></nav><main>
<section id="incident"><h2>One incident, two screen sizes</h2>
<p>These are captures of the production frontend with fictional servers. Select a still to open the original PNG.</p>
<div class="story">''')
    parts += [figure('states/incident-1440.png','Desktop · Survival is first'),
              figure('states/crash-log-390.png','Phone · read-only crash log'),
              '''</div></section><div class="views"><section id="compare"><h2>Before and after</h2>
<p>Choose the display size and theme for all six comparisons.</p>
<fieldset aria-label="Display size"><label><input type="radio" id="desktop" name="width" checked>1440 × 900</label>
<label><input type="radio" id="phone" name="width">390 × 844</label></fieldset>
<fieldset aria-label="Theme"><label><input type="radio" name="theme" id="dark" checked>Dark</label>
<label><input type="radio" name="theme" id="light">Light</label></fieldset></section>''']
    for index,(view,title,description) in enumerate(VIEWS,1):
        parts.append(f'<section id="{view}"><small>0{index} / 06</small><h2>{title}</h2><p>{description}</p>')
        for device,width in [('desktop',1440),('phone',390)]:
            for theme in ['dark','light']:
                parts.append(f'<div class="pair {device} {theme}">')
                for version in ['before','after']:
                    src=f'{version}/{width}-{theme}-{view}.png'
                    assert (folder/src).is_file(),src
                    parts.append(figure(src,f'{version} · {width} px · {theme}'))
                parts.append('</div>')
        parts.append('</section>')
    parts.append('''</div><section id="motion"><h2>Interaction recordings</h2>
<p>Switch from Lobby to Towny, observe a console reconnect and inspect a CPU gap. On the phone, open Sections, cancel a restart review and check the backup library.</p><div class="story">''')
    for device in ['Desktop','Phone']:
        parts.append(f'<figure><figcaption>{device}</figcaption><video aria-label="{device} interaction recording" src="motion/TonimPanel-{device}.mp4" preload="metadata" controls muted playsinline></video></figure>')
    parts.append('''</div></section><section id="concepts"><h2>Layout study</h2>
<p>The prototypes use the same four servers. The first design sorts incidents to the top. The second keeps the inventory order and places host readings first.</p>''')
    for width in [1440,390]:
        for case in ['healthy','crash']:
            parts.append(f'<details><summary>{width} px · {case}</summary><div class="pair {"phone" if width==390 else ""}">')
            for variant,caption in [('rows','A / Incident-first roster'),('cards','B / Host-first cards')]:
                parts.append(figure(f'concepts/{variant}-{case}-{width}.png',caption))
            parts.append('</div></details>')
    parts.append('''</section></main><footer><p>Open the states, recovery, access and performance folders for additional captures. The logs folder contains the measured results.</p><a href="#incident">Back to the incident</a></footer></html>''')
    (folder/'index.html').write_text('\n'.join(parts),encoding='utf-8')

if __name__ == '__main__':
    render(Path(sys.argv[1]))
