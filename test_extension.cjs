const test=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
const file=n=>fs.readFileSync(path.join(__dirname,'extension',n),'utf8');
const entry='https://ssn.xjtu.edu.cn/cems/index/mobile/pay';
const period=6*3600*1000;
function fixture(){
 const events={},alarms=new Map(),storage={},session={},tabs=new Map(),calls=[];
 let now=1700000000000,seq=0;
 const event=k=>({addListener:fn=>events[k]=fn});
 const area=o=>({get:async()=>({...o}),set:async x=>Object.assign(o,x),remove:async k=>delete o[k]});
 const chrome={
  storage:{local:area(storage),session:area(session)},
  runtime:{onInstalled:event('install'),onStartup:event('startup'),onMessage:event('msg'),getURL:p=>'chrome-extension://test/'+p},
  alarms:{onAlarm:event('alarm'),clear:async n=>alarms.delete(n),create:async(n,x)=>alarms.set(n,x.when)},
  tabs:{create:async opts=>{const tab={...opts,id:++seq};tabs.set(seq,tab);return tab},update:async(id,v)=>Object.assign(tabs.get(id),v),get:async i=>tabs.get(i),remove:async i=>tabs.delete(i),onRemoved:event('close')},
  action:{setBadgeText:async()=>{},setBadgeBackgroundColor:async()=>{}},
  scripting:{executeScript:async ({func,args,target})=>{
    const w={loginUrl:'',cid:'a'.repeat(32)};
    const balance=await vm.runInNewContext('('+func.toString()+')(room)',{
      room:args[0],window:w,location:new URL(entry),URL,URLSearchParams,AbortSignal,
      fetch:async (url,options)=>{calls.push({url,options});return {ok:true,json:async()=>({code:0,data:7.20})}}
    });
    return [{result:balance}];
  }}
 };
 const ctx=vm.createContext({chrome,Date:{now:()=>now},importScripts:n=>vm.runInContext(file(n),ctx)});
 vm.runInContext(file('worker.js'),ctx);
 const send=(type,sender={url:chrome.runtime.getURL('panel.html')})=>new Promise(r=>events.msg({type,room:'123',threshold:10},sender,r));
 const ready=(id=session.job.tab,url=entry+'?code=fake')=>send('ready',{url,tab:{id},frameId:0,documentId:'doc'});
 const advance=async n=>{now+=n;for(const [name,t] of alarms)if(t<=now){alarms.delete(name);await events.alarm({name})}};
 return {events,send,ready,advance,session,storage,alarms,tabs,calls,now:()=>now};
}
test('manual, 35s alarm, 6h alarm, no credentials stored',async()=>{
 const f=fixture();
 assert.ok(await f.send('query'));
 await f.ready();
 assert.equal(f.tabs.size,0);
 assert.equal(f.storage.history[0].value,7.2);
 assert.equal(f.alarms.get('balance'),f.now()+period);
 await f.send('trial');await f.advance(35000);await f.ready();
 assert.equal(f.storage.history[1].source,'test');
 await f.advance(period-2000);assert.equal(f.tabs.size,0);
 await f.advance(2000);assert.equal(f.tabs.size,1);await f.ready();
 assert.equal(f.storage.history[2].source,'alarm');
 assert.equal(f.calls.length,3);
 for(const {url,options} of f.calls){
  assert.equal(url.origin+url.pathname,'https://ssn.xjtu.edu.cn/cems/mobile/meterAccount/electricity');
  assert.equal(url.searchParams.get('roomId'),'123');assert.equal(options.redirect,'error');
 }
 assert.ok(!JSON.stringify(f.storage).includes('a'.repeat(32)));
});
test('startup catch-up once and paused state',async()=>{
 const f=fixture();await f.send('query');await f.ready();
 f.alarms.clear();await f.advance(2*period);
 await f.events.startup();await f.events.startup();assert.equal(f.tabs.size,1);
 await f.ready();assert.equal(f.storage.history[1].source,'startup');
 await f.send('pause');await f.advance(period);await f.events.startup();assert.equal(f.tabs.size,0);
});
test('foreign tab, redirect timeout and previous history',async()=>{
 const f=fixture();await f.send('query');await f.ready();await f.advance(period);
 await f.ready(99);await f.ready(f.session.job.tab,'https://example.org/');
 assert.equal(f.calls.length,1);await f.advance(60001);
 assert.equal(f.storage.status,'login');assert.equal(f.storage.history.length,1);
});
test('bad data never recorded as zero',async()=>{
 for(const data of [null,'',false,NaN,'wrong']){
 const ctx={room:'12',location:new URL(entry),window:{loginUrl:'',cid:'b'.repeat(32)},URL,URLSearchParams,AbortSignal,fetch:async()=>({ok:true,json:async()=>({code:0,data})})};
 assert.equal((await vm.runInNewContext(file('read.js')+'\nreadBalance(room)',ctx)).error,'response');
 }
});
