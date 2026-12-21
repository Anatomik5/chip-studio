import {chromium} from 'playwright-core'
import {readFileSync} from 'node:fs'
const b=await chromium.launch({channel:process.env.CHIP_BROWSER??(process.platform==='win32'?'msedge':'chrome')})
try{
 const page=await b.newPage({viewport:{width:1280,height:640}})
 await page.setContent(`<style>body{margin:0;background:#0a1117;color:#f4f8fc;font:600 30px Arial;display:flex;align-items:center;height:100vh;overflow:hidden}main{padding-left:60px;width:500px;flex:none}b{color:#73e8ba}h1{font-size:78px;letter-spacing:-4px;line-height:1.03;margin:50px 0}small{color:#fec872;font:24px monospace}img{width:790px;border:1px solid #465761;border-radius:13px}</style><main><b>Chip Studio</b><h1>Build a CPU.<br>Watch it run.</h1><small>RISC-V · Verilog · C</small></main><img src="data:image/png;base64,${readFileSync('docs/images/chip.png').toString('base64')}">`)
 await page.screenshot({path:'docs/images/social.png'})
}finally{await b.close()}
