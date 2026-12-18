// Run by tests/gateway.py --browser. Tokens arrive through stdin only.
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { readFileSync, mkdirSync } from 'node:fs'

const users = JSON.parse(readFileSync(0, 'utf8'))
const browser = await chromium.launch({
  executablePath:process.env.CHROME_BIN || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  args:['--no-proxy-server']
})
try {
  const page = await browser.newPage({viewport:{width:1350,height:850}})
  page.setDefaultTimeout(10000)
  const errors = []
  page.on('pageerror',e=>errors.push(e.message))
  const address = 'http://127.0.0.1:'+process.argv[2]
  const login = async user=>{
    await page.goto(address)
    await page.locator('[name=token]').fill(users[user])
    await page.locator('#login button').click()
    await page.locator('#project').filter({hasText:'R1'}).waitFor()
    assert.match(await page.locator('#account').innerText(),new RegExp(user))
  }
  const action = verb=>page.locator('[data-command="'+verb+'"]').first()
  async function responsive() {
    for (const [width,height] of [[320,568],[390,844],[640,360],[768,1024],[1024,768],[1440,900]]) {
      await page.setViewportSize({width,height})
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth &&
        [...document.querySelectorAll('article,dialog[open]')].every(x=>x.scrollWidth<=x.clientWidth)),
        'horizontal overflow at '+width)
    }
  }
  if (users.P08) {
    await login('P08')
    const card=page.locator('article').filter({hasText:'HoleDiameter'})
    await card.getByText('登记实测').click()
    await responsive()
    await page.setViewportSize({width:390,height:844})
    const form=page.locator('dialog')
    await form.getByLabel('件序号',{exact:false}).fill('1')
    await form.getByLabel('实测值').fill('10000')
    await form.getByLabel('超差件数').fill('0')
    await form.getByLabel('凭据编号').fill('HoleDiameter-1')
    await form.locator('.primary').click()
    await card.getByText('第 1 件 · 更正 HoleDiameter-1').waitFor()
    assert.equal(await action('signal').count(),0)
    await page.screenshot({path:'test-results/gateway-inspection.png',fullPage:true})
    assert.deepEqual(errors,[])
    console.log('Flange quality station: identified piece, evidence and six viewport sizes passed')
  } else {
    await page.goto(address+'/?project=wrong-project')
    await page.locator('#login input').fill(users.E4)
    await page.click('#login button')
    await page.locator('#message').filter({hasText:'已阻止操作'}).waitFor()
    assert.equal(await page.locator('#terminal').isVisible(),false)
    await login('E4')
    await action('receive').waitFor()
    // Drop the browser response after the gateway has confirmed the receipt.
    let sent
    await page.route('**/commands',async route=>{
      sent=route.request().postDataJSON()
      const res=await route.fetch()
      assert.equal((await res.json()).state,'applied')
      await route.abort()
    },{times:1})
    await action('receive').click()
    await page.locator('dialog input').first().fill('L-UI')
    await page.locator('dialog input[type=number]').fill('2')
    await page.locator('dialog .primary').click()
    await page.locator('#message').filter({hasText:'请核对回执'}).waitFor()
    assert.match(await page.locator('#pending').innerText(),new RegExp(sent.id))
    await login('E4')
    await page.locator('#pending').waitFor({state:'hidden'})
    await page.locator('article').filter({hasText:'L-UI'}).waitFor()
    // Drop a request before it reaches the gateway, then resend the exact body.
    const attempts=[]
    await page.route('**/scan',async route=>{
      attempts.push(route.request().postDataJSON())
      if (attempts.length===1) await route.abort()
      else await route.continue()
    })
    await page.locator('[name=barcode]').fill('RECEIVE|L-UI-2|RAW|1')
    await page.locator('#scan button').click()
    await page.locator('#message').filter({hasText:'请核对回执'}).waitFor()
    await page.click('#retry')
    await page.locator('article').filter({hasText:'L-UI-2'}).waitFor()
    assert.equal(attempts.length,2)
    assert.deepEqual(attempts[0],attempts[1])
    assert.equal(await page.evaluate(()=>localStorage.length),0)
    // A second Enter during the first acknowledgement's delayed refresh
    // must result in a new request, exactly once and in scan order.
    let resume
    const gate=new Promise(resolve=>{resume=resolve})
    await page.route('**/work',async route=>{await gate;await route.continue()},{times:1})
    const scan=async lot=>{
      await page.fill('[name=barcode]','RECEIVE|'+lot+'|RAW|1')
      await page.press('[name=barcode]','Enter')
    }
    await scan('FAST-A')
    await page.locator('#message').filter({hasText:'FAST-A'}).waitFor()
    await scan('FAST-B')
    await page.locator('#queue').filter({hasText:'FAST-B'}).waitFor()
    resume()
    await page.locator('article').filter({hasText:'FAST-B'}).waitFor()
    assert.deepEqual(attempts.slice(2).map(x=>x.barcode),['RECEIVE|FAST-A|RAW|1','RECEIVE|FAST-B|RAW|1'])
    assert.notEqual(attempts[2].id,attempts[3].id)
    const receipts=await page.locator('#receipts li').allTextContents()
    assert.match(receipts[0],/FAST-B.*已确认/)
    assert.match(receipts[1],/FAST-A.*已确认/)
    assert.equal(await page.evaluate(()=>localStorage.length),0)
    mkdirSync('test-results',{recursive:true})
    await page.screenshot({path:'test-results/gateway-warehouse.png'})
    await login('E1')
    await action('release-job').waitFor()
    assert.equal(await action('receive').count(),0)
    await login('E2')
    assert.equal(await action('release-job').count(),0)
    await login('E3')
    await action('open-repair').waitFor()
    await login('planner')
    await action('release-job').waitFor()
    await login('shift-lead')
    await action('release-job').waitFor()
    assert.equal(await action('receive').count(),0)
    for(const user of ['workshop','plant']){
      await login(user)
      for(const area of ['production','quality','inventory','maintenance']){
        await page.locator('#areas [data-area='+area+']').click()
        await page.locator('#tasks article').first().waitFor()
        assert.equal(await page.locator('[data-command]').count(),0)
        assert.ok(await page.locator('#scan').isHidden())
      }
    }
    await responsive()
    await login('audit')
    await page.locator('article').filter({hasText:'L-UI-2'}).first().waitFor()
    await responsive()
    assert.deepEqual(errors,[])
    console.log('Station browser: eight workspaces, lost receipt, reload, stable retry ID and mobile audit passed')
  }
} finally {
  await browser.close()
}
