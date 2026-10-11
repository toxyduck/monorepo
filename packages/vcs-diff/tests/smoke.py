"""Packaged Fresh native PTY scenarios; only a disposable Git fixture and HOME.
Usage: python smoke.py FRESH PACKAGED_PLUGIN [--capture-only | --publish-demo]
"""
import sys,os,pathlib,tempfile,json,time,select,signal,subprocess,hashlib
source=pathlib.Path(__file__).resolve().parents[1]
repo=source.parents[1]
sys.path.insert(0,str(repo/'packages/_shared'))
import native_demo as demo
binary=sys.argv[1]
package=pathlib.Path(sys.argv[2])
publish='--publish-demo' in sys.argv
capture_only='--capture-only' in sys.argv
assert not (publish and capture_only)
switch_only='--switch-only' in sys.argv
ux_only='--ux-only' in sys.argv or switch_only
assert not ux_only or capture_only
base=pathlib.Path(tempfile.mkdtemp(prefix='fresh-vcs-smoke-'))
root=base/'fixture'
root.mkdir()
env=demo.isolated_env(base)
def git(*args):
    return subprocess.check_output(['git',*args],cwd=root,env=env,text=True).strip()
git('init','-q')
git('config','user.name','Demo Author')
git('config','user.email','demo@example.invalid')
git('config','commit.gpgsign','false')
(root/'mixed.txt').write_text('a\nb\nc\nd\ne\n界\tconst unicode_context = \"😀 this context stays complete in Unified but clips in cells\";\n')
(root/'src').mkdir()
(root/'src/alpha.ts').write_text('function answer() {\n  return 40;\n}\n')
focused=[f'unchanged_{i:04d}' for i in range(2000)]
focused[97]='/* fragment_open'
focused[1500]='*/'
(root/'zz-focused.ts').write_text('\n'.join(focused)+'\n')
(root/'src/界.txt').write_text('one\ntwo\n')
(root/'deleted.txt').write_text('deleted old text\n')
(root/'rename.md').write_text('# renamed documentation\n')
if ux_only:
    (root/'nested/inner').mkdir(parents=True)
    (root/'nested/inner/code.ts').write_text('before\n')
    (root/'wheel.txt').write_text(''.join(f'changed_{i:03d} 界😀 '+('long界😀'*30)+f' TAIL_{i:03d}\n' for i in range(150)))
git('add','.')
git('commit','-qm','Initial fixture')
revision=git('rev-parse','HEAD')
if switch_only:
    git('branch','fixture-base')
    git('branch','--set-upstream-to=fixture-base')
    (root/'src/alpha.ts').write_text('function answer() {\n  return 39;\n}\n')
    git('add','src/alpha.ts')
    git('commit','-qm','Branch fixture')
(root/'src/alpha.ts').write_text('function answer() {\n  return 41;\n}\n')
git('add','src/alpha.ts')
(root/'mixed.txt').write_text('a\nB\nc\ne\n界\tconst unicode_context = \"😀 this context stays complete in Unified but clips in cells\";\n')
(root/'src/alpha.ts').write_text('function answerNow() {\n  return 42;\n}\n')
(root/'src/界.txt').write_text('one\nUnicode changed\n')
git('mv','rename.md','renamed.md')
git('rm','-q','deleted.txt')
(root/'added.py').write_text('print("added")\n')
git('add','added.py')
(root/'binary.bin').write_bytes(b'\x00\x01\x02')
git('add','binary.bin')
(root/'NATIVE_ONLY.txt').write_text('Explorer visibility witness; untracked, not part of the diff.\n')
focused=(root/'zz-focused.ts').read_text().splitlines()
focused[100]='focused_first'
focused[1700]='const focused_last = 42;'
(root/'zz-focused.ts').write_text('\n'.join(focused)+'\n')
if ux_only:
    (root/'nested/inner/code.ts').write_text('\tconst 界 = "😀";\n  second_line();\n')
    (root/'wheel.txt').write_text(''.join(f'new_{i:03d} 界😀 '+('long界😀'*30)+f' TAIL_{i:03d}\n' for i in range(150)))
c=base/'config/fresh'
plugins=c/'plugins'
plugins.mkdir(parents=True)
(c/'vcs-diff/presets').mkdir(parents=True)
for name in ['vcs_diff.ts']:
    demo.write_source_copy(package/name,plugins/name)
for name in ['git.js','arc.js','patch.js']:
    demo.write_source_copy(package/'presets'/name,c/'vcs-diff/presets'/name)
original=demo.readme_snapshot(source/'README.md') if publish else None
config=c/'vcs-diff/config.js'
custom_theme=os.environ.get('VCS_CUSTOM_THEME')
custom_name=None
if custom_theme:
    theme=json.loads(pathlib.Path(custom_theme).read_text())
    custom_name=theme['name']
    assert theme['editor']['current_line_bg']=='Default' and theme['ui']['status_bar_bg']=='Default' and theme['ui']['popup_text_fg']=='Default'
    (c/'themes').mkdir()
    (c/'themes'/('terminal-custom.json')).write_text(json.dumps(theme))
baseconfig="""(()=>{const git=load('./presets/git.js');
function delayed(op){return {...op,command:'python3',args:['-c','import os,sys,time; time.sleep(1.1); os.execvp(sys.argv[1],sys.argv[1:])',op.command,...op.args]};}
return {adapters:[git,{...git,name:'Delayed fixture',diff:p=>delayed(git.diff(p)),content:p=>delayed(git.content(p)),history:p=>delayed(git.history(p)),blame:p=>delayed(git.blame(p))},{name:'Empty inline lambda',capabilities:{sources:['unstaged'],history:false,content:false,blame:false},diff:p=>({command:'printf',args:['%s','{"files":[]}'],parse:JSON.parse})},{...git,name:'Parser error fixture',diff:p=>({command:'printf',args:['%s','not-json'],parse:JSON.parse})}]};})()"""
config.write_text(baseconfig)
(c/'config.json').write_text(json.dumps({'version':2,'check_for_updates':False,'self_update':False,'orchestrator_mode':False,'plugins':{'vcs_diff':{'settings':{'adapterConfig':'vcs-diff/config.js'}},'vcs-diff':{'settings':{'adapterConfig':'WRONG-namespace.js'}}},'editor':{'restore_previous_session':False,'line_numbers':True},'lsp':{'typescript':[]},'keybindings':[{'key':'d','modifiers':['alt'],'action':'vcs_diff_open'},{'key':'b','modifiers':['alt'],'action':'vcs_diff_blame'}]}))
# Instrument only observation/bridge in the disposable bundled plugin realm. Native UI and processes are unmocked.
bundle=(plugins/'vcs_diff.ts').read_text()
bundle=(
    'const nativeStaging = [];'
    ' let nativeClipboard=null;'
    ' let nativeCalls=0,nativeDiffCalls=0,nativeContentCalls=0;'
    ' const nativeExplorerCommands=[];'
    'const nativeEvents=[];'
    'const nativeOperations=[];'
    ' const nativeSpawn=editor=>{const run=editor.runCommand;'
    'editor.runCommand=(name,...args)=>{if(["Focus File Explorer","Toggle File Explorer"].includes(name))nativeExplorerCommands.push(name);'
    'return run(name,...args);'
    '};'
    'const spawn=editor.spawnProcess;'
    'editor.spawnProcess=(...args)=>{nativeCalls++;'
    'nativeOperations.push({command:args[0],args:args[1]});'
    'const argv=args[1];'
    'if(argv[0]!=="--version"){if(argv.includes("diff")||argv.includes("--format=")||argv.includes("git-branch-index"))nativeDiffCalls++;'
    'else if(argv.includes("cat")||argv.includes("readlink")||argv.includes("show"))nativeContentCalls++;'
    '}return spawn(...args);'
    '};'
    'return editor;'
    '};'
    '\n'
)+bundle
bundle=bundle.replace('const editor = getEditor()', 'const editor = nativeSpawn(getEditor())')
bundle=bundle.replace('const dir = editor.scratchPath(token);','const dir = editor.scratchPath(token); nativeStaging.push(dir);')
anchor='function draw(currentSession) {'
assert bundle.count(anchor)==1
bundle=bundle.replace(anchor,anchor+' editor.replaceFile(editor.localPath('+json.dumps(str(base/'state.json'))+'),JSON.stringify({title:currentSession.title,items:currentSession.items,selected:currentSession.selected,pending:currentSession.pending,phase:currentSession.phase,timer:currentSession.timer,viewer:currentSession.viewer,treeSplit:currentSession.treeSplit,right:currentSession.right,file:currentSession.file,diff:currentSession.diff,layout:currentSession.layout,source:currentSession.source,revision:currentSession.revision,switching:currentSession.switching,blameBuffer:currentSession.blameBuffer}));')
if ux_only:
    bundle=bundle.replace('return editor;};','editor.copyToClipboard=text=>{nativeClipboard=text;};return editor;};',1)
