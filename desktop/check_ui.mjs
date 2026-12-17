// Node 22. Tests app logic. DOM, storage, rasterization and native IPC are simulated.
import {readFile} from 'node:fs/promises'
const html=await readFile(new URL(process.argv.includes("--mobile")?'../Mob-Deep%20Mobile.html':'../Mob-Deep%20Portable.html',import.meta.url),'utf8')
const catalogJSON=html.split('<script id="catalog" type="application/json">')[1].split('</script>')[0]
const js=html.split('<script>')[1].split('</script>')[0].split('boot().catch(')[0]
const nodes={},mock=id=>nodes[id]??={id,lastElementChild:{},hidden:false,value:'',innerHTML:'',classList:{toggle(){},contains(){return false}},textContent:'',style:{},querySelectorAll(){return []},setAttribute(){},matches(){return false},showModal(){this.open=true},close(){this.open=false}}
mock('catalog').textContent=catalogJSON
const doc={getElementById:mock,raw:html}
const checkFn = async function(){
 let n=0
 const ok=(c,m)=>{if(!c)throw Error(m);n++}
 validate(state)
 let writes=[],fail=false
 if(DESKTOP){
  window.__TAURI__={core:{invoke:async(cmd,args)=>{
   if(cmd==='open_library')return {library:defaultState(),missing:[]}
   if(cmd==='save_library'){
    if(fail)throw Error("stale revision")
    if(args.expected!==writes.length)throw Error("out of sequence")
    writes.push(structuredClone(args))
    return
   }
   throw Error("unsupported command")
  }}}
  await openDB()
  ok(db&&state.rev===0,'desktop load')
 }
 ok(/<title>Mob-Deep (Portable|Mobile) • Pattern library<\/title>/.test(document.raw)&&document.raw.includes('</svg>Mob-Deep</div>'),'brand')
 if(document.raw.includes('<title>Mob-Deep Mobile')){
  ok(document.raw.includes("viewport-fit=cover")&&document.raw.includes("safe-area-inset-bottom"),"safe areas")
  ok(document.raw.includes('id="bnav"')&&document.raw.includes("touchend"),"touch nav")
  boardsSheet()
  ok(modal.innerHTML.includes('First impressions')&&modal.innerHTML.includes('Recovery states'),'board sheet');finish()
  const flow=original.get('trek')
  ok(steps(flow,0).includes('Step 1 of 4')&&steps(flow,2).includes('data-id="trek_3"'),'mobile steps')
 }
 ok(catalog.items.every(r=>r.source==='Mob-Deep studio'),'attribution')
 render()
 ok(all().length===36&&$('grid').innerHTML.split('<article').length===37,'app render')
 ok(art.size===32,'32 pictures')
 for(const a of all()){
  ok(original.has(a.id)&&a.frames.every(f=>art.has(f.key)),'flow step missing')
  ok(card(a).includes('src="data:image/svg+xml;'),'no vector for '+a.title)
  ok(a.kind==='flow'?a.frames.length>=2:a.frames.length===1,'steps')
  view(a.id)
  ok(modal.innerHTML.includes(esc(a.title)),'detail')
  finish()
 }
 for (const [q,k,p,count] of [['','flow','',4],['','screen','',26],['','section','web',6],['mobile checkout','flow','',1],['error recovery','','mobile',2],['zz991765','','',0],['onboarding','flow','',2]]){
 const rows=search(all(),q,k,p,'curated',{})
 ok(rows.length===count, q+' / '+k+' = '+rows.length+' vs '+count)
 }
 ok([...art.values()].every(v=>!decodeURIComponent(v).includes('text-anchor="Georgia"')),'svg anchors')
 const bad=st=>{try{validate(st);return false}catch{return true}}
 ok(bad({...state,saved:['absent']}),'foreign saved')
 ok(bad({...state,boards:[{name:'recovery states',ids:[]},...state.boards]}),'duplicate board')
 ok(bad({...state,notes:JSON.parse('{"__proto__":"a"}')}),'unsafe key')
 const fixture={id:'u'+crypto.randomUUID(),kind:'screen',platform:'web',title:'<img onerror=x>',description:'private',tags:['safety'],source:'<script>',rights:'Owned',frames:[{title:'">',image:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='}]}
 ok(bad({...state,imports:[{...fixture,frames:[{title:'unsafe',image:'https://example.invalid/x.png'}]}]}),'external url')
 ok(bad({...state,imports:[{...fixture,frames:[{title:'unsafe',image:'data:image/svg+xml,abc'}]}]}),'active type')
 await change(s=>{s.imports.push(fixture);s.boards.push({name:'Test board',ids:['retry',fixture.id]});s.saved=toggle(s.saved,fixture.id);s.notes[fixture.id]='unique-note'})
 ok(bad({...state,shared:['retry']}),'editorial share')
 ok(bad({...state,imports:[{...fixture,frames:[{...fixture.frames[0],key:'pulse'}]}]}),'frame alias')
 if(DESKTOP){
  ok(writes[0].upserts.length===1&&writes[0].prefs.order[0]===fixture.id,'new image')
  ok(shareControl(fixture).includes('id="share"')&&!shareControl(original.get('trek')),'consent for imports')
  await change(s=>s.shared.push(fixture.id))
  ok(writes.at(-1).prefs.shared.includes(fixture.id)&&!writes.at(-1).upserts.length,'share without image upload')
  const previous=state
  fail=true
  let rejected=false
  try{await change(s=>s.saved=[])}catch{rejected=true}
  ok(rejected&&!busy&&state===previous,'native rollback')
  fail=false
 }else ok(shareControl(fixture)==='','portable has no live sharing')
 ok(search([original.get('trek'),fixture],'','','','new',state.notes)[0]===fixture,'new imports first')
 scope=2;render()
 ok(subset().length===2&&!$('grid').innerHTML.includes('<img onerror=x>'),'safe rendering')
 ok(search(all(),'unique-note','','','',state.notes)[0].id===fixture.id,'notes')
 ok(JSON.stringify(validate(JSON.parse(JSON.stringify(state))))===JSON.stringify(state),'backup round trip')
 compare=['trek','access',fixture.id];compareView();ok(modal.innerHTML.includes('pane-access'),'compare');finish()
 await change(s=>s.saved=toggle(s.saved,fixture.id))
 ok(!state.saved.length,'toggle off')
 let rejected=false
 try{await change(s=>s.saved=['bogus'])}catch{rejected=true}
 ok(rejected&&!state.saved.length,'invalid write blocked')
 const savedFixture=fixture.frames[0].image
 let got,renderCount=0
 let blob; download=(name,obj)=>{blob=obj}
 notify=()=>{}
 raster=async()=>{renderCount++;return savedFixture}
 await snapshot({selection:'seed',extra:true})
 ok(renderCount===32,'rasterize each drawing once')
 got=JSON.parse(await blob.text())
 ok(got.items.length===36&&Object.keys(got.notes).length===0&&got.boards.length===2,'seed isolation')
 ok(!JSON.stringify(got).includes('unique-note')&&!JSON.stringify(got).includes('onerror'),'seed export')
 ok(got.items.every(x=>x.frames.every(f=>f.image===savedFixture)),'preview data')
 scope='imports';await snapshot({selection:'shown'})
 got=JSON.parse(await blob.text())
 ok(!got.boards.length&&!Object.keys(got.notes).length&&got.items.length===1,'private export')
 await snapshot({selection:'shown',extra:true})
 got=JSON.parse(await blob.text())
 ok(got.notes[fixture.id]==='unique-note'&&got.boards[0].ids.length===1,'opt-in notes')
 await click({target:{closest:()=>({dataset:{act:'backup'}})}})
 const backup=JSON.parse(await blob.text())
 ok(!('shared' in backup.state),'sharing not exported')
 backup.state.shared=[fixture.id]
 const queue=JSON.stringify(backup)
 await change(s=>{s.imports=[];s.notes={};s.boards.pop()})
 const count=renderCount
 decoded=async src=>ok(src===savedFixture,'check image')
 await restore({backup:{size:queue.length,text:async()=>queue}})
 ok(renderCount===count&&state.imports[0].frames[0].image===savedFixture,'lossless restore')
 ok(state.notes[fixture.id]==='unique-note','restored notes')
 ok(!state.shared.length,'restore resets consent')
 if(DESKTOP){
  const tail=writes.slice(-3)
  ok(!tail[0].upserts.length&&!tail[0].removed.length,'no images on bookmark')
  ok(tail[1].removed[0]===fixture.id&&!tail[1].prefs.shared.length,'deletion revokes access')
  ok(tail[2].upserts.length===1&&!tail[2].prefs.shared.length,'restore to native')
 }else{
  const records=new Map(),meta=new Map()
  let puts=0
  db={transaction(){
   const tx={abort(){queueMicrotask(()=>tx.onabort())},objectStore(name){
    const source=name==='meta'?meta:records
    return {
     get(id){const r={result:source.get(id)};queueMicrotask(()=>r.onsuccess());return r},
     put(v,k){source.set(k,structuredClone(v));if(name==='items')puts++;else queueMicrotask(()=>tx.oncomplete())},
     delete(id){source.delete(id)}
    }
   }}
   return tx
  }}
  meta.set('prefs',{rev:state.rev})
  await change(s=>s.imports=[structuredClone(s.imports[0])])
  await change(s=>s.saved=toggle(s.saved,'trek'))
  ok(puts===1&&records.size===1&&meta.get('prefs').rev===state.rev,'browser metadata delta')
  const saved=state
  meta.get('prefs').rev++
  let conflict=false
  try{await change(s=>s.saved=[])}catch{conflict=true}
  ok(conflict&&state===saved&&!busy,'tab conflict')
 }
 let invalidRestore=false
 try{await restore({backup:{size:4,text:async()=>'null'}})}catch(e){invalidRestore=e.message.includes('valid Mob-Deep backup')}
 ok(invalidRestore,'invalid backup message')
 const generated=Buffer.from(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(document.raw.split('<script>')[1].split('</script>')[0]))).toString('base64')
 ok(document.raw.includes("script-src 'sha256-"+generated+"'"),'CSP mismatch')
 ok(!/\bfetch\(|XMLHttpRequest|WebSocket|sendBeacon/.test(document.raw),'outbound dependency')
 return {checks:n,unique:art.size,cardTypes:kinds.map(k=>catalog.items.filter(x=>x.kind===k).length),lastRevision:state.rev}
}
async function check(source){return await new Function("document","FormData","confirm","window",source+"\nreturn ("+checkFn.toString()+")()")(doc,class {constructor(o){this.form=o}get(k){return this.form[k]}has(k){return k in this.form}},()=>true,{scrollTo(){}})}
const desktop=js.replace("const DESKTOP=false","const DESKTOP=true").replaceAll("Mob-Deep Portable","Mob-Deep Desktop")
if(desktop===js)throw Error('Missing desktop switch')
const result=html.includes('<title>Mob-Deep Mobile')?{mobile:await check(js)}:{portable:await check(js),desktopWithMockBridge:await check(desktop)}
console.log(result)
