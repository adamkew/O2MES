import {execFileSync} from 'node:child_process'
import {roller} from './roller.mjs'
import {buildTwins} from './twins.mjs'
import { build } from 'esbuild'
import { copyFile, mkdir, writeFile } from 'node:fs/promises'

await mkdir('web/dist', {recursive:true})
const rigs=await buildTwins()
// The pinned self-hosted compiler traps on both the gfx/gltf graph and
// the full Studio controller. Use Goeteia hosted by Chez for both entries.
for(const entry of ['scene','studio']){
  execFileSync('.runtime/goeteia/bin/goeteiac',['web/'+entry+'.ss','web/dist/'+entry+'.wasm'],{
    env:{...process.env,CHEZ:process.env.SCHEME_BIN||process.env.CHEZ||'scheme'},stdio:'inherit'})
}
await Promise.all([
  writeFile('web/dist/roller.glb',roller()),
  ...['index.html','logo.svg'].map(f => copyFile('web/' + f, 'web/dist/' + f)),
  build({entryPoints:['web/bridge.js'], bundle:true, minify:true, target:'es2022',
    define:{__O2_RIGS__:JSON.stringify(rigs)},
    outfile:'web/dist/studio.js', format:'esm', legalComments:'eof'})
])
console.log('Built Goeteia WASM + X6 + ECharts → web/dist')
