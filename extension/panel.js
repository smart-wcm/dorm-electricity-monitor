const el=id=>document.getElementById(id), form=document.forms[0];
const clock=t=>new Date(t).toLocaleString('zh-CN',{hour12:false});
const sources={manual:'手动',alarm:'定时',startup:'补查',test:'自动复测'};
const hints={running:'正在查询。如需登录，请在学校页面操作，完成后等待自动返回。',login:'未收到余额。请手动查询并确认学校登录和校园网。',closed:'查询页已关闭，请重试。',page:'缴费页面未就绪，请重新查询。',rejected:'学校返回 500002，请重新登录并核对本人房间。',network:'连接失败，请检查校园网。',response:'学校未返回有效余额。',paused:'已暂停，点击查询可恢复。'};
let init=false;
async function render(){
  const s=await chrome.storage.local.get(null), history=s.history||[], last=history.at(-1);
  if(!init){
    form.elements.room.value=s.room||'';
    form.elements.threshold.value=s.threshold??10;
    init=true;
  }
  el('flag').textContent=s.auto?'每 6 小时':s.room?'已暂停':'待配置';
  el('amount').textContent=last?last.value.toFixed(2):'—';
  el('last').textContent=last?clock(last.at)+' · '+sources[last.source]:'等待首次查询';
  const ok=s.status==='ok';
  el('status').textContent=ok?((last.value<=s.threshold?'余额偏低。':'')+(s.testPassed?'后台复测成功。':'查询成功。')):hints[s.status]||'填写本人 roomId 后，在学校官网完成登录。';
  el('status').className=ok&&last.value<=s.threshold||s.status&&!ok&&!['running','paused'].includes(s.status)?'warn':'';
  el('query').textContent=s.status==='running'?'查看查询页':s.room?'立即查询并启用定时':'登录学校并开始查询';
  el('next').textContent=(s.testAt?'自动复测 '+clock(s.testAt)+' · ':'')+(s.next?'下次查询 '+clock(s.next):'');
  el('test').hidden=!ok||!!s.testAt;
  el('pause').hidden=!s.auto||s.status==='running';
  el('history').replaceChildren(...history.slice(-5).reverse().map(x=>{
    const div=document.createElement('div'),b=document.createElement('b');
    div.className='line'; b.textContent='¥ '+x.value.toFixed(2);
    div.append(clock(x.at)+' · '+sources[x.source],b);return div;
  }));
}
async function send(type){
  const ok=await chrome.runtime.sendMessage({type,room:form.elements.room.value.trim(),threshold:form.elements.threshold.valueAsNumber});
  if(!ok) el('status').textContent='操作未成功，请检查输入或稍后重试。';
  else await render();
}
form.onsubmit=e=>{e.preventDefault();send('query')};
el('test').onclick=()=>send('trial');
el('pause').onclick=()=>send('pause');
chrome.storage.onChanged.addListener(render);
render();