bundle=bundle.replace('function fail(currentSession, e) {','function fail(currentSession, e) { editor.replaceFile(editor.localPath('+json.dumps(str(base/'error.txt'))+'),String(e)+String(e.stack));')
anchor='editor.registerCommand("VCS Diff",'
assert bundle.count(anchor)==1
bridge=r'''let nativeSnapshotRequestId=0;
registerHandler('native_events',ev=>{nativeEvents.push(ev);});editor.on('widget_event','native_events');
registerHandler('native_fixture_hide_explorer',async()=>{const split=editor.getActiveSplitId();await editor.runCommand('Focus File Explorer');await editor.flush();await editor.runCommand('Toggle File Explorer');await editor.flush();editor.focusSplit(split);await editor.flush();});editor.registerCommand('Native Fixture Hide Explorer','','native_fixture_hide_explorer');
registerHandler('native_fixture_show_explorer',async()=>{const split=editor.getActiveSplitId();await editor.runCommand('Focus File Explorer');await editor.flush();editor.focusSplit(split);await editor.flush();});editor.registerCommand('Native Fixture Show Explorer','','native_fixture_show_explorer');
registerHandler('native_fixture_move_explorer',async()=>{await editor.runCommand('Move File Explorer to Other Side');await editor.flush();});editor.registerCommand('Native Fixture Move Explorer','','native_fixture_move_explorer');
registerHandler('native_snapshot',async()=>{const requestId=nativeSnapshotRequestId;await editor.flush();editor.replaceFile(editor.localPath(SNAPSHOT),JSON.stringify({requestId,namespace:editor.pluginName(),explorerSide:editor.getConfig().file_explorer.side,deferredOwners:deferred.size,markedBuffers:[...marked],settings:editor.getPluginConfig(),staging:nativeStaging.map(path=>({path,exists:editor.fileStat(editor.localPath(path))!==null})),windows:editor.listWindows(),activeWindow:editor.activeWindow(),session:session!==null,pending:session?.pending,timer:session?.timer,phase:session?.phase,buffers:editor.listBuffers(),splits:editor.listSplits(),activeSplit:editor.getActiveSplitId(),activeBuffer:editor.getActiveBufferId(),viewerAnchor:session?.viewerAnchor,cursor:session?.presentation?sourceAnchor(session.presentation,editor.getCursorPosition()):null,sourceAnchor:session?.presentation?sourceAnchor(session.presentation,editor.getCursorPosition()):null,primaryCursor:editor.getPrimaryCursor(),clipboard:nativeClipboard,treeKey:session?.treeKey,expanded:session?.expanded,sourceText:await editor.getBufferText(editor.findBufferByPath(ROOT+'/src/alpha.ts')),panelFocus:editor.getPanelFocusKey(84622),workspace:editor.describeWorkspace(),pos:editor.getCursorPosition(),nativeCalls,nativeDiffCalls,nativeContentCalls,nativeEvents,nativeExplorerCommands,nativeOperations,source:session?.source,revision:session?.revision,switching:session?.switching,selecting:session?.selecting,presenting:session?.presenting,streamFiles:session?.stream?.rows.map(r=>r.file),syntaxRegions:session?.presentation?.regions,viewerText:session?.viewer?await editor.getBufferText(session.viewer):null,mouseHandlers:editor.getHandlers('mouse_click'),stat:editor.fileStat(editor.localPath(CONFIG))}));});editor.registerCommand('Native Snapshot','','native_snapshot');
registerHandler('native_bridge',async()=>{const raw=editor.readFile(editor.localPath(REQUEST));if(!raw)return;editor.replaceFile(editor.localPath(REQUEST),'');const r=JSON.parse(raw);nativeSnapshotRequestId=r.id;try{await editor.runCommand(r.name);editor.replaceFile(editor.localPath(RESPONSE),JSON.stringify({id:r.id}));}catch(e){editor.replaceFile(editor.localPath(RESPONSE),JSON.stringify({id:r.id,error:String(e)}));}});editor.setInterval(30,'native_bridge');
registerHandler('native_close',()=>close());editor.registerCommand('Native Close','','native_close');
registerHandler('native_layout',()=>toggle());editor.registerCommand('Native Layout','','native_layout');
for(const [name,text] of [['Added','+ B\n'],['Deleted','- d\n']]){registerHandler('native_row_'+name,async()=>{const s=session;const r=s.stream.rows.find(r=>r.kind===(name==='Added'?'addition':'deletion')&&r.text===(name==='Added'?'B':'d'));if(!r)throw new Error('Missing '+name+' fixture row');const a={file:r.file,side:name==='Added'?1:0,line:name==='Added'?r.next:r.old};editor.focusSplit(s.right);editor.showBuffer(s.viewer);await editor.flush();await navigate(s,a);});editor.registerCommand('Native '+name+' Row','','native_row_'+name);}
registerHandler('native_tree_focus',()=>editor.focusSplit(session.treeSplit));editor.registerCommand('Native Tree Focus','','native_tree_focus');
registerHandler('native_viewer',()=>{if(session?.viewer!==null){editor.focusSplit(session.right);editor.showBuffer(session.viewer);}});editor.registerCommand('Native Viewer','','native_viewer');
registerHandler('native_dirty',()=>editor.insertText(editor.findBufferByPath(ROOT+'/src/alpha.ts'),0,'// unsaved\n'));editor.registerCommand('Native Dirty','','native_dirty');
registerHandler('native_mixed_open',async()=>{await editor.openFile(ROOT+'/mixed.txt');editor.showBuffer(editor.findBufferByPath(ROOT+'/src/alpha.ts'));});editor.registerCommand('Native Mixed Open','','native_mixed_open');
registerHandler('native_mixed',()=>{editor.focusSplit(session.right);editor.showBuffer(editor.findBufferByPath(ROOT+'/mixed.txt'));});editor.registerCommand('Native Mixed','','native_mixed');
registerHandler('native_foreign',async()=>{editor.createWindow(ROOT+'/src','Foreign fixture');await editor.flush();await editor.delay(100);const id=editor.listWindows().find(w=>w.id!==session?.window).id;editor.setActiveWindow(id);});editor.registerCommand('Native Foreign','','native_foreign');
registerHandler('native_return',()=>{editor.setActiveWindow(editor.listWindows()[0].id);});editor.registerCommand('Native Return','','native_return');
registerHandler('native_theme',()=>editor.applyTheme('light'));editor.registerCommand('Native Light','','native_theme');
registerHandler('native_custom',()=>editor.applyTheme(CUSTOM_THEME));editor.registerCommand('Native Custom','','native_custom');
registerHandler('native_source',()=>{editor.focusSplit(session?.right||editor.getActiveSplitId());editor.showBuffer(editor.findBufferByPath(ROOT+'/src/alpha.ts'));editor.setBufferCursor(editor.findBufferByPath(ROOT+'/src/alpha.ts'),7);});editor.registerCommand('Native Source','','native_source');
'''
if ux_only:
    bridge=bridge.replace("0,'// unsaved\\n'", "editor.getBufferLength(editor.findBufferByPath(ROOT+'/src/alpha.ts')),'// unsaved\\n'")
for key,value in [('SNAPSHOT',base/'snapshot.json'),('REQUEST',base/'request.json'),('RESPONSE',base/'response.json'),('CONFIG',config),('ROOT',root),('CUSTOM_THEME',custom_name)]:
    bridge=bridge.replace(key,json.dumps(str(value)))
(plugins/'vcs_diff.ts').write_text(bundle.replace(anchor,bridge+'\n'+anchor))
m,s=demo.open_pty(36,130)
p=None
data=bytearray()
recording=[]
clock=time.monotonic()
proofs=[]
request=0
known={}
def record(kind,**fields):
    demo.record_event(recording,clock,len(data),kind,**fields)
def child_tree(pid,seen=None):
    seen=set() if seen is None else seen
    if pid in seen:
        return
    seen.add(pid)
    assert len(seen)<4096
    try:
        tasks=list(pathlib.Path(f'/proc/{pid}/task').iterdir())
    except (FileNotFoundError,ProcessLookupError):
        return
    assert len(tasks)<1024
    children=set()
    for task in tasks:
        try:
            children.update((task/'children').read_text().split())
        except (FileNotFoundError,ProcessLookupError):
            pass
    for child in children:
        try:
            fields=pathlib.Path('/proc/'+child+'/stat').read_text().rsplit(')',1)[1].split()
            known[int(child)]=fields[19]
            child_tree(int(child),seen)
        except (FileNotFoundError,ProcessLookupError):
            pass
