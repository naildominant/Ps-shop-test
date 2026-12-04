const {chromium}=require('playwright');const path=require('path');const fs=require('fs');
(async()=>{const b=await chromium.launch();const pg=await b.newPage({viewport:{width:1920,height:1080},deviceScaleFactor:Number(process.argv[2]||1)});
await pg.goto('file://'+path.resolve('index.html'));await pg.evaluate(()=>document.fonts.ready);await pg.waitForTimeout(300);
fs.mkdirSync('png',{recursive:true});const n=await pg.locator('.slide').count();
for(let i=0;i<n;i++){await pg.locator('.slide').nth(i).screenshot({path:`png/Leadex_KP_2027_${String(i+1).padStart(2,'0')}.png`});}
if(process.argv[3]==='pdf'){await pg.emulateMedia({media:'print'});await pg.pdf({path:'Leadex_KP_2027.pdf',width:'1920px',height:'1080px',printBackground:true,preferCSSPageSize:true});}
// overflow check: text elements exceeding their card
const issues=await pg.evaluate(()=>{const r=[];document.querySelectorAll('.card').forEach((c,i)=>{if(c.scrollHeight>c.clientHeight+2)r.push('card overflow '+i+' '+c.textContent.trim().slice(0,30)+' '+c.scrollHeight+'>'+c.clientHeight)});
document.querySelectorAll('.slide').forEach((s,i)=>{const fb=s.querySelector('.foot').getBoundingClientRect().top;s.querySelectorAll('.abs, .card').forEach(e=>{if(e.closest('.panel'))return;const bb=e.getBoundingClientRect();if(bb.bottom>fb-8&&bb.height>0)r.push('slide '+(i+1)+' hits footer: '+e.textContent.trim().slice(0,30)+' '+Math.round(bb.bottom)+'>'+Math.round(fb))})});return r});
console.log(issues.join('\n')||'no overflow');await b.close();})();
