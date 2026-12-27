import {readFileSync, writeFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {buildSync} from 'esbuild'
const here = path => fileURLToPath(new URL(path, import.meta.url))
const read = path => readFileSync(here(path),'utf8')
const tokens = read('../c2-b/studio.css').match(/^:root\s*\{[^}]+\}/)?.[0]
if (!tokens) throw Error('缺少 2.0 蓝橙令牌')
const css = tokens+'\n'+read('plan.css')
const js = buildSync({entryPoints:[here('app.js')], write:false, bundle:true, target:'es2022',format:'iife',charset:'utf8',minify:true}).outputFiles[0].text
const html = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>生产计划 · O2MES 离线评审</title><style>${css}</style></head><body><div id="app"></div><dialog aria-labelledby="caption"></dialog><script>${js.replaceAll('</script','<\\/script')}</script></body></html>`
writeFileSync(here('index.html'),html)
if(process.argv[2])writeFileSync(process.argv[2],css)
console.log('生产计划 · index.html ·',Buffer.byteLength(html),'bytes')
