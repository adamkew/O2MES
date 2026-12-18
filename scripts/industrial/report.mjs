import {join} from 'node:path'
import {readFile,writeFile} from 'node:fs/promises'
import {createServer} from 'node:http'
import {once} from 'node:events'

export async function renderReport(out,evidence,records){
  const {summary,info,shots,marks,result,denied,digest}=evidence
  const screens=await Promise.all(shots.map(async shot=>({...shot,src:'data:image/png;base64,'+
    (await readFile(join(out,shot.image))).toString('base64')})))
  const jobs=result.operations.jobs.map(j=>({job:j.id,qty:j.qty,good:j.good}))
  const items=result.operations.jobs.flatMap(j=>result.trace.filter(t=>t.order===j.id).map(t=>({
    job:j.id,parent:t.parent_lots.join(' → '),lot:t.lot,serial:t.serials[0],piece:t.device_piece,
    qc:j.measurements.filter(m=>m.lot===t.lot),stages:j.resource_actuals.filter(a=>a.lots.includes(t.lot))
  })))
  const data={screens,marks,denied,summary,info,digest,records,events:result.seq,cycles:result.device_cycles,
    jobs,items,reviews:evidence.reviews,power:evidence.power,moving:evidence.moving,defect:evidence.defect,faults:evidence.faults,recovery:evidence.recovery}
  const template=await readFile(new URL('./replay.html',import.meta.url),'utf8')
  const html=template.replace('/*EVIDENCE*/',()=>JSON.stringify(data).replaceAll('<','\\u003c'))
  await writeFile(join(out,'replay.html'),html)
  return html
}

export async function serveReport(html,port){
  const server=createServer((req,res)=>{
    if(req.url!=='/'||req.method!=='GET')return res.writeHead(404).end()
    res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store',
      'Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:; frame-ancestors 'none'"})
    res.end(html)
  })
  server.listen(port,'127.0.0.1')
  await once(server,'listening')
  return server
}
