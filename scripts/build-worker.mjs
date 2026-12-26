// Optional Sites build. The Node release needs no bundler or registry access.
import {mkdirSync,copyFileSync,existsSync} from 'node:fs'
import {execFileSync} from 'node:child_process'
mkdirSync('dist/server',{recursive:true})
if(existsSync('.openai/hosting.json')) {
  mkdirSync('dist/.openai',{recursive:true})
  copyFileSync('.openai/hosting.json','dist/.openai/hosting.json')
}
execFileSync('npm',['exec','--yes','--package=esbuild@0.28.2','--','esbuild','worker/index.mjs',
  '--platform=node','--format=esm','--target=es2022','--loader:.html=text','--loader:.css=text',
  '--loader:.svg=text','--loader:.js=text','--bundle','--outfile=dist/server/index.js'],{stdio:'inherit'})
