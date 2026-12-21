import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {chromium} from 'playwright-core'

const browser=await chromium.launch({channel:process.env.CHIP_BROWSER??(process.platform==='win32'?'msedge':'chrome')})
const problems=[]
try{
  for(const restricted of [false,true]){
    const page=await browser.newPage({offline:true,viewport:restricted?{width:1024,height:768}:{width:1280,height:720}})
    page.setDefaultTimeout(15000)
    page.on('console',m=>{if(m.type()==='error')problems.push(m.text())})
    page.on('pageerror',e=>problems.push(e.message))
    page.on('request',req=>{if(/^https?:/.test(req.url()))problems.push('Unexpected network request')})
    if(restricted)await page.addInitScript(()=>Object.defineProperty(window,'localStorage',{get(){throw new DOMException('Disabled','SecurityError')}}))
    await page.goto(new URL('../../release/chip-studio.html',import.meta.url).href)
    const by=id=>page.getByTestId(id),click=id=>by(id).click()
    await click('switch-0');await click('switch-1')
    assert.equal(await by('lamp').getAttribute('data-on'),'true')
    if(restricted)await page.locator('.intro-shell header button').last().click()
    await click('welcome-cpu')
    await click('walk-next')
    await page.waitForSelector('[data-testid=walk-out]:text-is("0 + 5 = 5")')
    await click('lab-mode')
    await by('lab-speed').selectOption('500')
    await click('lab-c');await click('lab-c-run')
    await page.waitForSelector('[data-testid=lab-out]:text-is("15")')
    await page.waitForSelector('[data-testid=rv-decode]:has-text("ECALL")')
    await page.keyboard.press('Escape')
    await click('home-learn');await click('study-files')
    const downloading=page.waitForEvent('download')
    await click('study-save')
    const saved=JSON.parse(await readFile(await (await downloading).path(),'utf8'))
    assert.equal(saved.format,'chip-studio-course-v1')
    const load=data=>by('study-input').setInputFiles({name:'sample.chipcourse',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(data))})
    await load({format:'broken'})
    await page.locator('.project-shelf [role=status]').waitFor()
    assert.equal(await by('study-preview').count(),0)
    saved.course.name='Orbit-8';saved.course.last='kit'
    await load(saved)
    await by('study-preview').filter({hasText:'Orbit-8'}).waitFor()
    assert.equal(await by('course-workspace').count(),0)
    await click('study-restore');await by('course-workspace').waitFor()
    await click('study-undo')
    assert.equal(await by('course-workspace').count(),0)
    if(!restricted)assert.equal(await page.evaluate(()=>localStorage.getItem('chip-cpu-lab-v1')),null)
    await page.close()
    console.log('Offline CPU, C and course transfer passed. Storage blocked:',restricted)
  }
  assert.deepEqual(problems,[])
}finally{await browser.close()}
