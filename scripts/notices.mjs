import { readFileSync, readdirSync, writeFileSync } from 'node:fs'

const json = path => JSON.parse(readFileSync(path, 'utf8'))
const { devDependencies } = json('package.json')
const packages = new Set(Object.keys(devDependencies).filter(name =>
  /^@(codemirror|lezer|fontsource|xyflow)\//.test(name) ||
  ['react', 'react-dom', 'three', 'elkjs', 'fflate'].includes(name)))
const notices = ['Chip Studio · browser dependencies', readFileSync('LICENSE', 'utf8'),
  'Eclipse Layout Kernel (elkjs) source: https://github.com/kieler/elkjs and https://www.npmjs.com/package/elkjs/v/0.9.3']
for (const name of packages) {
  const dir = 'node_modules/' + name
  const pkg = json(dir + '/package.json')
  for (const dep of Object.keys(pkg.dependencies ?? {})) {
    if (!dep.startsWith('@types/')) packages.add(dep)
  }
  const file = readdirSync(dir).find(f => /^licen[cs]e(\.md|\.txt)?$/i.test(f))
  if (!file) throw Error('Missing license for ' + name)
  notices.push(name + ' ' + pkg.version + '\n' + readFileSync(dir + '/' + file, 'utf8').trim())
}
writeFileSync('release/NOTICES.txt', notices.join('\n\n'))
