// Runs in the official payment page. Only the numeric balance leaves the page.
async function readBalance(room) {
  if (location.origin !== 'https://ssn.xjtu.edu.cn' ||
      location.pathname !== '/cems/index/mobile/pay' ||
      !/^[1-9]\d{0,11}$/.test(room)) return {error:'page'};
  if (window.loginUrl) return {waiting:true};
  if (window.loginUrl !== '' || !/^[a-f\d]{32}$/i.test(window.cid || '')) return {error:'page'};
  const url=new URL('/cems/mobile/meterAccount/electricity', location.origin);
  url.search=new URLSearchParams({roomId:room,cid:window.cid,_:Date.now()});
  try {
    const res=await fetch(url,{cache:'no-store',redirect:'error',signal:AbortSignal.timeout(15000)});
    if(!res.ok) return {error:'network'};
    const {code,data}=await res.json();
    if(String(code)==='500002') return {error:'rejected'};
    if(code!==0 || !['number','string'].includes(typeof data) ||
       !/^-?\d+(\.\d+)?$/.test(String(data).trim()) || !Number.isFinite(Number(data))) return {error:'response'};
    return {balance:Number(data)};
  } catch {return {error:'network'};}
}
