import {worker} from './runtime.mjs'
import html from '../public/index.html'
import js from '../public/app.js'
import css from '../public/style.css'
import svg from '../public/pattern.svg'

const assets={'/index.html':html,'/app.js':js,'/style.css':css,'/pattern.svg':svg}
export default worker(path=>assets[path])
