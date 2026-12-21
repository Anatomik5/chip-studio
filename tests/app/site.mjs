import {chromium} from 'playwright-core'
import assert from 'node:assert/strict'
import labs from '../../scripts/labs.mjs'
const b=await chromium.launch({channel:process.env.CHIP_BROWSER??(process.platform==='win32'?'msedge':'chrome')})
const base=process.argv[2]||'https://anatomik5.github.io/chip-studio/'
try{
 const p=await b.newPage(),errors=[]
 p.on('request',req=>{if(new URL(req.url()).port==='11434') errors.push('Unexpected model request')})
 p.on('pageerror',e=>errors.push(e.message))
 p.on('console',m=>{if(m.type()==='error')errors.push(m.text())})
 for(const path of ['', 'de/', 'ru/', ...labs.map(([s])=>'learn/'+s+'/')]){
   const res=await p.goto(new URL(path,base).href)
   assert.equal(res.status(),200)
   await p.locator('.cta').waitFor({timeout:8000})
   for(const width of [390,1280]){
     await p.setViewportSize({width,height:800})
     assert.ok(await p.evaluate(()=>document.body.scrollWidth<=innerWidth && Array.from(document.images).every(i=>i.naturalWidth>0)),path+' '+width)
   }
   if(path.startsWith('learn/')){
     await p.locator('summary').click()
     assert.ok(await p.locator('details p').isVisible())
   }
 }
 await p.locator('.cta').click()
 await p.getByText('Run your first CPU',{exact:false}).first().waitFor({timeout:12000})
 for(const key of ['switch-0','switch-1','welcome-cpu','walk-next','walk-next','walk-next']) await p.getByTestId(key).click()
 await p.waitForSelector('[data-testid=walk-out]:text-is("9 + 3 = 12")',{timeout:10000})
 assert.deepEqual(errors,[])
 console.log('13 pages, desktop and mobile widths, predictions, English CPU launch and 12 passed')
}finally{await b.close()}
