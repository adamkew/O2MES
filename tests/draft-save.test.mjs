import test from 'node:test'
import assert from 'node:assert/strict'
import {captureEdit,draftData,saveDraft} from '../web/draft-save.js'

function fixture(){
  const project={id:'A',generation:7,selected:'dry'}
  const spec={input:{model:{version:2}},scenario:'(scenario)',cases:[
    {id:'dry',title:'空厂',scenario:'(scenario)'},
    {id:'other',title:'备用',scenario:'; 备用\n(scenario)'}]}
  const records=new Map(),calls=[]
  const storage={getItem:k=>records.get(k),setItem:(k,v)=>records.set(k,v),removeItem:k=>records.delete(k)}
  const draft=draftData({source:'compiled'},captureEdit(project,spec))
  const save=(reply,current)=>saveDraft(draft,async (path,body)=>{
    calls.push([path,body]);return reply(path,body)
  },()=>project,storage,current)
  const prepared=intent=>({ok:true,projectId:'A',confirmation:'key',intent})
  const result={ok:true,projectId:'A',generation:8,confirmation:'key',state:'committed',
    cases:spec.cases,selected:'dry',source:'compiled'}
  return {project,spec,records,calls,draft,save,prepared,result}
}

test('capture the selected scene, generation and input before compile, never borrow a later generation',async()=>{
  const {project,spec,save,calls,draft}=fixture()
  const start=captureEdit(project,spec)
  spec.input.model.version=3;spec.cases[1].title='改动';project.generation++
  assert.equal(start.input.model.version,2)
  assert.equal(draft.intent.cases[1].title,'备用')
  assert.equal((await save()).ok,false)
  project.generation--;project.selected='other'
  assert.equal((await save()).ok,false)
  assert.equal(calls.length,0)
})

test('scene selection, save-as and undo use the chosen intent and the current base',async()=>{
  const {project,spec,save,calls,prepared,result,records}=fixture()
  const undo=captureEdit(project,{...spec,selected:'other',generation:3})
  assert.equal(undo.base.expected,7);assert.equal(undo.selected,'other')
  const next=captureEdit(project,{...spec,selected:'new',new_title:'另存'})
  assert.equal(draftData({source:'compiled'},next).intent.new_title,'另存')
  const answer=await save((path,x)=>path.endsWith('/prepare')?prepared({...x,cases:x.cases.map(c=>({title:c.title,id:c.id,scenario:c.scenario}))}):result)
  assert.equal(answer,result)
  assert.deepEqual(calls.map(c=>c[0]),['/api/draft/prepare','/api/draft'])
  assert.deepEqual(calls[1][1],{...calls[0][1],confirmation:'key'})
  assert.equal(records.size,0)
})

test('wrong first delivery, late preparation and changed inactive scenes never trigger a write',async()=>{
  for(const change of ['selected','cases','expected','source','project','local','form']){
    const {save,calls,prepared,draft}=fixture()
    let current=true
    const answer=await save((path,x)=>{
      const r=prepared(x)
      if(change==='selected')x.selected='other'
      if(change==='cases')x.cases[1].title='变动'
      if(change==='expected')x.expected++
      if(change==='source')x.source+='; note'
      if(change==='project')r.projectId='B'
      if(change==='local')draft.intent.scenario+='; revised'
      if(change==='form')current=false
      return r
    },()=>current)
    assert.equal(answer.ok,false,change);assert.deepEqual(calls.map(c=>c[0]),['/api/draft/prepare'])
  }
})

test('linked history uses only the reviewed inverse and never falls back to ordinary preparation',async()=>{
  for(const mode of ['match','prior','source','scene','policy','stale']){
    const {project,draft,save,calls,prepared,result}=fixture()
    project.source='newer';project.cases=structuredClone(draft.intent.cases)
    draft.inverseOf=mode==='prior'?'other':'newer'
    const answer=await save((path,body)=>{
      if(path==='/api/draft')return result
      assert.equal(path,'/api/language');assert.equal(body.action,'undo-prepare')
      if(mode==='scene')project.cases[0].scenario='changed'
      if(mode==='stale')project.generation++
      return {ok:true,valid:mode!=='policy',draft:prepared({expected:7,source:mode==='source'?'unexpected':'compiled',selected:'dry',scenario:'(scenario)'})}
    })
    assert.equal(answer.ok,mode==='match',mode)
    assert.deepEqual(calls.map(x=>x[0]),mode==='match'?['/api/language','/api/draft']:mode==='prior'?[]:['/api/language'])
  }
})

test('linked redo restores only the reviewed scene and leaves inactive inputs intact',async()=>{
  for(const change of [false,true]){
    const {project,draft,save,calls,prepared,result}=fixture()
    project.source=draft.inverseOf='previous';draft.redo=true
    project.cases=structuredClone(draft.intent.cases)
    project.cases[0].scenario='(scenario ; earlier\n)'
    if(change)project.cases[1].title='not reviewed'
    const answer=await save((path,body)=>{
      if(path==='/api/draft')return result
      assert.equal(body.action,'redo-prepare')
      return {ok:true,valid:true,draft:prepared({source:'compiled',expected:7,selected:'dry',scenario:'(scenario)'})}
    })
    assert.equal(answer.ok,!change);assert.equal(calls.length,change?1:2)
    if(!change)assert.equal(answer.linkedOperation,'redo')
  }
})

test('a lost reply is looked up without ever repeating the write or applying historical data',async()=>{
  const {save,calls,prepared,records,result}=fixture()
  const lost=await save((path,x)=>path.endsWith('/prepare')?prepared(x):{ok:false,offline:true})
  assert.ok(lost.offline);assert.equal(records.get('mes-draft:A'),'key')
  for(const status of [{...result,projectId:'B'},{...result,state:'prepared'},result]){
    const reply=await save(()=>status)
    assert.equal(reply.ok,false)
    assert.deepEqual(calls.at(-1),['/api/draft/status',{confirmation:'key'}])
    assert.equal(records.size,status===result?0:1)
  }
  assert.equal(calls.filter(([path])=>path==='/api/draft').length,1)
})

test('a response from another submission must not advance the local draft',async()=>{
  const {save,prepared,records,result}=fixture()
  const reply=await save((path,x)=>path.endsWith('/prepare')?prepared(x):{...result,confirmation:'other'})
  assert.equal(reply.ok,false);assert.equal(records.get('mes-draft:A'),'key')
})
