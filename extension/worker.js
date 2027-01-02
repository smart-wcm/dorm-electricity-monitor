importScripts('read.js');
const ENTRY='https://ssn.xjtu.edu.cn/cems/index/mobile/pay';
const PERIOD=6*3600000, timer='balance', watchdog='timeout', trial='test';
const db=chrome.storage.local, temp=chrome.storage.session;
const state=()=>db.get(['room','history','status','next','checked','testAt','testPassed','auto','threshold']);
const current=async()=> (await temp.get('job')).job;
let chain=Promise.resolve();
function queue(task){
  const result=chain.then(task);
  chain=result.catch(()=>{});
  return result;
}
async function mark(text,color='#167763'){
  await chrome.action.setBadgeBackgroundColor({color});
  await chrome.action.setBadgeText({text});
}
async function schedule(when){
  await db.set({next:when});
  await chrome.alarms.create(timer,{when});
}
async function finish(job,result){
  if((await current())?.tab!==job.tab) return;
  const s=await state(), now=Date.now(), ok=Number.isFinite(result.balance);
  const update={checked:now,status:ok?'ok':result.error||'page'};
  if(ok) {
    update.history=[...(s.history||[]),{at:now,value:result.balance,source:job.source}].slice(-400);
    if(job.source==='test') update.testPassed=now;
  }
  if(job.source==='test') update.testAt=0;
  await db.set(update);
  await temp.remove('job');
  await chrome.alarms.clear(watchdog);
  if(ok && s.auto) await schedule(now+PERIOD);
  if(!ok && s.auto && (!s.next || s.next<=now)) await schedule(now+PERIOD);
  const low=ok && result.balance<=s.threshold;
  await mark(ok?(low?'低':String(Math.floor(result.balance)).slice(0,4)):'!',low||!ok?'#bb4527':'#167763');
  // Never close a tab taken over by the user on a different site.
  try {
    const tab=await chrome.tabs.get(job.tab);
    if(tab.url?.split('?')[0]===ENTRY && ok) await chrome.tabs.remove(job.tab);
    else if(!job.manual && !tab.active && !tab.url) await chrome.tabs.remove(job.tab);
  } catch {}
}
async function start(source){
  if(await current()) return;
  const s=await state(), manual=source==='manual';
  if(!s.room || (!manual && !s.auto)) return;
  if(!manual && source!=='test' && s.next>Date.now()+1000) return;
  if(!manual && source!=='test') await schedule(Date.now()+PERIOD);
  const tab=await chrome.tabs.create({url:'about:blank',active:manual});
  const job={tab:tab.id,room:s.room,manual,source,until:Date.now()+(manual?300000:60000)};
  await temp.set({job});
  await db.set({status:'running'});
  await mark('…');
  await chrome.alarms.create(watchdog,{when:job.until});
  try {await chrome.tabs.update(tab.id,{url:ENTRY});}
  catch {await finish(job,{error:'network'});}
}
async function ready(sender){
  const job=await current();
  if(!job || sender.tab?.id!==job.tab || sender.frameId!==0 || sender.url?.split('?')[0]!==ENTRY) return;
  try {
    const [frame]=await chrome.scripting.executeScript({
      target:{tabId:job.tab,documentIds:[sender.documentId]},world:'MAIN',func:readBalance,args:[job.room]
    });
    if(frame?.result && !frame.result.waiting) await finish(job,frame.result);
  } catch { /* An authorization redirect may replace the current document. */ }
}
async function restore(){
  const job=await current(), s=await state();
  if(job){
    if(job.until<=Date.now()) await finish(job,{error:'login'});
    else await chrome.alarms.create(watchdog,{when:job.until});
    return;
  }
  if(s.status==='running') await db.set({status:'login'});
  if(!s.room || !s.auto) return;
  if(!s.next || s.next<=Date.now()) await start('startup');
  else await schedule(s.next);
}
chrome.runtime.onStartup.addListener(()=>queue(restore));
chrome.runtime.onInstalled.addListener(({reason})=>queue(async()=>{
  await restore();
  if(reason==='install') await chrome.runtime.openOptionsPage();
}));
chrome.alarms.onAlarm.addListener(({name})=>queue(async()=>{
  if(name===watchdog){
    const job=await current();
    if(job && Date.now()>=job.until) await finish(job,{error:'login'});
  } else if(name===timer) await start('alarm');
  else if(name===trial) {await db.set({testAt:0}); await start('test');}
}));
chrome.tabs.onRemoved.addListener(id=>queue(async()=>{
  const job=await current();
  if(job?.tab===id) await finish(job,{error:'closed'});
}));
async function handle(m,sender){
  if(m.type==='ready') return ready(sender);
  if(sender.url!==chrome.runtime.getURL('panel.html')) return;
  const job=await current();
  if(job && m.type==='query'){
    await chrome.tabs.update(job.tab,{active:true});
    return;
  }
  if(job) throw Error('busy');
  const s=await state();
  if(m.type==='query'){
    if(!/^[1-9]\d{0,11}$/.test(m.room) || !Number.isFinite(m.threshold) || m.threshold<0) throw Error('input');
    if(s.room!==m.room){
      await chrome.alarms.clear(trial);
      await db.set({history:[],testPassed:0,testAt:0,checked:0,next:0});
    }
    await db.set({room:m.room,auto:true,threshold:m.threshold});
    await start('manual');
  } else if(m.type==='trial' && s.auto && s.status==='ok'){
    const testAt=Date.now()+35000;
    await db.set({testAt,testPassed:0});
    await chrome.alarms.create(trial,{when:testAt});
  } else if(m.type==='pause'){
    await chrome.alarms.clear(timer);
    await chrome.alarms.clear(trial);
    await db.set({auto:false,testAt:0,next:0,status:'paused'});
    await mark('');
  }
}
chrome.runtime.onMessage.addListener((m,sender,respond)=>{
  queue(()=>handle(m,sender)).then(()=>respond(true),()=>respond(false));
  return true;
});