def live_children():
    result=[]
    for pid,start in known.items():
        try:
            f=pathlib.Path(f'/proc/{pid}/stat').read_text().rsplit(')',1)[1].split()
        except (FileNotFoundError,ProcessLookupError):
            continue
        if f[19]==start and f[0]!='Z':
            result.append(pid)
    return result
def pump(t=.15):
    end=time.monotonic()+t
    while time.monotonic()<end:
        if p and p.poll() is None:
            child_tree(p.pid)
        if select.select([m],[],[],.025)[0]:
            try:
                b=os.read(m,65536)
            except OSError:
                break
            start=len(data)
            data.extend(b)
            assert len(data)<=demo.MAX_ANSI
            record('chunk',start=start)
            if b'\x1b[6n' in b:
                os.write(m,b'\x1b[1;1R')
            if b'\x1b[c' in b:
                os.write(m,b'\x1b[?1;2c')
def keys(b,t=.15):
    os.write(m,b)
    pump(t)
def command(name):
    global request
    request+=1
    (base/'request.json').write_text(json.dumps({'id':request,'name':name}))
    deadline=time.monotonic()+4
    while time.monotonic()<deadline:
        pump(.03)
        if (base/'response.json').exists():
            response=json.loads((base/'response.json').read_text())
            if response.get('id')==request:
                assert not response.get('error'),(name,response)
                if name == 'Native Snapshot':
                    # Native runCommand acknowledges dispatch before the async handler
                    # finishes writing. Never accept a previous command's snapshot.
                    while time.monotonic() < deadline:
                        snapshot=base/'snapshot.json'
                        if snapshot.exists() and json.loads(snapshot.read_text()).get('requestId') == request:
                            return
                        pump(.03)
                    raise AssertionError('Snapshot completion timeout: '+str(request))
                return
    raise AssertionError('No bridge response: '+name)
def state():
    return json.loads((base/'state.json').read_text())
def wait(predicate,seconds=5):
    deadline=time.monotonic()+seconds
    while time.monotonic()<deadline:
        pump(.04)
        if (base/'state.json').exists() and predicate(state()):
            return state()
    raise AssertionError(('State timeout',state() if (base/'state.json').exists() else 'absent'))
def mark(name,contains=(),absent=()):
    command('Native Snapshot')
    pump(.1)
    import fcntl,termios,struct
    rows,cols,_,_=struct.unpack('HHHH',fcntl.ioctl(m,termios.TIOCGWINSZ,b'\0'*8))
    screen=demo.dependencies()[0].Screen(cols,rows)
    demo.dependencies()[0].ByteStream(screen).feed(bytes(data))
    text='\n'.join(screen.display)
    for value in contains:
        assert value in text,(name,value,text)
    for value in absent:
        assert value not in text,(name,value,text)

    if name.startswith(('explorer-','ux-')) or name in ('unstaged','side-by-side','tree-click-alpha','alpha-unified','tree-click-unicode','focused-separated','light-theme','light-side','custom-side','custom-unified','resize'):
        demo.Renderer().image(screen).save(base/(name+'.png'))
    (base/(name+'-colors.json')).write_text(json.dumps([{'row':y,'text':line,'cells':[(x,c.data,c.fg,c.bg,c.bold) for x,c in screen.buffer[y].items()]} for y,line in enumerate(screen.display)],ensure_ascii=False))
    snap=json.loads((base/'snapshot.json').read_text())
    assert snap['namespace']=='vcs_diff'
    assert snap['settings']['adapterConfig']=='vcs-diff/config.js'
    record('phase',name=name)
    proofs.append(dict(name=name,snapshot=snap,screen=text))
    (base/(name+'.txt')).write_text(text+'\n')
def color_evidence(name,side=False):
    rows=json.loads((base/(name+'-colors.json')).read_text())
    snap=json.loads((base/'snapshot.json').read_text())
    pane=next(x for x in snap['splits'] if x['splitId']==state()['right'])
    start=pane['x']
    end=start+pane['width']
    def rgb(c):
        return tuple(int(c[i:i+2],16) for i in (0,2,4)) if len(c)==6 else (0,0,0)
    matched=set()
    for row in rows:
        code=row['text'][start:end]
        if ' │ ' not in code:
            continue
        cells={c[0]:c for c in row['cells']}
        # Compare code and blank-area backgrounds, not a guessed screenshot appearance.
        separators=[i for i,c in enumerate(code) if c=='│']
        if side and len(separators)==3:
            left,right=separators[0]+2,separators[2]+2
            for marker,x,bound in [('−',left,separators[1]-2),('+',right,len(code)-4)]:
                part=code[:separators[1]] if marker=='−' else code[separators[1]+1:]
                if marker not in part:
                    continue
                color=rgb(cells[start+x][3])
                assert (color[0]>color[1] if marker=='−' else color[1]>color[0]),(name,marker,color,code)
                assert cells[start+x][3]==cells[start+bound][3],(name,'cell background',code)
                matched.add(marker)
        elif not side and len(separators)==1:
            marker='−' if '−' in code[:separators[0]] else '+' if '+' in code[:separators[0]] else None
            if not marker:
                continue
            x=separators[0]+2
            color=rgb(cells[start+x][3])
            assert (color[0]>color[1] if marker=='−' else color[1]>color[0]),(name,marker,color)
            assert cells[start+x][3]==cells[end-4][3],(name,'full row background',code)
            matched.add(marker)
    assert matched=={'+','−'},(name,matched)
    # Native ANSI evidence for every diff role, not theme-string presence.
    selected=next(f for f in state()['diff']['files'] if f['id']==state()['file'])
    path=selected['newPath'] or selected['oldPath']
    leaf=path.rsplit('/',1)[-1]
    header=next(r for r in rows if path in r['text'][start:end] and ' · ' in r['text'][start:end] and '+' in r['text'][start:end])
    x=header['text'].index(path,start)
    cell=next(c for c in header['cells'] if c[0]==x)
    assert cell[2]!='default' and cell[4],(name,'header accent/bold',cell)
    hunk=next(r for r in rows if '@@' in r['text'][start:end])
    x=hunk['text'].index('@@',start)
    cell=next(c for c in hunk['cells'] if c[0]==x)
    assert cell[3]!='default',(name,'hunk background',cell)
    gutters={}
    for row in rows:
        for c in row['cells']:
            if start<=c[0]<end and c[1] in ('+','−') and '│' in row['text'][start:end]:
                gutters[c[1]]=c[2]
    assert gutters.get('+') and gutters.get('−') and gutters['+']!=gutters['−'] and 'default' not in gutters.values(),(name,'gutter foregrounds',gutters)
    left=next(p for p in snap['splits'] if p['splitId']==state()['treeSplit'])
    selected_row=next(r for r in rows if leaf in r['text'][left['x']:left['x']+left['width']])
    x=selected_row['text'].index(leaf,left['x'])
    cell=next(c for c in selected_row['cells'] if c[0]==x)
    assert cell[2]!='default' and cell[3]!='default',(name,'selection fg/bg',cell)
def click_file(path):
    command('Native Snapshot')
    pump(.08)
    snap=json.loads((base/'snapshot.json').read_text())
    left=next(x for x in snap['splits'] if x['splitId']==state()['treeSplit'])
    import fcntl,termios,struct
    rows,cols,_,_=struct.unpack('HHHH',fcntl.ioctl(m,termios.TIOCGWINSZ,b'\0'*8))
    screen=demo.dependencies()[0].Screen(cols,rows)
    demo.dependencies()[0].ByteStream(screen).feed(bytes(data))
    leaf=path.rsplit('/',1)[-1]
    matches=[y for y,line in enumerate(screen.display) if leaf in line[left['x']:left['x']+left['width']]]
    assert len(matches)==1,(path,screen.display)
    col=left['x']+10
    row=matches[0]+1
    keys(f'\x1b[<0;{col};{row}M\x1b[<0;{col};{row}m'.encode())
    key=next(f['id'] for f in state()['diff']['files'] if (f['newPath'] or f['oldPath'])==path)
    wait(lambda s:s['file']==key and not s['pending'])
    deadline=time.monotonic()+4
    while time.monotonic()<deadline:
        command('Native Snapshot')
        snap=json.loads((base/'snapshot.json').read_text())
        if path in (snap['viewerText'] or '') and not snap['selecting']:
            break
        pump(.05)
    assert snap['nativeContentCalls']==0
    assert path in snap['viewerText'],(path,snap['viewerText'])
    assert any(ev['panel_id']==84622 and ev['widget_key']=='files' and ev['event_type'] in ('select','activate') and ev['payload'].get('key')==key and ev['payload'].get('via')=='click' for ev in snap['nativeEvents']),(path,snap['nativeEvents'])

