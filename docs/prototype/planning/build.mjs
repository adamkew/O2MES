// Offline packaging only. No CLI, project service, simulation or runtime data directory.
import {readFileSync,writeFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {buildSync} from 'esbuild'
import assert from 'node:assert/strict'
const here=fileURLToPath(new URL('.',import.meta.url))
const read=file=>readFileSync(here+file,'utf8')
const archive=JSON.parse(read('../o2mes-c2-b.html').match(/id="models">(.*?)<\/script>/s)[1])
// Read the declarative subset used by the creation palette, never evaluate Scheme.
const stack=[[]]
for(const token of read('../../../metamodels/factory.scm').match(/;[^\n]*|"(?:[^"\\]|\\.)*"|[()]|[^\s();"]+/g)){
  if(token.startsWith(';'))continue
  if(token==='('){const node=[];stack.at(-1).push(node);stack.push(node)}
  else if(token===')')stack.pop()
  else stack.at(-1).push(token.startsWith('"')?JSON.parse(token):token)
}
assert.equal(stack.length,1)
const [tag,family,version,...entities]=stack[0][0]
assert.equal(tag,'metamodel');assert.equal(family,'factory')
const types={}
for(const [kind,key,label,...members] of entities){
  assert.equal(kind,'entity')
  types[key]={label,children:members.filter(a=>a[0]==='contains').map(([,key,type,min,max])=>({key,type,min:+min,max})),
    fields:members.filter(a=>a[0]==='field').map(([,key,label,spec])=>({key,label,spec}))}
}
const examples=['unit','base','s01'].map(key=>{
  const {model,ir,manifest,title}=archive[key]
  assert.equal(manifest.metamodel,+version)
  assert.equal(ir.length,model.recipes.flatMap(r=>r.steps).length)
  return {name:model.name.split(' · ')[0],label:key==='s01'?'多路线工程':title,model,ir}
})
const bundle=entry=>buildSync({absWorkingDir:here,entryPoints:[entry],bundle:true,format:'iife',target:'es2022',write:false,legalComments:'none'}).outputFiles[0].text
const css=bundle('planning.css'),js=bundle('main.js')
const data=JSON.stringify({version,types,examples}).replaceAll('<','\\u003c')
const html=`<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; form-action 'none'"><title>O2MES · 制造规划 / 制造工程</title><style>${css}</style></head>
<body><div id="app"></div><dialog aria-labelledby="dialog-title"></dialog><div class="sr" role="status" id="status"></div>
<script type="application/json" id="engineering">${data}</script><script>/*${read('../../../node_modules/lucide/LICENSE').replaceAll('*/','* /')}*/\n${js.replaceAll(/<\/script/gi,'<\\/script')}</script></body></html>`
writeFileSync(here+'index.html',html)
if(process.argv[2])writeFileSync(process.argv[2],css)
console.log(`Factory v${version} · ${Object.keys(types).length} types · ${examples.length} model snapshots · index.html`)
