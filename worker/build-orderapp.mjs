// Вставляет worker/orderapp.src.html внутрь worker/worker.js (между метками ORDERAPP_HTML). Запуск: node worker/build-orderapp.mjs
import fs from 'node:fs'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
const d = path.dirname(fileURLToPath(import.meta.url));
const html = fs.readFileSync(path.join(d, 'orderapp.src.html'), 'utf8');
const f = path.join(d, 'worker.js'); let s = fs.readFileSync(f, 'utf8');
const a = s.indexOf('/*ORDERAPP_HTML*/'), b = s.indexOf('/*END_ORDERAPP_HTML*/');
if (a < 0 || b < 0) throw new Error('нет меток');
const next = s.slice(0, a) + '/*ORDERAPP_HTML*/' + JSON.stringify(html).split(String.fromCharCode(0x2028)).join('\\u2028').split(String.fromCharCode(0x2029)).join('\\u2029') + s.slice(b);
if (process.argv[2] === '--check') { if (next !== s) { console.error('HTML в worker.js отстал от orderapp.src.html'); process.exit(1); } } else fs.writeFileSync(f, next);
