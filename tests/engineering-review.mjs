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
createInterface({input:child.stdout}).on('line',line=>pending.shift().done(JSON.parse(line)))
child.on('close',code=>pending.splice(0).forEach(({reject})=>reject(Error('Studio handler exited: '+code))))
const send=(path,method,body='')=>new Promise((done,reject)=>{pending.push({done,reject});child.stdin.write(JSON.stringify({method,path,body})+'\n')})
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
      // Cross-object edits, snapshot agreement, repository reads and linked
      // redo all go through the real handler, not a client-side simulation.
      if(width===1440){
        await p.goto(`http://localhost/?project=${project.id}&panel=engineering`)
        await select('测宽');await open();await button('redo-preview').click();await button('commit').click()
        await el('.desk-root[data-generation="3"]').waitFor()
        await open();await button('undo-preview').click();await button('commit').click()
        await el('.desk-root[data-generation="4"]').waitFor()
        await open();await button('check').click();await el('[data-result]').getByText(/静态核对 6 道/).waitFor()
        await el('[data-repository] summary').click();await el('[data-name]').fill('核准前')
        await button('baseline-save').click();await el('[data-result]').getByText(/工程版本已记录/).waitFor()
        await button('repository').click();await el('[data-base] option').nth(1).waitFor({state:'attached'})
        await el('[data-base]').selectOption({index:1})
        await el('[data-field=cycle]').fill('1150');await button('stage').click()
        await button('catalog').click();await el('[data-catalog] option').nth(1).waitFor({state:'attached'})
        await el('[data-filter]').fill('G2-R1 / 测宽');await el('[data-catalog]').selectOption({index:1})
        await button('inspect').click();await el('.panel-title b').getByText(/G2-R1/).waitFor()
        await el('[data-field=cycle]').fill('1200');await button('preview').click()
        await button('commit').waitFor();assert.equal(await el('[data-result] tbody tr').count(),2)
        await el('[data-result]').getByText(/工艺重编 2 条，复用 1 条/).waitFor()
        await el('summary').getByText('源码、模块与规则',{exact:true}).click()
        await button('fill').click();await button('editor-preview').click();await el('#problem').getByText(/不一致/).waitFor()
        const text=el('[data-snapshot]'),original=await text.inputValue()
        await text.fill(original.replace(/0 1000 1/g,(()=>{let i=0;return v=>['0 1150 1','0 1200 1'][i++]||v})()))
        await button('compare').click();await el('[data-result] h3').getByText(/独立提案/).waitFor();assert.equal(await button('commit').count(),0)
        await button('editor-preview').click();await button('commit').waitFor();await shot('group')
        await el('summary').getByText('源码、模块与规则',{exact:true}).click();await text.fill('')
        await el('[data-repository] summary').click();await el('[data-name]').fill('节拍');await button('branch-save').click()
        await el('[data-result]').getByText(/工程版本已记录/).waitFor();assert.equal(writes.length,5)
        p.once('dialog',d=>d.accept());await p.keyboard.press('Escape');await el('#dialog').waitFor({state:'hidden'})
        await open();await el('[data-repository] summary').click();await button('repository').click()
        await el('[data-first] option').nth(2).waitFor({state:'attached'});await el('[data-first]').selectOption({index:1})
        await button('revision').click();await el('[data-result] h3').getByText(/原版本/).waitFor();assert.equal(await button('commit').count(),0)
        await button('merge-preview').click();await button('commit').click();await el('.desk-root[data-generation="5"]').waitFor()
        assert.equal(writes.length,6);await open();await el('summary').getByText('对象变更历史',{exact:true}).click()
        await button('trace').click();await el('[data-result]').getByText(/原分支/).waitFor();assert.equal(await button('commit').count(),0)
        await p.keyboard.press('Escape');await el('#dialog').waitFor({state:'hidden'})
        const station=await send('/api/projects','POST',JSON.stringify({name:'动作试制',source:await readFile('examples/business/dossier.scm','utf8'),selected:'T',cases:[{id:'T',title:'无单',scenario:'(scenario)'}]}))
        assert.ok(station.ok,station.error);await p.goto(`http://localhost/?project=${station.id}&panel=engineering`)
        await el('[data-task=compose-action]').first().click()
        for(const k of ['id','event','label','instruction'])await el('#ca-'+k).fill('复查开工'+(k==='event'?'完成':''))
        for(const cmd of ['check-wip','begin-work']){await el('#ca-command').selectOption(cmd);await el('#ca-add').click()}
        await el('#ca-insert').uncheck()
        await el('#std-scenario').fill((await readFile('examples/business/dossier-trial.scm','utf8')).split('\n').slice(0,5).join('\n').replace('核数打标','复查开工')+')')
        await el('#ca-try').click();await el('#std-result').getByText(/试制完成/).waitFor()
        await el('#modal-form [type=submit]').click();await el('.desk-root[data-generation="1"]').waitFor()
        const inspect=async()=>send('/api/projects/'+station.id+'/workspace','GET')
        assert.match((await inspect()).scenario,/复查开工/);await open();await button('undo-preview').click();await button('commit').click()
        await el('.desk-root[data-generation="2"]').waitFor();assert.equal((await inspect()).scenario,'(scenario)')
        assert.equal(writes.length,8)
        await p.goto(`http://localhost/?project=${project.id}&panel=engineering`);await select('测宽')
        const schema=async()=>{await el('[data-task=schema]').first().click();await el('[name=objectType]').selectOption('op')}
        await schema();await el('[name=obj-cycle]').fill('1350');await el('[data-linked]').click()
        await el('[data-linked-result]').getByText(/1350/).waitFor();await el('[name=obj-cycle]').fill('1370')
        assert.equal(await el('[data-linked]').innerText(),'关联预审');await el('[data-linked]').click()
        await el('[data-linked-result]').getByText(/1370/).waitFor();await el('[data-linked]').click()
        await el('.desk-root[data-generation="6"]').waitFor();assert.equal(writes.length,9)
        await schema();await el('[name=obj-cycle]').fill('1400')
        const dialog=p.waitForEvent('dialog'),submit=el('#modal-form [type=submit]').click()
        const prompt=await dialog;assert.match(prompt.message(),/中断当前对象身份/);await prompt.dismiss();await submit
        assert.equal(writes.length,9);assert.equal(await el('[name=obj-cycle]').inputValue(),'1400');assert.deepEqual(errors,[])
      }
      console.log('PASS',width)
    }catch(e){await shot('failure');console.log((await el('body').innerText()).slice(-650));throw e}
    finally{await p.close()}
  }
}finally{child.stdin.end();await b.close()}
