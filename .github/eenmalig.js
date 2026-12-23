// eenmalig: leest per uitruk van 2026 alleen datum, tijd en voertuignummers
const B='https://www.brandweerspotters.nl',w=ms=>new Promise(r=>setTimeout(r,ms));
const haal=async p=>{const r=await fetch(B+p,{headers:{'user-agent':'dashboard-post-diessen (eenmalig)'},signal:AbortSignal.timeout(20000)});if(!r.ok)throw Error(p+' '+r.status);return r.text()};
(async()=>{const ids={};for(const v of [2604,2605,2650]){const h=await haal(`/korpsinfo/voertuig/${v}/nieuws`);for(const m of h.matchAll(/href="\/nieuws\/(\d+)"[^>]*>([\s\S]*?)<\/a>/g)){const d=/(\d\d)-(\d\d)-26 (\d\d:\d\d)/.exec(m[2]);if(d)ids[m[1]]=`2026-${d[2]}-${d[1]} ${d[3]}`}await w(1000)}
 console.log('aantal',Object.keys(ids).length);
 for(const [id,t] of Object.entries(ids)){try{const T=(await haal(`/nieuws/${id}/voertuigen`)).replace(/<script[\s\S]*?<\/script>/g,' ').replace(/<[^>]+>/g,' ');console.log('R|'+t+'|'+[...new Set(T.match(/\b\d\d-\d{4}\b(?!-)/g)||[])].join(','))}catch(e){console.log('X|'+t+'|'+e.message)}await w(1000)}})();
