const {chromium}=require('playwright');const path=require('path');
(async()=>{const b=await chromium.launch();const p=await b.newPage({viewport:{width:1000,height:1000}});
await p.goto('file://'+path.resolve('logo.svg'));await p.waitForTimeout(600);
await p.screenshot({path:'logo.png',omitBackground:true});await b.close()})();
