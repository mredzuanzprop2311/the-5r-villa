const headers={
  'content-type':'application/json; charset=utf-8',
  'cache-control':'no-store',
  'access-control-allow-origin':'*',
  'access-control-allow-methods':'GET, OPTIONS',
  'access-control-allow-headers':'Content-Type'
};
const json=(status,body)=>new Response(JSON.stringify(body),{status,headers});

export function parseCalendar(ics,source){
  const text=ics.replace(/\r?\n[ \t]/g,'');
  if(!/BEGIN:VCALENDAR/i.test(text)||!/END:VCALENDAR/i.test(text))throw new Error('Invalid calendar');
  const events=[];
  const date=value=>{
    const match=String(value||'').match(/^(\d{4})(\d{2})(\d{2})(?:T\d{6}Z?)?$/);
    if(!match)return '';
    const key=`${match[1]}-${match[2]}-${match[3]}`;
    const parsed=new Date(key+'T00:00:00Z');
    return Number.isFinite(+parsed)&&parsed.toISOString().slice(0,10)===key?key:'';
  };
  for(const raw of text.split('BEGIN:VEVENT').slice(1)){
    const block=raw.split('END:VEVENT')[0];
    if(/^STATUS:CANCELLED\s*$/im.test(block))continue;
    const start=date((block.match(/^DTSTART(?:;[^:]*)?:(.+)$/m)||[])[1]?.trim());
    const end=date((block.match(/^DTEND(?:;[^:]*)?:(.+)$/m)||[])[1]?.trim());
    if(!start||!end||start>=end)throw new Error('Invalid event dates');
    events.push({checkIn:start,checkOut:end,source});
  }
  const seen=new Set();
  return events.filter(e=>{const key=e.checkIn+'|'+e.checkOut;if(seen.has(key))return false;seen.add(key);return true;});
}

async function loadSource(env,source){
  const url=env[source.key];
  if(!url)throw new Error(`${source.label} calendar is not configured.`);
  const response=await fetch(url,{
    signal:AbortSignal.timeout(15000),
    headers:{accept:'text/calendar,text/plain;q=0.9,*/*;q=0.8','user-agent':'THE-5R-VILLA-Public-Calendar/3.0'},
    cf:{cacheTtl:0,cacheEverything:false}
  });
  if(!response.ok)throw new Error(`${source.label} calendar fetch failed.`);
  const reader=response.body.getReader(),decoder=new TextDecoder();
  let size=0,text='';
  try{
    while(true){
      const {done,value}=await reader.read();
      if(done)break;
      size+=value.byteLength;
      if(size>2*1024*1024){await reader.cancel();throw new Error('Calendar is too large');}
      text+=decoder.decode(value,{stream:true});
    }
    text+=decoder.decode();
  }finally{reader.releaseLock();}
  return parseCalendar(text,source.name);
}

export async function onRequestGet({env}){
  const sources=[{key:'AIRBNB_ICAL_URL',name:'airbnb',label:'Airbnb'},{key:'BOOKING_ICAL_URL',name:'booking.com',label:'Booking.com'}];
  const results=await Promise.allSettled(sources.map(source=>loadSource(env,source)));
  const failed=results.flatMap((r,i)=>r.status==='rejected'?[sources[i].label]:[]);
  const events=results.flatMap(r=>r.status==='fulfilled'?r.value:[]);
  if(!events.length&&failed.length===sources.length)return json(502,{error:'Semua feed kalendar gagal. Data terakhir dikekalkan.'});
  return json(200,{source:'Airbnb + Booking.com',complete:failed.length===0,warnings:failed.map(label=>`Sync ${label} gagal. Sila semak pautan iCal.`),count:events.length,sources:results.map((r,i)=>({source:sources[i].name,status:r.status==='fulfilled'?'ready':'error',count:r.status==='fulfilled'?r.value.length:0})),events});
}

export function onRequestOptions(){return new Response(null,{status:204,headers});}