def open_adapter(index=0,blame=False):
    command('VCS Inline Blame' if blame else 'VCS Diff')
    wait(lambda s:s['title']=='Choose adapter')
    keys(b'\x1b[B'*index)
    keys(b'\r')
    pump(.1)
def select_source(index=0):
    wait(lambda s:'Diff source' in s['title'])
    keys(b'\x1b[B'*index)
    keys(b'\r')
def close():
    command('Native Close')
    pump(.12)
record('resize',rows=36,columns=130)
def snapshot(name,contains=(),absent=()):
    mark('ux-'+name,contains,absent)
    return proofs[-1]['snapshot']
def screen():
    import fcntl,termios,struct
    rows,cols,_,_=struct.unpack('HHHH',fcntl.ioctl(m,termios.TIOCGWINSZ,b'\0'*8))
    scr=demo.dependencies()[0].Screen(cols,rows)
    demo.dependencies()[0].ByteStream(scr).feed(bytes(data))
    return scr

def click_tree(label,disclosure=False):
    pump(.4)
    snap=snapshot('tree-before-'+label)
    left=next(x for x in snap['splits'] if x['splitId']==state()['treeSplit'])
    scr=screen()
    matches=[(y,line) for y,line in enumerate(scr.display) if label in line[left['x']:left['x']+left['width']]]
    assert len(matches)==1,(label,scr.display)
    y,line=matches[0]
    x=(line.index('▼',left['x']) if '▼' in line[left['x']:left['x']+left['width']] else line.index('▶',left['x'])) if disclosure else line.index(label,left['x'])
    keys(f'\x1b[<0;{x+1};{y+1}M\x1b[<0;{x+1};{y+1}m'.encode())
    return snapshot('tree-after-'+label)

def wheel(code,n):
    snap=snapshot('wheel-origin')
    pane=next(x for x in snap['splits'] if x['splitId']==state()['right'])
    event=f'\x1b[<{code};{pane["x"]+20};{pane["y"]+10}M'.encode()
    for start in range(0,n,5):
        keys(event*min(5,n-start),.06)
    pump(.15)

def resize(rows,cols):
    import fcntl,termios,struct
    fcntl.ioctl(m,termios.TIOCSWINSZ,struct.pack('HHHH',rows,cols,0,0))
    os.kill(p.pid,signal.SIGWINCH)
    record('resize',rows=rows,columns=cols)
    pump(.25)

def viewer_click(text,select_line=False):
    snap=snapshot('viewer-before-click')
    pane=next(x for x in snap['splits'] if x['splitId']==state()['right'])
    scr=screen()
    matches=[(y,line) for y,line in enumerate(scr.display) if text in line[pane['x']:pane['x']+pane['width']]]
    assert len(matches)==1,(text,scr.display)
    y,line=matches[0]
    x=line.index(text,pane['x'])
    keys(f'\x1b[<0;{x+1};{y+1}M'.encode())
    if select_line:
        keys(f'\x1b[<32;{x+len(text)+1};{y+1}M'.encode())
    keys(f'\x1b[<0;{x+(len(text) if select_line else 0)+1};{y+1}m'.encode())
    return snapshot('viewer-click-'+text)

def ux_checks():
    # All clipboard calls from this plugin are spied; no desktop clipboard access.
    open_adapter()
    select_source()
    wait(lambda s:not s['pending'] and s['diff'] is not None)
    click_file('src/alpha.ts')
    snap=snapshot('tree-select')
    assert snap['activeSplit']==state()['treeSplit'] and snap['panelFocus']=='files'
    keys(b'\x1b[B')
    snap=snapshot('arrow-next')
    assert 'Unicode changed' in snap['viewerText'] and snap['activeSplit']==state()['treeSplit'] and snap['panelFocus']=='files'
    click_file('nested/inner/code.ts')
    snap=viewer_click('const 界',True)
    assert snap['primaryCursor']['selection']
    keys(b'\x1b[99;6u')
    snap=snapshot('copy-shortcut')
    assert snap['clipboard']=='\tconst 界 = "😀";\n'
    command('VCS Diff Copy Code Lines')
    snap=snapshot('copy-unified')
    assert snap['clipboard']=='\tconst 界 = "😀";\n'
    command('Native Layout')
    snap=viewer_click('const 界',True)
    command('VCS Diff Copy Code Lines')
    snap=snapshot('copy-right')
    assert snap['clipboard']=='\tconst 界 = "😀";\n'
    snap=viewer_click('before',True)
    command('VCS Diff Copy Code Lines')
    snap=snapshot('copy-left')
    assert snap['clipboard']=='before\n'
    click_file('src/alpha.ts')
    command('Native Dirty')
    snap=snapshot('source-dirty')
    original=next(b for b in snap['buffers'] if b['path'].endswith('/src/alpha.ts'))
    text=snap['sourceText']
    viewer_click('return 42')
    keys(b'\r')
    snap=snapshot('jump-source')
    assert snap['activeBuffer']==original['id'] and snap['sourceText']==text and '// unsaved' in text and snap['primaryCursor']['line']==1
    copied=snap['clipboard']
    command('VCS Diff Copy Code Lines')
    snap=snapshot('source-copy-guard')
    assert snap['clipboard']==copied
    resize(30,120)
    snap=snapshot('source-resize')
    assert snap['activeBuffer']==original['id'] and snap['sourceText']==text and snap['primaryCursor']['line']==1
    resize(36,130)
    command('Native Tree Focus')
    click_file('wheel.txt')
    snap=snapshot('hidden-preview')
    assert snap['activeSplit']==state()['treeSplit'] and next(x for x in snap['splits'] if x['splitId']==state()['right'])['bufferId']==state()['viewer']
    assert len(snap['viewerText'].splitlines())>150 and 'TAIL_149' in snap['viewerText']
    command('Native Viewer')
    command('Native Layout')
    wheel(66,35)
    wheel(65,110)
    snapshot('unified-bottom',contains=['new_149'])
    wheel(64,110)
    snapshot('unified-top',contains=['changed_000'])
    command('Native Layout')
    wheel(66,35)
    wheel(65,55)
    snapshot('side-bottom-before',contains=['changed_149'])
    wheel(67,35)
    snapshot('side-bottom-after',contains=['new_149'])
    wheel(66,35)
    wheel(64,55)
    snapshot('side-top',contains=['changed_000'])
    wheel(67,30)
    snapshot('horizontal-tail',contains=['TAIL_000'])
    wheel(66,30)
    click_file('nested/inner/code.ts')
    preview=snapshot('folder-preview')['viewerText']
    file=state()['file']
    for label,key,disclosure in [('nested','dir:nested',True),('inner','dir:nested/inner',True),('nested','dir:nested',False),('inner','dir:nested/inner',False)]:
        for opened in [False,True,False,True]:
            snap=click_tree(label,disclosure)
            assert (key in snap['expanded'])==opened,(label,opened,snap['nativeEvents'][-3:])
            assert snap['activeSplit']==state()['treeSplit'] and snap['panelFocus']=='files' and snap['viewerText']==preview and state()['file']==file
    # A collapsed selected leaf remains the preview; folder selection survives redraw/resize.
    snap=click_tree('inner',True)
    assert 'dir:nested/inner' not in snap['expanded']
    resize(30,120)
    snap=snapshot('collapsed-resize')
    assert 'dir:nested/inner' not in snap['expanded'] and snap['activeSplit']==state()['treeSplit'] and 'const 界' in snap['viewerText'] and 'second_line();' in snap['viewerText'] and state()['file']==file
    preview=snap['viewerText']
    for code,opened,name in [(b'\x1b[C',True,'right-open'),(b'\x1b[D',False,'left-close'),(b'\x1b[C',True,'right-reopen')]:
        keys(code)
        snap=snapshot(name)
        assert ('dir:nested/inner' in snap['expanded'])==opened
        assert snap['activeSplit']==state()['treeSplit'] and state()['file']==file
    keys(b'\r')
    snap=snapshot('folder-enter')
    assert snap['activeSplit']==state()['treeSplit'] and snap['viewerText']==preview
    # All builtin selections/layouts/resizes used the one cached patch.
    assert snap['nativeDiffCalls']==1 and snap['nativeContentCalls']==0
    close()
    open_adapter()
    select_source(1)
    wait(lambda s:not s['pending'] and s['diff'] is not None)
    click_file('binary.bin')
    def colors(name):
        snap=snapshot(name)
        pane=next(x for x in snap['splits'] if x['splitId']==state()['treeSplit'])
        rows=json.loads((base/('ux-'+name+'-colors.json')).read_text())
        cells={}
        for label in ['added.py','deleted.txt','renamed.md','alpha.ts','src','binary.bin']:
            row=next(r for r in rows if label in r['text'][pane['x']:pane['x']+pane['width']])
            x=row['text'].index(label,pane['x'])
            cells[label]=next(c for c in row['cells'] if c[0]==x)
        for label in ['added.py','deleted.txt','renamed.md','alpha.ts','src']:
            assert cells[label][2]!='default',(name,label,cells[label])
        assert cells['added.py'][2]!=cells['deleted.txt'][2]
        assert cells['alpha.ts'][2]!=cells['deleted.txt'][2]
        assert cells['src'][4]
        assert cells['binary.bin'][2]!=cells['binary.bin'][3] and cells['binary.bin'][3]!=cells['added.py'][3]
        (base/('ux-'+name+'-node-evidence.json')).write_text(json.dumps(cells,indent=2))
    colors('tree-colors-dark')
    command('Native Light')
    pump(.3)
    colors('tree-colors-light')
    if custom_name:
        command('Native Custom')
        pump(.3)
        colors('tree-colors-custom')
    # A missing deleted path must never become a blank source buffer.
    click_file('deleted.txt')
    before=snapshot('deleted-preview')
    keys(b'\r')
    after=snapshot('deleted-source-refused')
    assert after['activeSplit']==state()['treeSplit'] and len(after['buffers'])==len(before['buffers']) and not (root/'deleted.txt').exists()
    hashes={name:demo.sha(source/name) for name in ['vcs_diff.ts','lib/ui.ts','tests/core.test.ts','tests/package.test.mjs','tests/smoke.py']}
    (base/'ux-summary.json').write_text(json.dumps(dict(sourceHashes=hashes,bundleSha256=demo.sha(package/'vcs_diff.ts'),binarySha256=demo.sha(binary),clipboard='plugin API spy; native SGR selection',wholePatchCalls=after['nativeDiffCalls'],contentCalls=after['nativeContentCalls']),indent=2))
    print('PASS focused native UX:',base)

