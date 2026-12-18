import {chromium} from 'playwright-core'
import {pathToFileURL} from 'node:url'
import {join} from 'node:path'
import assert from 'node:assert/strict'

export async function checkFastoryView(out,url){
  const browser=await chromium.launch({executablePath:process.env.CHROME_BIN||
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',args:['--no-proxy-server']})
  const errors=[]
  try{
    const page=await browser.newPage({viewport:{width:1440,height:995}})
    page.on('pageerror',e=>errors.push(e.message))
    page.setDefaultTimeout(8500)
    const click=s=>page.locator(s).click()
    const mark=id=>click('[data-mark="'+id+'"]')
    const shot=name=>page.screenshot({path:join(out,name+'.png'),animations:'disabled'})
    await page.goto(pathToFileURL(join(out,'replay.html')).href)
    await page.locator('[data-mark=peak].active').waitFor()
    assert.equal(await page.locator('#machines text').filter({hasText:'绘制中'}).count(),3)
    await shot('parallel')
    await mark('lost')
    assert.match(await page.locator('#wire').textContent(),/连接被拒绝/)
    assert.equal(await page.locator('#carriers .chip').count(),9)
    await shot('disconnect')
    await mark('rejoin')
    for(const name of ['MQTT','OPC UA','FC03'])
      assert.ok((await page.locator('#wire').textContent()).includes(name))
    await page.goto(pathToFileURL(join(out,'replay.html')).href+'#field')
    await page.locator('#field').waitFor()
    assert.equal(await page.locator('#holders tr').count(),9)
    assert.equal(await page.locator('#holders tr').filter({hasText:'原令牌续作'}).count(),5)
    assert.equal(await page.locator('#holders tr').filter({hasText:'补收完工'}).count(),3)
    await shot('handoff')
    await click('#holders [data-piece="FT-0005"]')
    assert.match(await page.locator('#identity').textContent(),/SN-000005/)
    await click('#back')
    await page.locator('[data-mark=rejoin].active').waitFor()
    await mark('fault')
    assert.ok((await page.locator('#machines').textContent()).includes('缺墨'))
    await mark('block')
    assert.ok((await page.locator('#machines').textContent()).includes('阻塞'))
    await shot('blocked')
    await mark('ready')
    assert.ok((await page.locator('#machines').textContent()).includes('待复核'))
    await click('#play')
    await page.waitForFunction(()=>document.querySelector('#range').valueAsNumber>54000)
    await click('#play')
    await mark('last')
    assert.equal(await page.locator('#carriers .chip').count(),0)
    await click('#items [data-piece="FT-0003"]')
    assert.equal(await page.locator('#stages tr').count(),9)
    assert.ok((await page.locator('#identity').textContent()).includes('SN-000003'))
    await page.locator('#stages [data-time]').first().click()
    await page.goto(pathToFileURL(join(out,'replay.html')).href+'#trace')
    await click('summary')
    await page.locator('#events').waitFor()
    await shot('trace')
    await page.setViewportSize({width:390,height:844})
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
    if(url){
      await page.setViewportSize({width:1440,height:995})
      for(const product of ['runtime','operations','studio']){
        await page.goto(url(product))
        await page.locator('.desk-root[data-product="'+product+'"]').waitFor()
        if(product==='runtime')await page.locator('.device-board').filter({hasText:'9 / 9'}).waitFor()
        await shot(product)
      }
    }
    assert.deepEqual(errors,[])
  }finally{await browser.close()}
}
if(import.meta.url===pathToFileURL(process.argv[1]).href)await checkFastoryView(process.argv[2])
