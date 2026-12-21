import {mkdirSync,writeFileSync,copyFileSync,readFileSync} from 'node:fs'
import labs from './labs.mjs'
const base='https://anatomik5.github.io/chip-studio/'
const repo='https://github.com/Anatomik5/chip-studio'
const out='dist-site/'
const write=(name,data)=>{mkdirSync(out+name.slice(0,name.lastIndexOf('/')+1),{recursive:true});writeFileSync(out+name,data)}
const urls=[]
function page(path,lang,title,desc,body){
 const root='../'.repeat(path.split('/').length-1)||'./'
 const url=base+path
 urls.push(url)
 const home=lang==='en'?'':lang+'/'
 const cta={en:'Launch simulator',ru:'Запустить',de:'Simulator starten'}[lang]
 const html=`<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title} | Chip Studio</title><meta name="description" content="${desc}">
<link rel="canonical" href="${url}"><meta property="og:url" content="${url}"><meta property="og:title" content="${title}"><meta property="og:description" content="${desc}"><meta property="og:image" content="${base}social.png"><meta name="twitter:card" content="summary_large_image">
${!path.startsWith('learn/')?['en','ru','de'].map(l=>'<link rel="alternate" hreflang="'+l+'" href="'+base+(l==='en'?'':l+'/')+'">').join(''):''}
<link rel="icon" href="${root}mark.svg"><link rel="stylesheet" href="${root}site.css"></head>
<body><header><a class="brand" href="${root}${home}"><img width="34" height="34" src="${root}mark.svg" alt="">Chip Studio</a><nav><a href="${root}">EN</a><a href="${root}ru/">RU</a><a href="${root}de/">DE</a><a href="${repo}">GitHub</a></nav></header>
<main>${body.replaceAll('@root/',root).replaceAll('@launch',`<a class="cta" href="${root}app/?lang=${lang==='ru'?'ru':'en'}">${cta}</a>`)}</main>
<footer><a href="${repo}/blob/main/docs/GUIDE.md">Handbook</a><a href="${repo}/discussions">Discussions</a><a href="${repo}/blob/main/LICENSE">MIT</a></footer></body></html>`
 write(path+'index.html',html)
}
for(const [lang,title,h,description,offline,lessons,first] of [
 ['en','Visual CPU simulator and RISC-V lab','Build a CPU.<br>Watch it run.','Trace a line of C through RISC-V instructions, registers and Verilog circuits. Start with two switches or design your own processor.','Download offline','Computer architecture labs','Turn on both switches, then run your first CPU. Press One step twice. If the outputs are 5 and 9, what comes next?'],
 ['ru','Симулятор процессора и лаборатория RISC-V','Соберите свой<br>процессор.','Проследите путь от строки на C до команд RISC-V, регистров и схемы Verilog. Начните с двух переключателей или спроектируйте свой процессор.','Скачать файл','Практикумы на английском','Включите оба переключателя и запустите первый процессор. Дважды нажмите «Один шаг». После 5 и 9 какое число будет следующим?'],
 ['de','CPU-Simulator für Rechnerarchitektur und RISC-V','Baue eine CPU.<br>Starte dein Programm.','Verfolge eine Zeile C bis zu RISC-V-Befehlen, Registern und Verilog-Schaltungen. Der Simulator ist auf Englisch und Russisch verfügbar.','Offline nutzen','Übungen auf Englisch','Aktiviere beide Schalter und wähle Run your first CPU. Klicke zweimal auf One step. Welche Zahl folgt auf 5 und 9?']
]){
page(lang==='en'?'':lang+'/',lang,title,description,`<section class="hero"><div><small>CHIP STUDIO &nbsp; / &nbsp; RV32I</small><h1>${h}</h1><p>${description}</p><div class="actions">@launch<a href="${repo}/releases/download/v0.3.0-beta.1/chip-studio.html">${offline}</a></div></div><img src="@root/chip.png" alt="Chip Studio · RISC-V 3D"></section>
<section class="lessons"><h2>${lessons}</h2><p>${first}</p><div class="grid">${labs.map(([slug,name])=>`<a href="@root/learn/${slug}/">${name}</a>`).join('')}</div></section>`)
}
for(const [slug,name,img,intro,task,question,answer] of labs){
 page('learn/'+slug+'/','en',name,intro,`<article><small>COMPUTER ARCHITECTURE LAB</small><h1>${name}</h1><p>${intro}</p><h2>Try it</h2><p>${task}</p>@launch <p>Use a desktop browser. If you have already finished the welcome screen, open the workspace and choose the matching lab or use a fresh browser profile.</p>
 <img src="@root/${img}.png" alt="Chip Studio workspace for ${name}"><h2>${question}</h2><details><summary>Check your prediction</summary><p>${answer}</p></details><p><a href="@root/">All experiments</a></p></article>`)
}
write('site.css',readFileSync('scripts/site.css'))
write('app/index.html',readFileSync('release/chip-studio.html'))
for(const img of ['mark.svg','social.png','chip.png','logic.png','core.png','c-to-hardware.png','pipeline.png','code.png'])copyFileSync('docs/images/'+img,out+img)
write('sitemap.xml','<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'+urls.map(u=>'<url><loc>'+u+'</loc></url>').join('')+'</urlset>')
write('.nojekyll','')
console.log(urls.length+' public pages and app built in '+out)