def footer_click(label):
    snap=snapshot('footer-before')
    pane=next(x for x in snap['splits'] if x['splitId']==state()['treeSplit'])
    scr=screen()
    matches=[(y,line) for y,line in enumerate(scr.display) if label in line[pane['x']:pane['x']+pane['width']]]
    assert len(matches)==1,(label,scr.display)
    y,line=matches[0]
    x=line.index(label,pane['x'])
    keys(f'\x1b[<0;{x+1};{y+1}M\x1b[<0;{x+1};{y+1}m'.encode())
    pump(.1)

def switch_checks():
    open_adapter()
    select_source()
    wait(lambda s:s['source']=='unstaged' and not s['pending'] and not s['switching'])
    click_file('src/alpha.ts')
    command('Native Dirty')
    viewer_click('return 42')
    keys(b'\r')
    original=snapshot('switch-source-open')
    id=original['activeBuffer']
    text=original['sourceText']
    click_file('src/界.txt')
    snap=snapshot('source-to-preview',contains=['Unicode changed'])
    assert snap['activeSplit']==state()['treeSplit'] and snap['panelFocus']=='files' and next(x for x in snap['splits'] if x['splitId']==state()['right'])['bufferId']==state()['viewer']
    assert snap['sourceText']==text
    click_file('src/alpha.ts')
    before=snapshot('switch-identities')
    ids=sorted((x['splitId'],x['bufferId']) for x in before['splits'])
    explorer=before['nativeExplorerCommands'][:]
    def same(snap,patches,source,selected='src/alpha.ts'):
        assert sorted((x['splitId'],x['bufferId']) for x in snap['splits'])==ids
        assert snap['nativeExplorerCommands']==explorer and snap['nativeDiffCalls']==patches and snap['nativeContentCalls']==0
        assert snap['source']==source and snap['sourceText']==text and next(b for b in snap['buffers'] if b['id']==id)['modified']
        if selected:
            assert (next(f for f in state()['diff']['files'] if f['id']==state()['file'])['newPath'])==selected
    footer_click('View:')
    snap=snapshot('view-sbs',contains=['BEFORE','AFTER'])
    same(snap,1,'unstaged')
    assert state()['layout']=='side-by-side'
    command('Native Tree Focus')
    footer_click('View:')
    snap=snapshot('view-unified')
    same(snap,1,'unstaged')
    assert state()['layout']=='unified'
    footer_click('Compare:')
    select_source(1)
    wait(lambda s:s['source']=='staged' and not s['pending'] and not s['switching'])
    snap=snapshot('compare-staged',contains=['return 39','return 41'])
    same(snap,2,'staged')
    footer_click('Compare:')
    select_source(4)
    pump(.1)
    snapshot('branch-base-prompt',contains=['Branch base','@{upstream}'])
    keys(b'\r')
    wait(lambda s:s['source']=='branch-index' and not s['pending'] and not s['switching'])
    snap=snapshot('compare-branch-index',contains=['return 40','return 41'])
    same(snap,3,'branch-index')
    assert state()['revision']=='@{upstream}'
    assert all(f['after'] is None or f['after']['revision']=='INDEX' for f in state()['diff']['files'])
    # Cancel the editable base prompt without changing the current comparison.
    footer_click('Compare:')
    select_source(4)
    pump(.1)
    keys(b'\x1b')
    pump(.2)
    snap=snapshot('branch-base-cancel')
    same(snap,3,'branch-index')
    keys(b'\x1b[A'*4+b'\r')
    wait(lambda s:s['source']=='unstaged' and not s['pending'] and not s['switching'])
    snap=snapshot('branch-to-unstaged',contains=['return 41','return 42'])
    same(snap,4,'unstaged')

    footer_click('Compare:')
    select_source(2)
    pump(.1)
    keys(revision.encode()+b'\r')
    wait(lambda s:s['source']=='commit' and s['revision']==revision and not s['pending'] and not s['switching'])
    snap=snapshot('compare-commit',contains=['return 40'])
    same(snap,5,'commit')
    footer_click('Compare:')
    select_source(3)
    wait(lambda s:s['title'].startswith('History') and not s['pending'])
    snapshot('compare-history-picker',contains=['Initial fixture'])
    keys(b'\r')
    wait(lambda s:s['source']=='commit' and not s['pending'] and not s['switching'])
    snap=snapshot('compare-history')
    same(snap,6,'commit')
    assert sum('log' in o['args'] for o in snap['nativeOperations'])==1
    # Only this disposable fixture is written; its open modified source stays untouched.
    git('add','-u')
    git('commit','-qm','Clean fixture')
    footer_click('Compare:')
    select_source(0)
    wait(lambda s:s['source']=='unstaged' and not s['pending'] and not s['switching'])
    snap=snapshot('compare-empty',contains=['No changes'])
    same(snap,7,'unstaged',None)
    assert state()['file'] is None and state()['diff']['files']==[]
    footer_click('Compare:')
    select_source(2)
    pump(.1)
    keys(b'HEAD\r')
    wait(lambda s:s['source']=='commit' and not s['pending'] and not s['switching'])
    snap=snapshot('compare-empty-recovery')
    same(snap,8,'commit',None)
    assert state()['file'] in [f['id'] for f in state()['diff']['files']]
    close()
    open_adapter(1)
    select_source(0)
    wait(lambda s:s['source']=='unstaged' and not s['pending'] and not s['switching'])
    idle=snapshot('delayed-empty')
    initial_calls=idle['nativeDiffCalls']
    ids2=sorted((x['splitId'],x['bufferId']) for x in idle['splits'])
    footer_click('Compare:')
    select_source(4)
    pump(.1)
    keys(b'\r')
    wait(lambda s:s['pending']=='Loading diff')
    command('VCS Diff Change Comparison')
    busy=snapshot('comparison-busy')
    assert busy['switching']
    wait(lambda s:s['source']=='branch-index' and not s['pending'] and not s['switching'])
    done=snapshot('comparison-busy-done')
    assert done['nativeDiffCalls']==initial_calls+1 and sorted((x['splitId'],x['bufferId']) for x in done['splits'])==ids2
    footer_click('Compare:')
    select_source(4)
    pump(.1)
    keys(b'\r')
    wait(lambda s:s['pending']=='Loading diff')
    close()
    pump(1.4)
    snap=snapshot('switch-cancelled')
    assert not snap['session'] and not any(b['name'].startswith('VCS') for b in snap['buffers'])
    assert snap['deferredOwners']==0
    (base/'switch-summary.json').write_text(json.dumps(dict(ids=ids,layoutPatchCalls=0,comparisonPatches=8,historyCalls=1,builtinContentCalls=0,explorerCommands=explorer,sourceBufferId=id,sourceText=text,bundleSha256=demo.sha(package/'vcs_diff.ts'),binarySha256=demo.sha(binary)),indent=2))
    print('PASS native in-tab comparison/layout switching and source/preview focus:',base)

