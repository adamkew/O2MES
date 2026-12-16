import { build } from 'esbuild'
import { copyFile, mkdir } from 'node:fs/promises'
import { compileFile } from '../.runtime/goeteia/rt/compile.mjs'

await mkdir('web/dist', {recursive:true})
await Promise.all([
  compileFile('web/studio.ss', 'web/dist/studio.wasm'),
  ...['index.html','studio.css','logo.svg'].map(f => copyFile('web/' + f, 'web/dist/' + f)),
  build({entryPoints:['web/bridge.js'], bundle:true, minify:true, target:'es2022',
    outfile:'web/dist/studio.js', format:'esm', legalComments:'eof'})
])
console.log('Built Goeteia WASM + X6 + ECharts → web/dist')
