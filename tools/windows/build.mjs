import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import postject from 'postject'

if (process.platform !== 'win32' || process.arch !== 'x64') throw Error('Build on Windows x64')
const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '../..')
process.chdir(root)
const runtime = path.join(here, 'node_modules/node-win-x64/bin/node.exe')
const sdk = path.join(process.env['ProgramFiles(x86)'], 'Windows Kits/10/bin')
const tool =
  process.env.SIGNTOOL ||
  fs
    .readdirSync(sdk)
    .sort()
    .reverse()
    .map((v) => path.join(sdk, v, 'x64/signtool.exe'))
    .find((p) => fs.existsSync(p))
if (!tool) throw Error('Install the Windows SDK signing tools or set SIGNTOOL')
const run = (file, args) => execFileSync(file, args, { stdio: 'inherit' })
run(tool, ['verify', '/pa', runtime])
const version = JSON.parse(fs.readFileSync('package.json')).version
const nodeVersion = execFileSync(runtime, ['-v'], { encoding: 'utf8' }).trim()
const dist = 'dist'
fs.mkdirSync(dist, { recursive: true })
const name = 'LanRoom-v' + version + '-windows-x64.exe'
const exe = path.join(dist, name)
const digest = (data) => createHash('sha256').update(data).digest('hex')
const license = await fetch(
  'https://raw.githubusercontent.com/nodejs/node/' + nodeVersion + '/LICENSE',
)
const text = await license.text()
if (
  !license.ok ||
  digest(text) !== '0d3371e921ea91519c5fb046f169eb2fb3ac3a9cee53d06a7e87604425dc491b'
)
  throw Error('Unexpected Node license')
fs.writeFileSync(
  'dist/licenses.txt',
  fs.readFileSync('LICENSE', 'utf8') +
    '\n' +
    fs.readFileSync('THIRD_PARTY_NOTICES.md', 'utf8') +
    '\n' +
    text,
)
fs.writeFileSync(
  'dist/version.txt',
  'LAN Room v' + version + ' (Windows x64, Node.js ' + nodeVersion + ')',
)
await build({
  entryPoints: ['server.mjs'],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node24',
  define: { 'import.meta.url': 'undefined' },
  outfile: 'dist/main.cjs',
})
const assets = { licenses: 'dist/licenses.txt', version: 'dist/version.txt' }
for (const file of ['index.html', 'app.js', 'style.css']) assets[file] = 'public/' + file
fs.writeFileSync(
  'dist/sea.json',
  JSON.stringify({
    main: 'dist/main.cjs',
    output: 'dist/sea.blob',
    disableExperimentalSEAWarning: true,
    useSnapshot: false,
    useCodeCache: false,
    assets,
  }),
)
run(runtime, ['--experimental-sea-config', 'dist/sea.json'])
fs.copyFileSync(runtime, exe)
// The upstream signature applies only to the original runtime.
run(tool, ['remove', '/s', exe])
await postject.inject(exe, 'NODE_SEA_BLOB', fs.readFileSync('dist/sea.blob'), {
  sentinelFuse: 'NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2',
})
run(path.resolve(exe), ['--version'])
fs.writeFileSync(exe + '.sha256', digest(fs.readFileSync(exe)) + '  ' + name + '\n')