try:
    p=demo.launch(binary,root/'src/alpha.ts',root,env,s)
    os.close(s)
    pump(1)
    command('Native Mixed Open')
    if switch_only:
        switch_checks()
        sys.exit(0)
    if ux_only:
        ux_checks()
        sys.exit(0)
    command('VCS Diff')
    wait(lambda s:s['title']=='Choose adapter')
    mark('adapter-picker',contains=['Git','Delayed fixture'])
    keys(b'\r')
    mark('picker',contains=['Git','Unstaged','Staged'])
    select_source(0)
    wait(lambda s:not s['pending'] and s['diff'] is not None)
    mark('unstaged',contains=['mixed.txt','│ CODE','B'],absent=['NATIVE_ONLY','BEFORE','AFTER','FILE ','return 42'])
    assert all(b['editing_disabled'] for b in json.loads((base/'snapshot.json').read_text())['buffers'] if b['name'].startswith('VCS'))
    color_evidence('unstaged')
    snap=json.loads((base/'snapshot.json').read_text())
    assert snap['nativeDiffCalls']==1 and snap['nativeContentCalls']==0
    assert 'this context stays complete in Unified but clips in cells' in json.loads((base/'snapshot.json').read_text())['viewerText']
    # Actual native cursor readback for both one-sided rows, not model-only mapping.
    for name,expected in [('Added',{'file':'mixed.txt','side':1,'line':1}),('Deleted',{'file':'mixed.txt','side':0,'line':3})]:
        command('Native '+name+' Row')
        mark(name.lower()+'-unified')
        before=json.loads((base/'snapshot.json').read_text())['sourceAnchor']
        selected=state()['file']
        assert before['side']==expected['side'] and before['line']==expected['line'],(name,before)
        command('Native Layout')
        mark(name.lower()+'-side')
        side=json.loads((base/'snapshot.json').read_text())['cursor']
        assert side==before,(name,before,side)
        assert state()['file']==selected
        command('Native Layout')
        mark(name.lower()+'-roundtrip')
        after=json.loads((base/'snapshot.json').read_text())['sourceAnchor']
        assert after==before,(name,before,side,after)
        assert state()['file']==selected
    command('Native Layout')
    mark('side-by-side',contains=['BEFORE','AFTER','B','…'])
    color_evidence('side-by-side',True)
    # Actual mouse navigation in the own tree; native readback proves file/line mapping.
    click_file('src/alpha.ts')
    mark('tree-click-alpha',contains=['return 41','return 42'])
    snap=json.loads((base/'snapshot.json').read_text())
    assert 'unicode_context' not in snap['viewerText']
    calls=snap['nativeCalls']
    command('Native Layout')
    mark('alpha-unified')
    syntax=json.loads((base/'alpha-unified-colors.json').read_text())
    return_row=next(r for r in syntax if 'return 42' in r['text'])
    start=return_row['text'].index('return 42')
    cells={c[0]:c for c in return_row['cells']}
    assert cells[start][2]!=cells[start+6][2],('Native keyword/number colors',return_row)
    click_file('src/界.txt')
    mark('tree-click-unicode',contains=['Unicode changed'])
    snap=json.loads((base/'snapshot.json').read_text())
    assert 'return 42' not in snap['viewerText']
    assert snap['nativeCalls']==calls
    click_file('zz-focused.ts')
    mark('focused-separated',contains=['focused_first','focused_last'])
    snap=json.loads((base/'snapshot.json').read_text())
    assert 'unchanged_0000' not in snap['viewerText'] and 'unchanged_1000' not in snap['viewerText']
    assert len(snap['viewerText'].splitlines())<30
    assert snap['nativeCalls']==calls
    assert sorted({sid for r in snap['syntaxRegions'] for sid in r['streams']})==[2,3,4,5]
    syntax=json.loads((base/'focused-separated-colors.json').read_text())
    first=next(r for r in syntax if '│ focused_first' in r['text'])
    last=next(r for r in syntax if '│ const focused_last' in r['text'])
    a=first['text'].index('focused_first')
    b=last['text'].index('const focused_last')
    n=last['text'].index('42',b)
    fc={c[0]:c for c in first['cells']}
    lc={c[0]:c for c in last['cells']}
    assert lc[b][2]!=lc[n][2] and fc[a][2]!=lc[b][2],('Lexical state must not cross omitted comment terminator',first,last)
    click_file('mixed.txt')
    mark('anchor-start')
    before=json.loads((base/'snapshot.json').read_text())['cursor']
    command('Native Layout')
    mark('anchor-preserved')
    after=json.loads((base/'snapshot.json').read_text())['cursor']
    assert before==after
    command('Native Layout')
    mark('anchor-roundtrip')
    assert before==json.loads((base/'snapshot.json').read_text())['cursor']
    command('Native Mixed')
    mark('mixed-markers',contains=['B'])
    assert not json.loads((base/'snapshot.json').read_text())['markedBuffers']
    command('Native Source')
    mark('static-markers',contains=['answerNow'])
    assert not json.loads((base/'snapshot.json').read_text())['markedBuffers']
    snap=json.loads((base/'snapshot.json').read_text())
    assert not any(str(h).startswith('vcs_diff') for h in snap['mouseHandlers'])
    right=next(x for x in snap['splits'] if x['splitId']==state()['right'])
    col=right['x']+1
    row=right['y']+2
    keys(f'\x1b[<0;{col};{row}M\x1b[<0;{col};{row}m'.encode())
    mark('normal-folding',contains=['...'],absent=['return 42'])
    fold=json.loads((base/'snapshot.json').read_text())
    assert len(fold['buffers'])==len(snap['buffers'])
    keys(f'\x1b[<0;{col};{row}M\x1b[<0;{col};{row}m'.encode())
    mark('normal-unfolding',contains=['return 42'])
    command('Native Foreign')
    pump(.2)
    mark('foreign-window')
    assert not json.loads((base/'snapshot.json').read_text())['session']
    assert not any(b['name'].startswith('VCS') for b in json.loads((base/'snapshot.json').read_text())['buffers'])
    command('Native Return')
    pump(.2)
    close()
    mark('owner-return-cleanup',contains=['NATIVE_ONLY'])
    snap=json.loads((base/'snapshot.json').read_text())
    assert not any(b['name'].startswith('VCS') for b in snap['buffers'])
    assert len(snap['splits'])==1
    open_adapter()
    select_source(1)
    wait(lambda s:not s['pending'] and s['diff'] is not None)
    mark('staged',contains=['added.py','binary.bin','renamed.md','deleted.txt'])
    click_file('src/alpha.ts')
    command('Native Light')
    pump(.5)
    mark('light-theme')
    color_evidence('light-theme')
    command('Native Layout')
    mark('light-side')
    color_evidence('light-side',True)
    if custom_name:
        command('Native Custom')
        pump(.3)
        mark('custom-side')
        color_evidence('custom-side',True)
        command('Native Layout')
        mark('custom-unified')
        color_evidence('custom-unified')
        command('Native Layout')
    calls=json.loads((base/'snapshot.json').read_text())['nativeCalls']
    import fcntl,termios,struct
    fcntl.ioctl(m,termios.TIOCSWINSZ,struct.pack('HHHH',18,65,0,0))
    os.kill(p.pid,signal.SIGWINCH)
    record('resize',rows=18,columns=65)
    pump(.3)
    mark('resize')
    assert json.loads((base/'snapshot.json').read_text())['nativeCalls']==calls
    fcntl.ioctl(m,termios.TIOCSWINSZ,struct.pack('HHHH',36,130,0,0))
    os.kill(p.pid,signal.SIGWINCH)
    record('resize',rows=36,columns=130)
    pump(.2)
    close()
    open_adapter()
    select_source(2)
    pump(.2)
    mark('commit-input',contains=['Commit revision'])
    keys(revision.encode()+b'\r')
    wait(lambda s:not s['pending'] and s['diff'] is not None)
    mark('commit-root',contains=['│ CODE'])
    close()
    open_adapter()
    select_source(3)
    wait(lambda s:s['title'].startswith('History'))
    mark('history',contains=['Initial fixture'])
    keys(b'\r')
    wait(lambda s:not s['pending'] and s['diff'] is not None)
    mark('history-diff',contains=['│ CODE'])
    close()
    open_adapter(1,blame=True)
    wait(lambda s:s['pending']=='Loading blame')
    mark('blame-loading',contains=['Loading blame'])
    pump(.22)
    mark('blame-loading-next')
    wait(lambda s:not s['pending'])
    mark('blame-stop')
    close()
    open_adapter(blame=True)
    wait(lambda s:not s['pending'])
    mark('blame',contains=['Demo Author','Uncommitted'])
    keys(b'// unsaved',.3)
    mark('dirty-blame-cleared',absent=['Demo Author'])
    close()
    # States clip uses a synthetic delayed transport, never labelled live Arc.
    open_adapter(1)
    select_source(3)
    wait(lambda s:s['pending']=='Loading history')
    mark('history-loading',contains=['Loading history'])
    pump(.22)
    mark('history-loading-next')
    wait(lambda s:not s['pending'])
    mark('history-stop')
    idle=json.loads((base/'snapshot.json').read_text())
    pump(.25)
    mark('history-idle-stop')
    stopped=json.loads((base/'snapshot.json').read_text())
    assert idle['timer'] is None and stopped['timer'] is None and idle['phase']==stopped['phase']
    close()
    open_adapter(1)
    select_source(0)
    wait(lambda s:bool(s['pending']))
    mark('tree-viewer-loading',contains=['Loading'])
    pump(.22)
    mark('tree-viewer-loading-next')
    close()
    pump(.25)
    mark('cancel-ui-cleanup')
    assert not json.loads((base/'snapshot.json').read_text())['session']
    pump(1.3)
    open_adapter(2)
    select_source(0)
    wait(lambda s:not s['pending'] and s['diff'] is not None)
    mark('empty',contains=['No changes'])
    close()
    open_adapter(3)
    select_source(0)
    wait(lambda s:not s['pending'])
    mark('parser-error',contains=['VCS Diff'])
    close()
    # Fresh config edit takes effect without rebuilding bundle.
    config.write_text('({adapters:[load("./presets/git.js")]})')
    command('VCS Diff')
    wait(lambda s:'Diff source' in s['title'])
    mark('config-reloaded')
    close()
    hang_pids=base/'hung-pids.json'
    hang_code=(
        'import os,sys,time,signal,subprocess,json;'
        ' signal.signal(signal.SIGTERM,signal.SIG_IGN);'
        ' child=subprocess.Popen([sys.executable,"-c","import signal,time;'
        'signal.signal(signal.SIGTERM,signal.SIG_IGN);'
        'time.sleep(120)"]);'
        ' open(sys.argv[1],"w").write(json.dumps([os.getpid(),child.pid]));'
        ' time.sleep(120)'
    )
    config.write_text("({adapters:[{name:'Synthetic bounded hung child',capabilities:{sources:['unstaged'],history:false,content:false,blame:false},diff:()=>({command:'python3',args:"+json.dumps(['-c',hang_code,str(hang_pids)])+",parse:JSON.parse})}]})")
    command('VCS Diff')
    wait(lambda s:'Diff source' in s['title'])
    mark('limits-start')
    select_source(0)
    wait(lambda s:bool(s['pending']))
    mark('timeout-loading')
    wait(lambda s:not s['pending'],seconds=18)
    mark('timeout-ui-stop',contains=['timed out'])
    close()
    pump(1.5)
    hung=json.loads(hang_pids.read_text())
    assert all(pid not in live_children() for pid in hung),(hung,live_children())
    mark('bounded-child-exit')
    assert not any(r['exists'] for r in json.loads((base/'snapshot.json').read_text())['staging'])
    config.write_text('({adapters:[load("./presets/git.js")]})')
    command('VCS Diff')
    wait(lambda s:'Diff source' in s['title'])
    select_source(0)
    wait(lambda s:not s['pending'] and s['diff'] is not None)
    mark('timeout-reopen-success',contains=['mixed.txt','B'])
    close()
    # Escape releases UI immediately, but lock remains until the owned timeout group exits.
    hang_pids.unlink()
    config.write_text("({adapters:[{name:'Synthetic cancel bounded child',capabilities:{sources:['unstaged'],history:false,content:false,blame:false},diff:()=>({command:'python3',args:"+json.dumps(['-c',hang_code,str(hang_pids)])+",parse:JSON.parse})}]})")
    command('VCS Diff')
    wait(lambda s:'Diff source' in s['title'])
    select_source(0)
    wait(lambda s:bool(s['pending']))
    pump(.3)
    keys(b'\x1b',.2)
    mark('escape-immediate')
    assert not json.loads((base/'snapshot.json').read_text())['session']
    hung=json.loads(hang_pids.read_text())
    assert any(pid in live_children() for pid in hung)
    config.write_text('({adapters:[load("./presets/git.js")]})')
    command('VCS Diff')
    wait(lambda s:'Diff source' in s['title'])
    select_source(0)
    wait(lambda s:not s['pending'])
    mark('bounded-busy-lock',contains=['Previous adapter process still running'])
    close()
    pump(16.5)
    assert all(pid not in live_children() for pid in hung)
    command('VCS Diff')
    wait(lambda s:'Diff source' in s['title'])
    select_source(0)
    wait(lambda s:not s['pending'] and s['diff'] is not None)
    mark('cancel-reopen-success',contains=['mixed.txt','B'])
    assert not any(r['exists'] for r in json.loads((base/'snapshot.json').read_text())['staging'])
    close()
    config.write_text((
        '({adapters:[{name:\'Synthetic output quota\',capabilities:{sources:[\'unstaged\'],history:false,content:false,blame:false},diff:()=>({command:\'python3\',args:[\'-c\',"import sys,time;'
        "sys.stdout.write('x'*8388608);"
        'sys.stdout.flush();'
        'time.sleep(1)"],parse:JSON.parse})}]})'
    ))
    command('VCS Diff')
    wait(lambda s:'Diff source' in s['title'])
    select_source(0)
    wait(lambda s:not s['pending'])
    mark('output-quota-ui-stop',contains=['output limit exceeded'])
    close()
    pump(1.3)
    config.write_text((
        "({adapters:[{...load('./presets/git.js'),name:'Synthetic content failure',diff:p=>{const op=load('./presets/git.js').diff(p);"
        'return {...op,parse:text=>{const d=op.parse(text);'
        'for(const f of d.files)for(const h of f.hunks)delete h.lines;'
        'return d;'
        '}};'
        "},content:()=>({command:'python3',args:['-c','raise SystemExit(7)'],parse:text=>({text})})}]})"
    ))
    command('VCS Diff')
    wait(lambda s:'Diff source' in s['title'])
    select_source(0)
    wait(lambda s:not s['pending'])
    pump(.5)
    mark('content-error',contains=['VCS Diff','NATIVE_ONLY'])
    assert 'Adapter failed (7)' in (base/'error.txt').read_text()
    assert not json.loads((base/'snapshot.json').read_text())['session']
    assert len(json.loads((base/'snapshot.json').read_text())['splits'])==1
    close()
    config.write_text('({')
    command('VCS Diff')
    pump(.2)
    mark('syntax-error',contains=['VCS Diff'])
    assert not json.loads((base/'snapshot.json').read_text())['session']
    config.write_text('({adapters:[load("./presets/git.js")]})')
    command('VCS Diff')
    wait(lambda s:'Diff source' in s['title'])
    select_source(0)
    wait(lambda s:not s['pending'] and s['diff'] is not None)
    # Resize with tree focus retains the actual viewer row; hidden viewer never replaces source.
    import fcntl,termios,struct
    def resize(rows,cols):
        fcntl.ioctl(m,termios.TIOCSWINSZ,struct.pack('HHHH',rows,cols,0,0))
        os.kill(p.pid,signal.SIGWINCH)
        record('resize',rows=rows,columns=cols)
        pump(.15)
    command('Native Added Row')
    keys(b'\x1b[B')
    mark('resize-viewer-anchor')
    viewer=json.loads((base/'snapshot.json').read_text())['sourceAnchor']
    command('Native Tree Focus')
    mark('resize-tree-before')
    before=json.loads((base/'snapshot.json').read_text())
    resize(30,100)
    mark('resize-tree-after')
    after=json.loads((base/'snapshot.json').read_text())
    assert (after['activeSplit'],after['activeBuffer'],after['nativeCalls'])==(before['activeSplit'],before['activeBuffer'],before['nativeCalls'])
    command('Native Viewer')
    mark('resize-tree-readback')
    assert json.loads((base/'snapshot.json').read_text())['sourceAnchor']==viewer
    command('Native Source')
    mark('resize-source-before')
    before=json.loads((base/'snapshot.json').read_text())
    resize(36,130)
    mark('resize-source-after')
    after=json.loads((base/'snapshot.json').read_text())
    assert (after['activeSplit'],after['activeBuffer'],after['pos'],after['nativeCalls'])==(before['activeSplit'],before['activeBuffer'],before['pos'],before['nativeCalls'])
    assert next(x for x in after['splits'] if x['splitId']==state()['right'])['bufferId']==before['activeBuffer']
    command('Native Viewer')
    mark('resize-source-readback')
    assert json.loads((base/'snapshot.json').read_text())['sourceAnchor']==viewer
    close()
    # Product normalization from all four native initial states; setup commands are fixture-only.
    explorer_cases=[]
    for side in ['left','right']:
        command('Native Snapshot')
        snap=json.loads((base/'snapshot.json').read_text())
        if snap['explorerSide']!=side:
            command('Native Fixture Move Explorer')
        for shown in [True,False]:
            command('Native Fixture Show Explorer' if shown else 'Native Fixture Hide Explorer')
            name='explorer-'+side+('-shown' if shown else '-hidden')
            mark(name+'-initial',contains=['NATIVE_ONLY'] if shown else [],absent=[] if shown else ['NATIVE_ONLY'])
            command('VCS Diff')
            wait(lambda s:'Diff source' in s['title'])
            select_source(0)
            wait(lambda s:not s['pending'] and s['diff'] is not None)
            mark(name+'-during',contains=['Changed files','│ CODE'],absent=['NATIVE_ONLY'])
            snap=json.loads((base/'snapshot.json').read_text())
            assert snap['explorerSide']==side and len(snap['splits'])==2
            tree=next(x for x in snap['splits'] if x['splitId']==state()['treeSplit'])
            viewer=next(x for x in snap['splits'] if x['splitId']==state()['right'])
            assert (tree['x']<viewer['x'])==(side=='left')
            command('Native Viewer')
            keys(b'\x1b',.3)
            mark(name+'-after',contains=['NATIVE_ONLY'],absent=['Changed files','│ CODE'])
            snap=json.loads((base/'snapshot.json').read_text())
            assert snap['explorerSide']==side and not snap['session'] and snap['deferredOwners']==0 and len(snap['splits'])==1
            assert not any(b['name'].startswith('VCS') for b in snap['buffers'])
            explorer_cases.append(dict(side=side,initialShown=shown,duringNativeShown=False,customTrees=1,afterShown=True,afterEditorBuffer=snap['activeBuffer']))
    (base/'native-explorer-summary.json').write_text(json.dumps(explorer_cases,indent=2)+'\n')
    print('PASS native UI + GNU bounded child/descendant exit and reopen:',base)
