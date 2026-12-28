// Run in an isolated checkout after npm run build. No listening socket.
import {chromium} from 'playwright-core'
import {spawn} from 'node:child_process'
import {createInterface} from 'node:readline'
import {mkdtemp,readFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import assert from 'node:assert/strict'
const dir=await mkdtemp(join(tmpdir(),'o2-review-'))
console.log('Screenshots:',dir)
const child=spawn('./scripts/swish',['tests/aps-browser.ss'],{stdio:['pipe','pipe','inherit']})
const pending=[]
createInterface({input:child.stdout}).on('line',line=>pending.shift()(JSON.parse(line)))
const send=(path,method,body='')=>new Promise(done=>{pending.push(done);child.stdin.write(JSON.stringify({method,path,body})+'\n')})
const b=await chromium.launch(process.env.CHROME_BIN?{executablePath:process.env.CHROME_BIN}:{channel:'chrome'})
try{
  const source=await readFile('docs/authoring-lab/reviewer/native.scm','utf8')
  for(const width of [1440,1280,390]){
    const project=await send('/api/projects','POST',JSON.stringify({name:'独立工程'+width,source,selected:'none',cases:[{id:'none',title:'无单',scenario:'(scenario)'}]}))
    assert.ok(project.ok,project.error)
    const p=await b.newPage({viewport:{width,height:width===390?844:900}}),errors=[],writes=[]
    const el=s=>p.locator(s),button=k=>el(`[data-review="${k}"]`),shot=name=>p.screenshot({path:join(dir,`${width}-${name}.png`)})
    const key=(name,recipe='G1-R1')=>JSON.stringify(['op',name,recipe])
    const select=async name=>{await el('[data-search]').fill(name);await el(`.wb-tree [data-object='${key(name)}']`).click()}
    const open=async()=>{await el('[data-task=language]').click();await button('source').waitFor()}
    let lose=width===1280
    p.setDefaultTimeout(12000)
    p.on('pageerror',e=>{errors.push(e.message);console.error(e.message)})
    await p.route('**/*',async route=>{
      const r=route.request(),url=new URL(r.url()),path=url.pathname
      if(url.origin!=='http://localhost')return route.abort()
      if(!path.startsWith('/api/'))return route.fulfill({path:'web/dist'+(path==='/'?'/index.html':path)})
      if(path.endsWith('/draft')||path.endsWith('/draft/prepare'))writes.push(path)
      const reply=await send(path,r.method(),r.postData()||'')
      if(!reply.ok&&path.endsWith('/language'))console.log('language:',reply.error)
      if(lose&&path.endsWith('/draft')){lose=false;return route.abort()}
      await route.fulfill({json:reply})
    })
    try{
      await p.goto(`http://localhost/?project=${project.id}&panel=engineering`)
      await select('测宽');await open();await shot('inspect')
      await button('source').click()
      const selected=()=>el('[data-code] textarea').evaluate(e=>e.value.slice(e.selectionStart,e.selectionEnd))
      assert.match(await selected(),/^\(op "测宽"/)
      await button('link').first().click();await p.waitForFunction(()=>{const e=document.querySelector('[data-code] textarea');return e.value.slice(e.selectionStart,e.selectionEnd).startsWith('(applies')})
      assert.match(await selected(),/G1-R1/)
      await el('[data-code] summary').click();await p.keyboard.press('Escape');await el('#dialog').waitFor({state:'hidden'})
      assert.equal(await p.evaluate(()=>document.activeElement.dataset.task),'language')
      await open();await el('[data-field=id]').fill('终测');await el('[data-field=id]').press('Enter')
      await button('commit').waitFor();await el('[data-field=cycle]').fill('1150');assert.equal(await button('commit').count(),0)
      await button('preview').click();await button('commit').waitFor();assert.equal(await el('[data-result] tbody tr').count(),3)
      await shot('preview');assert.equal(await el('#dialog').evaluate(e=>e.scrollWidth>e.clientWidth),false)
      assert.equal(writes.length,0);await button('commit').click()
      if(width===1280){await button('resolve').click();await el('[data-result]').getByText(/已保存至草稿第 1 代/).waitFor();assert.equal(writes.length,1);await p.reload();await select('终测')}
      await el('.desk-root[data-generation="1"]').waitFor()
      assert.equal(await el('.process-line [aria-pressed=true]').getAttribute('data-object'),key('终测'))
      assert.equal(writes.length,1);await open();await button('undo-preview').click();await button('commit').click()
      await el('.desk-root[data-generation="2"]').waitFor()
      assert.equal(await el('.process-line [aria-pressed=true]').getAttribute('data-object'),key('测宽'))
      assert.equal(writes.length,2)
      const route=JSON.stringify(['recipe','G1-R1',''])
      await el(`.wb-tree [data-object='${route}']`).click();await open()
      await button('drop').nth(1).click();await button('preview').click()
      await el('#problem').getByText(/引用/).waitFor()
      assert.equal(await button('commit').count(),0);assert.equal(writes.length,2)
      p.once('dialog',d=>d.accept());await p.keyboard.press('Escape')
      await el('#dialog').waitFor({state:'hidden'})
      const editor=await send('/api/projects','POST',JSON.stringify({name:'结构核对'+width,source:await readFile('examples/automotive/lydia.scm','utf8'),selected:'none',cases:[{id:'none',title:'无单',scenario:'(scenario)'}]}))
      assert.ok(editor.ok,editor.error)
      await p.goto(`http://localhost/?project=${editor.id}&panel=engineering`)
      await el('[data-search]').fill('EV-R1')
      await el(`.wb-tree [data-object='${JSON.stringify(['recipe','EV-R1',''])}']`).click();await open()
      await el('[data-origin]').selectOption('1');await el('[data-copy]').fill('焊缝复查');await button('copy').click()
      assert.match(await el('[data-sequence] li').nth(2).innerText(),/焊缝复查/)
      await button('down').nth(2).click();await button('preview').click();await button('commit').waitFor()
      await shot('structure');assert.equal(await el('#dialog').evaluate(e=>e.scrollWidth>e.clientWidth),false)
      await button('commit').click();await el('.desk-root[data-generation="1"]').waitFor()
      assert.equal(await el('.process-line button').nth(3).getAttribute('data-object'),key('焊缝复查','EV-R1'))
      assert.equal(writes.length,3);assert.deepEqual(errors,[])
      console.log('PASS',width)
    }catch(e){await shot('failure');console.log((await el('body').innerText()).slice(-650));throw e}
    finally{await p.close()}
  }
}finally{child.stdin.end();await b.close()}
