// Exercise the actual Windows WebView2 and stdio executables on an isolated runner.
import { strict as assert } from 'node:assert'
import { spawn, execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, readFileSync, writeFileSync, mkdirSync, readdirSync } from 'node:fs'
import { createServer } from 'node:net'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { setTimeout as delay } from 'node:timers/promises'

const [, , python, root, binary, evidence] = process.argv
assert.equal(process.platform, 'win32')
assert.equal(process.env.GITHUB_ACTIONS, 'true', 'Run in a disposable Windows runner')
assert.equal(typeof WebSocket, 'function', 'Node 22 or later is required')
assert(existsSync(join(root, 'first.png')) && !existsSync(join(root, 'library.sqlite3')))
const guiPath = join(binary, 'mob-deep.exe')
const mcpPath = join(binary, 'mob-deep-mcp.exe')
const downloadPath = join(root, 'downloads')
mkdirSync(downloadPath)
const env = { MOB_DEEP_LIBRARY_DIR:root }
for (const k of ['SystemRoot','WINDIR','TEMP','TMP','USERPROFILE','APPDATA','LOCALAPPDATA','SystemDrive',
                'USERDOMAIN','USERNAME','HOMEDRIVE','HOMEPATH','ProgramData','PATH','ProgramFiles','ProgramFiles(x86)',
                'CommonProgramFiles','CommonProgramFiles(x86)','PROCESSOR_ARCHITECTURE','NUMBER_OF_PROCESSORS']) {
  if (process.env[k]) env[k]=process.env[k]
}
const results={checks:[],screenshots:[],dialogs:[],webviews:[],exceptions:[]}
const pass=what=>{results.checks.push(what);console.log('PASS',what)}
const writeReport=()=>writeFileSync(join(evidence,'journey.json'),JSON.stringify(results,null,2))
const timeout=async (promise, label, ms=15000)=>{
  let timer
  try {
    return await Promise.race([promise,new Promise((_,reject)=>{
      timer=setTimeout(()=>reject(Error('Timeout: '+label)),ms)
    })])
  } finally {clearTimeout(timer)}
}
async function until(fn,label,ms=18000) {
  const end=Date.now()+ms
  while(Date.now()<end) {
    const value=await fn()
    if(value)return value
    await delay(120)
  }
  throw Error('Timed out waiting for '+label)
}
let gui,socket,mcp,request=0,call,expectedDialog
let launches=0
const evaluate=async expression=>{
  const p=await call('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true,userGesture:true})
  if(p.exceptionDetails) throw Error(p.exceptionDetails.exception?.description||p.exceptionDetails.text)
  return p.result.value
}
const waitExpr=(expr,ms)=>until(()=>evaluate('Boolean('+expr+')'),expr,ms)
const js=JSON.stringify
const el=s=>'document.querySelector('+js(s)+')'
async function click(selector) {
  const q=el(selector)
  await waitExpr(q+' && !'+q+'.disabled')
  const pos=await evaluate('(()=>{const x='+q+';x.scrollIntoView({block:"center",inline:"nearest",behavior:"instant"});const b=x.getBoundingClientRect();const p={x:b.x+b.width/2,y:b.y+b.height/2};return x.contains(document.elementFromPoint(p.x,p.y))?p:null})()')
  assert(pos,'Obscured control '+selector)
  for(const type of ['mousePressed','mouseReleased'])await call('Input.dispatchMouseEvent',
    {type,button:'left',buttons:type==='mousePressed'?1:0,clickCount:1,...pos})
}
async function set(selector,value) {
  await evaluate('(()=>{const x='+el(selector)+';x.value='+js(value)+';x.dispatchEvent(new Event("input",{bubbles:true}));x.dispatchEvent(new Event("change",{bubbles:true}));return x.value})()').then(v=>assert.equal(v,value))
}
async function upload(selector,files) {
  const {root:doc}=await call('DOM.getDocument')
  const {nodeId}=await call('DOM.querySelector',{nodeId:doc.nodeId,selector})
  assert(nodeId,'Missing file input '+selector)
  await call('DOM.setFileInputFiles',{nodeId,files})
}
async function screenshot(name) {
  const shot=await call('Page.captureScreenshot',{format:'png',fromSurface:true})
  const b=Buffer.from(shot.data,'base64')
  assert(b.length>5000 && b.readUInt32BE(0)===0x89504e47,'Empty screenshot')
  writeFileSync(join(evidence,name+'.png'),b)
  results.screenshots.push([name,b.readUInt32BE(16),b.readUInt32BE(20),b.length])
}
async function launch() {
  const reserved=createServer()
  reserved.listen(0,'127.0.0.1')
  await once(reserved,'listening')
  const port=reserved.address().port
  await new Promise(ok=>reserved.close(ok))
  const profile=join(root,'webview-'+(++launches))
  gui=spawn(guiPath,[],{cwd:binary,windowsHide:false,stdio:['ignore','ignore','inherit'],env:{...env,
    WEBVIEW2_USER_DATA_FOLDER:profile,
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:'--remote-debugging-address=127.0.0.1 --remote-debugging-port='+port+' --no-first-run'}})
  await once(gui,'spawn')
  let last
  function observe(state) {
    state=JSON.stringify({state,profile:existsSync(profile),database:existsSync(join(root,'library.sqlite3'))})
    if(state!==last){console.log('WebView2 discovery',state);last=state}
  }
  const page=await until(async()=>{
    if(gui.exitCode!==null)throw Error('Desktop exited at startup '+gui.exitCode)
    try{
      const res=await fetch('http://127.0.0.1:'+port+'/json/list',{signal:AbortSignal.timeout(1200)})
      if(!res.ok){observe(res.status);return null}
      const targets=await res.json()
      observe(targets.map(x=>[x.type,x.url?.split(/[?#]/)[0]?.slice(0,100)]))
      return targets.find(x=>['page','webview'].includes(x.type) && /^(https?:\/\/tauri\.localhost|tauri:\/\/localhost)(\/|$)/.test(x.url))
    }catch(e){observe(e.cause?.code||e.message);return null}
  },'local packaged page on WebView2',30000)
  const ws=new URL(page.webSocketDebuggerUrl)
  assert.equal(ws.protocol,'ws:')
  assert(['127.0.0.1','localhost'].includes(ws.hostname)&& Number(ws.port)===port)
  ws.hostname='127.0.0.1'
  socket=new WebSocket(ws)
  const pending=new Map()
  call=(method,params={})=>{
    const id=++request
    return timeout(new Promise((ok,fail)=>{
      pending.set(id,{ok,fail})
      socket.send(JSON.stringify({id,method,params}))
    }),method).finally(()=>pending.delete(id))
  }
  socket.onmessage=event=>{
    const msg=JSON.parse(event.data)
    if(msg.method==='Page.javascriptDialogOpening'){
      const match=msg.params.type==='confirm' && expectedDialog && msg.params.message.startsWith(expectedDialog)
      results.dialogs.push(match?expectedDialog:'unexpected')
      expectedDialog=null
      call('Page.handleJavaScriptDialog',{accept:Boolean(match)}).catch(e=>results.exceptions.push(e.message))
    }
    if(msg.method==='Runtime.exceptionThrown')results.exceptions.push(msg.params.exceptionDetails.text)
    const p=pending.get(msg.id)
    if(p)msg.error?p.fail(Error(msg.error.message)):p.ok(msg.result)
  }
  await timeout(once(socket,'open'),'WebView2 websocket')
  await call('Page.enable')
  await call('Runtime.enable')
  await call('Emulation.setDeviceMetricsOverride',{width:1360,height:900,deviceScaleFactor:1,mobile:false})
  try {await call('Browser.setDownloadBehavior',{behavior:'allow',downloadPath})}
  catch {await call('Page.setDownloadBehavior',{behavior:'allow',downloadPath})}
  await waitExpr('document.getElementById("status")?.textContent.includes("Local database · ready")',90000)
  assert.equal(await evaluate('document.title'),'Mob-Deep Desktop • Pattern library')
  assert.equal(await evaluate('typeof window.__TAURI__?.core?.invoke'),'function')
  assert(existsSync(join(root,'library.sqlite3')) && existsSync(profile),'Missing isolated library or WebView2 folder')
  results.webviews.push({url:page.url,version:await evaluate('navigator.userAgent')})
  pass('Packaged WebView2 and SQLite opened #'+launches)
}
async function closeGui() {
  if(socket){socket.close();socket=null}
  if(!gui)return
  if(gui.exitCode===null){
    const done=once(gui,'exit')
    execFileSync(python,['-I',resolve('windows_check.py'),'close',String(gui.pid)],
      {env,timeout:10000,windowsHide:true})
    await timeout(done,'normal desktop exit')
  }
  assert.equal(gui.exitCode,0,'Unexpected desktop exit')
  gui=null
}

let replies,rpcId=0
const send=data=>mcp.stdin.write(JSON.stringify({jsonrpc:'2.0',...data})+'\n')
async function rpc(method,params={}) {
  const id=++rpcId
  send({id,method,params})
  const {value,done}=await timeout(replies.next(),method)
  assert(!done,'Server closed during '+method)
  const result=JSON.parse(value)
  assert.equal(result.id,id)
  assert.equal(result.jsonrpc,'2.0')
  assert(!result.error,method+' returned a JSON-RPC error')
  return result.result
}
async function tool(name,args,allowed=true) {
  const r=await rpc('tools/call',{name:'mob_deep_'+name,arguments:args})
  assert.equal(Boolean(r.isError),!allowed,name+' unexpected availability')
  if(!allowed){
    assert.equal(r.content.length,1)
    assert.equal(r.content[0].type,'text')
    assert(!/Quietfixture|Personal note|Private collection/.test(r.content[0].text))
    return
  }
  assert(!/Personal note|Private collection/.test(r.content[0].text),'Personal metadata leaked')
  return {body:JSON.parse(r.content[0].text),image:r.content[1]}
}
async function startReader() {
  mcp=spawn(mcpPath,[],{cwd:binary,env,windowsHide:true,stdio:['pipe','pipe','inherit']})
  replies=createInterface({input:mcp.stdout,crlfDelay:Infinity})[Symbol.asyncIterator]()
  await once(mcp,'spawn')
  const hello=await rpc('initialize',{protocolVersion:'2025-11-25',capabilities:{},clientInfo:{name:'mobdeep-check',version:'1'}})
  assert.equal(hello.protocolVersion,'2025-11-25')
  send({method:'notifications/initialized'})
  const {tools}=await rpc('tools/list')
  assert.deepEqual(tools.map(t=>t.name).sort(),['mob_deep_boards','mob_deep_search','mob_deep_view'])
  assert(tools.every(t=>t.annotations.readOnlyHint))
}
async function closeReader(){
  const stop=once(mcp,'exit')
  mcp.stdin.end()
  const [code]=await timeout(stop,'MCP EOF')
  assert.equal(code,0)
  mcp=null
}
const custom=async()=> (await tool('search',{query:'Quietfixture'})).body.items
function png(image){
  assert.equal(image?.type,'image')
  assert.equal(image.mimeType,'image/png')
  const data=Buffer.from(image.data,'base64')
  assert(data.readUInt32BE(0)===0x89504e47 && data.length>64)
  return data
}
const closeModal=async()=>{
  await click('#modal .dhead [data-act="close"]')
  await waitExpr('!document.querySelector("#modal").open')
}
async function expectDownload(pattern){
  return await until(()=>{
    const name=readdirSync(downloadPath).find(n=>pattern.test(n))
    if(!name)return false
    const path=join(downloadPath,name)
    try{if(readFileSync(path).length>24)return path}catch{}
  },'download '+pattern)
}
async function browserScenario() {
  await launch()
  assert.equal(await evaluate('document.querySelectorAll("#grid article").length'),36)
  await waitExpr('[...document.querySelectorAll("#grid img")].every(x=>x.complete && x.naturalWidth>0)')
  await screenshot('01-library')
  await set('#q','onboarding')
  await click('#tabs [data-id="flow"]')
  assert.equal(await evaluate('document.querySelectorAll("#grid article").length'),2)
  await click('#grid .cover[data-id="trek"]')
  await click('#frame [data-id="trek_1"]')
  await waitExpr('document.querySelector("#frame img")?.alt==="Set your pace"')
  await screenshot('02-flow')
  await closeModal()
  for(const id of ['trek','team'])await click('#grid [data-act="compare"][data-id="'+id+'"]')
  await click('#tray [data-act="showCompare"]')
  assert.equal(await evaluate('document.querySelectorAll(".compare article").length'),2)
  await closeModal()
  await click('#tray [data-act="clear"]')
  pass('Catalog images, search, four-step flow and two-item comparison')
  await startReader()
  const all=(await tool('search',{query:'',limit:50})).body.items
  assert.equal(all.length,36)
  assert.equal((await tool('boards',{})).body.length,2)
  assert.equal((await tool('search',{query:'iOS checkout',kind:'flow'})).body.items[0].id,'shop')
  const builtIn=await tool('view',{id:'trek',step:2})
  assert.equal(builtIn.body.frame,'Set your pace')
  png(builtIn.image)
  await tool('view',{id:'trek',step:99},false)
  await tool('search',{query:'',limit:0},false)
  pass('MCP handshake, scoped search, board list, step preview and invalid arguments')
  await click('header [data-act="import"]')
  await upload('#images',[join(root,'first.png'),join(root,'second.png')])
  await waitExpr('document.querySelectorAll("#order .listrow").length===2')
  await click('#order [data-act="down"]')
  await set('#add [name="title"]','Quietfixture')
  await set('#add [name="tags"]','synthetic, onboarding')
  await set('#add [name="source"]','Synthetic test')
  await set('#add [name="rights"]','Owned')
  await click('#add input[type="checkbox"]')
  await click('#add button.primary')
  await waitExpr('!document.querySelector("#modal").open && document.querySelector("#heading").textContent==="My imports"')
  const id=await evaluate('document.querySelector("#grid .cover").dataset.id')
  assert.match(id,/^u[0-9a-f]{36}$/)
  const openItem=async()=>await click('#grid .cover[data-id="'+id+'"]')
  await openItem()
  await waitExpr('document.querySelector("#frame img")?.alt==="second" && document.querySelector("#frame img").naturalWidth>0')
  await click('#modal [data-act="save"]')
  await waitExpr('document.querySelector("#modal [data-act=save]").textContent.includes("Saved")')
  await click('#modal [data-act="new"]')
  await set('#boardForm [name="name"]','Private collection')
  await click('#boardForm button.primary')
  await waitExpr('document.querySelector("#noteForm")')
  await set('#noteForm textarea','Personal note')
  await click('#noteForm button')
  await waitExpr('document.querySelector("#noteStatus").textContent==="Note saved"')
  assert.equal((await custom()).length,0)
  await tool('view',{id},false)
  pass('Two real PNGs imported and reordered, private bookmark, board and note saved')
  async function share(on) {
    assert.equal(await evaluate('document.querySelector("#share").checked'),!on)
    await click('#share')
    await waitExpr('!document.querySelector("#share").disabled && document.querySelector("#share").checked==='+on)
    await until(async()=> (await custom()).length===Number(on),'MCP visibility '+on)
  }
  await share(true)
  const first=await tool('view',{id,step:1}),second=await tool('view',{id,step:2})
  assert.equal(first.body.frame,'second')
  assert.equal(second.body.frame,'first')
  const a=png(first.image),b=png(second.image)
  assert(!a.equals(b))
  assert.equal(a.readUInt32BE(16),160)
  assert.equal(b.readUInt32BE(16),96)
  assert.equal((await tool('boards',{})).body.length,2)
  pass('Explicit sharing, ordered native image previews and private metadata exclusion')
  await share(false)
  await tool('view',{id},false)
  await closeReader()
  await startReader()
  await tool('view',{id},false)
  pass('Revocation held in running and restarted readers')
  await closeModal()
  await closeGui()
  await launch()
  await click('#nav [data-id="saved"]')
  await openItem()
  assert.equal(await evaluate('document.querySelector("#noteForm textarea").value'),'Personal note')
  assert(await evaluate('[...document.querySelectorAll("#modal fieldset label")].some(x=>x.textContent.includes("Private collection")&&x.querySelector("input").checked)'))
  assert.equal(await evaluate('document.querySelector("#share").checked'),false)
  await screenshot('03-reopened')
  pass('Desktop restart with fresh WebView2 profile retained SQLite bookmark, note, board and revocation')
  await share(true)
  await click('#modal [data-act="png"]')
  const file=await expectDownload(/\.png$/i)
  assert.equal(readFileSync(file).readUInt32BE(0),0x89504e47)
  await closeModal()
  await click('#side [data-act="export"]')
  await click('#exportForm button.primary')
  const exported=JSON.parse(readFileSync(await expectDownload(/^Mob-Deep-Codex.*\.json$/i),'utf8'))
  assert.equal(exported.items.length,1)
  assert.equal(exported.items[0].id,id)
  assert.deepEqual(exported.notes,{})
  assert.deepEqual(exported.boards,[])
  await waitExpr('!document.querySelector("#modal").open')
  await click('#side [data-act="data"]')
  await click('#modal [data-act="backup"]')
  const backup=await expectDownload(/^Mob-Deep-Backup.*\.json$/i)
  const saved=JSON.parse(readFileSync(backup,'utf8'))
  assert.equal(saved.state.notes[id],'Personal note')
  assert(!('shared' in saved.state))
  pass('PNG download, private backup and opt-out snapshot inspected on disk')
  await closeModal()
  await openItem()
  expectedDialog='Delete this imported reference'
  await click('#modal [data-act="remove"]')
  await waitExpr('!document.querySelector("#modal").open && !document.querySelector("#grid article")')
  await tool('view',{id},false)
  assert.equal((await custom()).length,0)
  pass('Deleting a shared reference invalidated its live MCP ID')
  await click('#side [data-act="data"]')
  await upload('#restore input[type="file"]',[backup])
  await click('#restore input[type="checkbox"]')
  expectedDialog='Replace all current imports'
  await click('#restore button.primary')
  await waitExpr('!document.querySelector("#modal").open && document.querySelectorAll("#grid article").length===37')
  await openItem()
  assert.equal(await evaluate('document.querySelector("#noteForm textarea").value'),'Personal note')
  assert.equal(await evaluate('document.querySelector("#share").checked'),false)
  await tool('view',{id},false)
  assert.deepEqual(results.dialogs,['Delete this imported reference','Replace all current imports'])
  assert.deepEqual(results.exceptions,[])
  await closeReader()
  await closeModal()
  await closeGui()
  pass('Backup restored, data recovered and access reset')
}
try{
  await browserScenario()
  results.complete=true
} catch(err) {
  if(socket?.readyState===1){
    try {
      results.diagnostic=await evaluate('["status","heading","error","toast"].map(id=>document.getElementById(id)?.textContent?.slice(0,180))')
      await screenshot('error')
    }catch{}
  }
  results.error=String(err).slice(0,400)
  console.error(results.error,results.diagnostic)
  throw err
}finally{
  if(mcp) mcp.kill()
  if(gui){
    try{await closeGui()}catch{gui?.kill()}
  }
  writeReport()
}