finally:
    remaining=live_children()
    demo.stop_process(p)
    for pid in live_children():
        try:
            os.kill(pid,signal.SIGTERM)
        except ProcessLookupError:
            pass
    time.sleep(.1)
    for pid in live_children():
        try:
            os.kill(pid,signal.SIGKILL)
        except ProcessLookupError:
            pass
    time.sleep(.1)
    (base/'process-cleanup.json').write_text(json.dumps({'known':list(known),'remaining_before_fixture_cleanup':remaining,'live_after_fixture_cleanup':live_children()}))
    assert not live_children()
    os.close(m)
    (base/'terminal.ansi').write_bytes(data)
    (base/'recording.jsonl').write_text(''.join(json.dumps(r)+'\n' for r in recording))
    (base/'proofs.json').write_text(json.dumps(proofs,indent=2)+'\n')
    print('Evidence:',base)
if capture_only:
    print('PASS capture-only; no encoding/publication:',base)
    sys.exit(0)
# Encode separate bounded clips from the same recording; package-specific coverage stays here.

source_files=['packages/vcs-diff/vcs_diff.ts',*[f'packages/vcs-diff/lib/{n}.ts' for n in ['config','model','run','ui']],*[f'packages/vcs-diff/presets/{n}.js' for n in ['git','arc','patch']],'packages/vcs-diff/scripts/build-package.mjs','packages/vcs-diff/tests/smoke.py','packages/vcs-diff/tests/core.test.ts','packages/vcs-diff/tests/package.test.mjs','packages/_shared/runtime_brand.ts','packages/_shared/runtime_icons.ts','packages/_shared/native_demo.py']
hashes={name:demo.sha(repo/name) for name in source_files}
clips=[('main','adapter-picker','dirty-blame-cleared'),('states','history-loading','config-reloaded'),('limits','limits-start','timeout-reopen-success'),('cancel','escape-immediate','syntax-error')]
# Presentation freezes only: do not change pumps, assertions or timeout fixtures.
DEMO_HOLD_PHASES = ('adapter-picker','picker','unstaged',
                'side-by-side','tree-click-alpha','alpha-unified','tree-click-unicode','focused-separated','light-side','custom-side','custom-unified',
                'staged','light-theme','resize',
                'blame','dirty-blame-cleared','history-stop','tree-viewer-loading','cancel-ui-cleanup',
                'empty','parser-error','config-reloaded','timeout-ui-stop','bounded-child-exit',
                'timeout-reopen-success','escape-immediate','bounded-busy-lock','cancel-reopen-success',
                'output-quota-ui-stop','content-error','syntax-error')
