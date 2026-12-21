import {mkdir,readFile,writeFile,rename} from 'node:fs/promises'
import {createHash} from 'node:crypto'

await mkdir('release',{recursive:true})
await import('./notices.mjs')
const notices = await readFile('release/NOTICES.txt', 'utf8')
const source = await readFile('dist-standalone/index.html', 'utf8')
const html = Buffer.from(source + '\n<!--\n' + notices.replaceAll('--', '- -') + '\n-->\n')
const text=html.toString()
if(!text.includes('<div id="root">')||!text.includes('<script')||/<script[^>]+\ssrc=|<link[^>]+rel="stylesheet"/i.test(text))
  throw Error('Expected a standalone HTML document with embedded code and styles.')
const file='release/chip-studio.html'
await writeFile(file+'.tmp',html)
await rename(file+'.tmp',file)
console.log(file,html.length,'bytes, SHA256',createHash('sha256').update(html).digest('hex'))
