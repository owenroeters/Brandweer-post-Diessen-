// Haalt openbare P2000-meldingen van de eigen post op en versleutelt ze. Alleen het dashboard kan ze lezen.
const {webcrypto:{subtle},webcrypto}=require('crypto'),fs=require('fs');
const CAPS=['1200551','1200553','1200554','1200558','1200559','1201544','1201583','1201928'],PUB='MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAxPv1We3f82I2TaoL6xVEvOXkCJsbwomyDFHA7WT2uVlt0WjQvJ0X2NMKFuVSir/07t0WX2FkT1ajhVO4+wSgx1/0VvBQYVoGzTZaZjBQ9o66+dcPivKC+YZiWA/s5Ynwsk5Rv3Gk+SVoXL87cyKCY7qHkjW0hrywgP9EjddChHbQoK5Fvs3MTlgWtFlvQlzcH4wkirlZ2uX5/cCpYcmcjfOFEgGcOXBV0QlDFdy4yobyNvGOoz7CH/rZy0Wouw3idXsONU2jQY7xCUOn/RR58H02UmizsbTdgKE4XRhl5my0hd7sJTbDxll5hUhPSL0ETcdaqjc99K1N/kdkcokAQwIDAQAB';
const URL_='https://beta.alarmeringdroid.nl/api2/find/'+encodeURIComponent(JSON.stringify({capcodes:CAPS}));
const MED=/ambu|reani|\baed\b|til\s?hulp|\btil(len)?\b|afhijs|medisch|onwel|first resp|assist.*(ambu|zorg)/i;
function lees(j,nu=new Date()){
  const uit=[],alle=(j.meldingen||[]).flatMap(x=>[x,...(x.subitems||[])]);
  for(const x of alle){
    const c=(x.capcodes||[]).map(q=>String(q.capcode)).filter(q=>CAPS.includes(q)),d=/^(\d\d)-(\d\d)$/.exec(x.datum||'');
    if(!c.length||!d||String(x.dienstid)!=='2')continue;
    let y=nu.getUTCFullYear();if(+d[2]>nu.getUTCMonth()+2)y--;
    const med=MED.test(x.melding),plaats=String(x.plaats||'').replace(/^\d{4}[A-Z]{2}\s*/,'').replace(/^./,q=>q.toUpperCase()).replace(/ (?!aan |de |den |en |op |in |van |het )[a-z]/g,q=>q.toUpperCase());
    uit.push({id:String(x.id),datum:`${y}-${d[2]}-${d[1]}`,tijd:String(x.tijd).slice(0,5),caps:c,plaats,
      tekst:med?(/^P ?\d/.exec(x.melding)||[''])[0]+' Assistentie ambulance '+plaats:String(x.melding).slice(0,300),
      straat:med?'':String(x.straat||''),lat:med?null:+x.lat||null,lon:med?null:+x.lon||null});
  }
  return uit.sort((a,b)=>b.id-a.id).slice(0,8);
}
async function main(){
  const r=await fetch(URL_,{headers:{'user-agent':'dashboard-post-diessen'},signal:AbortSignal.timeout(20000)});if(!r.ok)throw Error('bron '+r.status);
  const m=lees(await r.json()),b=q=>Buffer.from(q).toString('base64');
  const pub=await subtle.importKey('spki',Buffer.from(PUB,'base64'),{name:'RSA-OAEP',hash:'SHA-256'},false,['encrypt']);
  const k=await subtle.generateKey({name:'AES-GCM',length:256},true,['encrypt']),i=webcrypto.getRandomValues(new Uint8Array(12));
  const d=await subtle.encrypt({name:'AES-GCM',iv:i},k,Buffer.from(JSON.stringify({t:Date.now(),m}).padEnd(6000)));
  fs.mkdirSync('uit',{recursive:true});fs.writeFileSync('uit/live.json',JSON.stringify({k:b(await subtle.encrypt('RSA-OAEP',pub,await subtle.exportKey('raw',k))),i:b(i),d:b(d)}));console.log('klaar');
}
module.exports={lees};if(require.main===module)main().catch(e=>{console.error(e.message);process.exit(1)});
