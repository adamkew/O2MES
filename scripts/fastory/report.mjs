import {readFile,writeFile} from 'node:fs/promises'
import {join} from 'node:path'

// Author a self-contained offline view. No production API or credential
// is available in the playback page.
export async function renderFastory(out,proof,evidence,comparison){
  const {summary,marks,items,ticks,actions}=proof
  const {fault,info,result}=evidence
  const jobs=result.operations.jobs.map(({id,part,qty,good})=>({id,part,qty,good}))
  const data={summary,marks,items,ticks,jobs,fault,info,comparison,field:proof.field,link:evidence.link,
    // Positions are native snapshots. Only interpolate on verified belt moves.
    moves:actions.filter(x=>x.process==='TransZone'),
    phases:fault?result.events.filter(x=>x.event[1]===fault.token&&
      ['device-frame-v2','uncertain','reconciled','reported'].includes(x.event[0])):[]}
  const template=await readFile(new URL('replay.html',import.meta.url),'utf8')
  const html=template.replace('/*EVIDENCE*/',()=>JSON.stringify(data).replaceAll('<','\\u003c'))
  await writeFile(join(out,'replay.html'),html)
  return html
}
