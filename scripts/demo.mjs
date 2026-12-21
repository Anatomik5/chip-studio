import {chromium} from 'playwright-core'
import {pathToFileURL} from 'node:url'
import {mkdirSync} from 'node:fs'
import {execFileSync} from 'node:child_process'
const browser = await chromium.launch({channel:process.env.CHIP_BROWSER ?? (process.platform==='win32'?'msedge':'chrome'),args:['--enable-unsafe-swiftshader']})
const dir='dist-standalone/frames'
mkdirSync(dir,{recursive:true})
try {
 const p=await browser.newPage({viewport:{width:1440,height:900},colorScheme:'dark'})
 const click=id=>p.getByTestId(id).click({timeout:8000})
 let i=0
 const snap=async(ms=360)=>{
   await p.waitForTimeout(ms)
   await p.screenshot({path:dir+'/'+(i++)+'.png'})
 }
 await p.goto(pathToFileURL('release/chip-studio.html').href)
 await p.locator('.intro-shell header button').last().click()
 await snap()
 for (const id of ['switch-0','switch-1','welcome-cpu','walk-next','walk-next','lab-mode','lab-c','lab-c-build']) {await click(id);await snap()}
 for(const n of [1,2,3,4]){
   await click('lab-c-line')
   await p.getByTestId('rv-source').filter({hasText:'main.c · '+n}).waitFor()
   await snap()
 }
 await click('lab-step');await snap()
 await p.keyboard.press('Escape')
 await click('examples')
 await p.locator('.project').filter({hasText:'RISC-V'}).first().click()
 await p.waitForSelector('.react-flow__node')
 await snap(800)
 await p.click('[data-step=chip]')
 await p.waitForSelector('.chip3d[data-ready=true]')
 await click('chip-play')
 await snap(1600);await snap(900);await snap(900)
} finally { await browser.close() }
execFileSync('ffmpeg',['-loglevel','error','-y','-framerate','1','-i',dir+'/%d.png','-filter_complex','scale=960:-1:flags=lanczos,split[a][b];[a]palettegen[p];[b][p]paletteuse=dither=bayer','-loop','0','docs/images/tour.gif'])