results={}
for name,start,end in clips:
                dest=base/name
                provenance=demo.clip_recording(base,dest,start,end)
                names=[p['name'] for p in proofs]
                selected_proofs=proofs[names.index(start):names.index(end)+1]
                coverage=[p['name'] for p in selected_proofs]
                assertions={p['name']:dict(timer=p['snapshot'].get('timer'),phase=p['snapshot'].get('phase'),cursor=p['snapshot'].get('cursor')) for p in selected_proofs}
                result=demo.encode_recording(dest,'Actual Fresh PTY; temporary real Git fixture. Delayed/error/empty adapters are synthetic JS-expression fixtures, NOT live Arc.',hashes,assertions,hold_phases=DEMO_HOLD_PHASES)
                result.update(recording_origin=provenance,coverage=coverage,native_bundle=dict(source_sha256=demo.sha(package/'vcs_diff.ts'),copy_sha256=demo.sha(plugins/'vcs_diff.ts'),instrumented=True),binary_sha256=demo.sha(binary),scope_gaps=['Live Arc staged/unstaged writes not authorized; readonly .arcignore checks are separate.','Fresh handle.kill may return false: Escape stops UI immediately; GNU timeout bounds actual child/descendant exit to 15s + 1s kill grace. No hard disk/stderr quota claimed.'],source_markers='Static only; no VCS mouse handler or preview. Normal native folding asserted.')
                (dest/'demo-manifest.json').write_text(json.dumps(result,indent=2)+'\n')
                results[name]=result
if publish:
                block='\n[![VCS Diff in Fresh](assets/demo.gif)](assets/demo.mp4)\n'
                demo.publish(base/'main',source/'README.md',original,repo,source_files,readme_block=block)
                (source/'assets/states').mkdir(exist_ok=True)
                demo.publish(base/'states',source/'README.md',demo.readme_snapshot(source/'README.md'),repo,source_files,asset_dir=source/'assets/states',readme_block=block)
                (source/'assets/limits').mkdir(exist_ok=True)
                demo.publish(base/'limits',source/'README.md',demo.readme_snapshot(source/'README.md'),repo,source_files,asset_dir=source/'assets/limits',readme_block=block)
                (source/'assets/cancel').mkdir(exist_ok=True)
                demo.publish(base/'cancel',source/'README.md',demo.readme_snapshot(source/'README.md'),repo,source_files,asset_dir=source/'assets/cancel',readme_block=block)
                (source/'assets/provenance.json').write_text(json.dumps(results,indent=2)+'\n')
                # Portable raw recording and readback evidence make the native assertions independently inspectable.
                for name in ['terminal.ansi','recording.jsonl','process-cleanup.json','native-explorer-summary.json']:
                    (source/'assets'/name).write_bytes((base/name).read_bytes())
                portable=[]
                for p in proofs:
                                snap=p['snapshot']
                                snap.pop('stat',None)
                                for r in snap.get('staging',[]):
                                    r['path']='<owned scratch output>'
                                for w in snap.get('windows',[]):
                                                if w.get('root','').startswith(str(root)):
                                                    w['root']='<temporary Git fixture>'+w['root'][len(str(root)):]
                                for b in snap['buffers']:
                                                if b['path'].startswith(str(root)):
                                                    b['path']='<temporary Git fixture>'+b['path'][len(str(root)):]
                                portable.append(p)
                (source/'assets/ux-evidence.json').write_text(json.dumps(portable,indent=2)+'\n')
print('Video full decode PASS:',base)
