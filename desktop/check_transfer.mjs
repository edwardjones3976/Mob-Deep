// Node 22. Exercise both apps’ backup and restore logic with synthetic data and simulated browser APIs.
import {readFile} from 'node:fs/promises'
const mobile=await readFile(new URL('../Mob-Deep%20Mobile.html',import.meta.url),'utf8')
const portable=await readFile(new URL('../Mob-Deep%20Portable.html',import.meta.url),'utf8')
async function move(html,from){
const catalogJSON=html.split('<script id="catalog" type="application/json">')[1].split('</script>')[0]
const js=html.split('<script>')[1].split('</script>')[0].split('boot().catch(')[0]
const nodes={},mock=id=>nodes[id]??={id,hidden:false,value:'',innerHTML:'',classList:{toggle(){},contains(){return false}},textContent:'',style:{},querySelectorAll(){return []},matches(){return false},showModal(){this.open=true},close(){this.open=false}}
mock('catalog').textContent=catalogJSON
const doc={getElementById:mock,raw:html}

const fn=async function(){
 let blob
 notify=()=>{}
 download=(_,value)=>{blob=value}
 decoded=async src=>{if(!src.startsWith('data:image/png;base64,iVBORw'))throw Error('image')}
 if(window.text){
  const text=window.text
  await restore({backup:{text:async()=>text,size:text.length}})
 }else{
   const fixture={id:'u'+crypto.randomUUID(),kind:'screen',platform:'web',title:'<img onerror=x>',description:'private',tags:['safety'],source:'<script>',rights:'Owned',frames:[{title:'">',image:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='}]}
  await change(s=>{s.imports.push(fixture);s.boards.push({name:'Hand-off',ids:[fixture.id,'trek']});s.notes[fixture.id]='Transferring';s.saved=[fixture.id,'trek']})
 }
 if(state.imports.length!==1||state.notes[state.saved[0]]!=='Transferring'||state.saved[1]!=='trek'||state.boards.at(-1).name!=='Hand-off'||state.shared?.length)throw Error('transfer')
 await click({target:{closest:()=>({dataset:{act:'backup'}})}})
 return await blob.text()
}
return await new Function('document','window','confirm','FormData',js+'\nreturn ('+fn.toString()+')()')(doc,{scrollTo(){},text:from},()=>true,class{constructor(o){this.form=o}get(key){return this.form[key]}})
}
for(const [a,b] of [[portable,mobile],[mobile,portable]]){
 const seed=await move(a),second=await move(b,seed),third=await move(a,second)
 const states=[seed,second,third].map(t=>JSON.parse(t).state)
 for (const k of ['imports','notes','saved','boards'])if(new Set(states.map(s=>JSON.stringify(s[k]))).size!==1)throw Error('Mismatch '+k)
}
console.log("PASS | Portable to Mobile to Portable and Mobile to Portable to Mobile")
