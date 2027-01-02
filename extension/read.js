// Runs in the official payment page. Only the numeric balance leaves the page.
// IMPORTANT: Keep readBalance completely self-contained because it is serialized into the page MAIN world.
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

async function silentFetchBalance(room, fetchFn = fetch) {
  if (!/^[1-9]\d{0,11}$/.test(String(room || ''))) return {error:'page'};
  const opts = () => ({
    credentials: 'include',
    cache: 'no-store',
    redirect: 'error',
    signal: AbortSignal.timeout(15000),
  });
  let html;
  try {
    const pageRes = await fetchFn('https://ssn.xjtu.edu.cn/cems/index/mobile/pay', opts());
    if (!pageRes || !pageRes.ok) return {needTab:true};
    html = await pageRes.text();
  } catch {
    return {error:'network'};
  }
  const parsed = parsePayPage(html);
  if (!parsed.loggedIn) return {needTab:true};
  const url = new URL('/cems/mobile/meterAccount/electricity', 'https://ssn.xjtu.edu.cn');
  url.search = new URLSearchParams({roomId: String(room), cid: parsed.cid, _: String(Date.now())});
  try {
    const res = await fetchFn(url.toString(), opts());
    if (!res || !res.ok) return {error:'network'};
    const {code, data} = await res.json();
    if (String(code) === '500002') return {needTab:true};
    if (code !== 0 || !['number', 'string'].includes(typeof data) ||
        !/^-?\d+(\.\d+)?$/.test(String(data).trim()) || !Number.isFinite(Number(data))) {
      return {error:'response'};
    }
    return {balance: Number(data), via: 'fetch'};
  } catch {
    return {error:'network'};
  }
}

async function keepAlivePing(fetchFn = fetch) {
  try {
    const res = await fetchFn('https://ssn.xjtu.edu.cn/cems/index/mobile/pay', {
      credentials: 'include',
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(15000),
    });
    if (!res || !res.ok) return {alive: false};
    const html = await res.text();
    return {alive: parsePayPage(html).loggedIn};
  } catch {
    return {alive: false, error: 'network'};
  }
}
