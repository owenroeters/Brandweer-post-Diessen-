// Controles uit het bouwplan, met nagemaakte antwoorden. Draaien: node test/controle.mjs
import { DatabaseSync } from 'node:sqlite';
import worker, { P2000 } from '../src/index.js';
import { van112nu, vanLiveAlarmering, vanNL, naarNL } from '../src/bronnen.js';

let fout = 0; const ok = (n, g) => { console.log((g ? 'goed  ' : 'FOUT  ') + n); if (!g) fout++; };
const MND = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const rssTijd = ms => { const p = new Date(ms).toLocaleString('sv-SE', { timeZone: 'Europe/Amsterdam' }).match(/\d+/g); return `Wed, ${p[2]} ${MND[p[1] - 1]} ${p[0]} ${p[3]}:${p[4]}:${p[5]} Z`; };
const item = (id, tekst, ms, titel = 'Met Spoed') => `<item> <guid isPermaLink="false">112-nu.nl:${id}</guid> <link>https://112-nu.nl/melding/${id}/diessen/kerkstraat/brandweer.html</link> <category>BRA</category> <title>${titel}</title> <description>${tekst}</description> <pubDate>${rssTijd(ms)}</pubDate> </item>`;
const buur = (id, tekst, ms, plek) => item(id, tekst, ms).replace('diessen/kerkstraat', plek);
const rss = (...i) => `<?xml version="1.0" encoding="utf-8"?> <rss version="2.0"> <channel> <title>Meldingen brandweer</title> ${i.join(' ')} </channel> </rss>`;
const la = (id, message, ms, capcodes, location = {}) => ({ id, message, received_at: new Date(ms).toISOString(), capcodes, location });

let A = [], X = rss(), stukA = false, tel = {}, kop = [];
globalThis.fetch = async (u, o) => {
  const h = new URL(u).host; tel[h] = (tel[h] || 0) + 1; if (o.headers.authorization) kop.push(h);
  if (h === 'livealarmering.nl') return stukA ? new Response('{}', { status: 500 }) : Response.json({ incidents: A });
  if (h === '112-nu.nl') return new Response(X);
  const q = decodeURIComponent(u); return Response.json({ response: { docs: q.includes('Kerkstraat') ? [{ straatnaam: 'Kerkstraat', woonplaatsnaam: 'Diessen', centroide_ll: 'POINT(5.17 51.47)' }] : [] } });
};
const logs = []; console.error = () => {}; const log = console.log;
function maak(sleutel = 'p2k_live_test') {
  const db = new DatabaseSync(':memory:'), st = { alarm: null, getAlarm: async () => st.alarm, setAlarm: async t => { st.alarm = t; } };
  st.sql = { exec: (q, ...v) => { const s = db.prepare(q); const R = /^\s*(SELECT|.*RETURNING)/is.test(q) ? s.all(...v) : (s.run(...v), []); return { toArray: () => R.map(r => ({ ...r })) }; } };
  let w; const d = new P2000({ storage: st, blockConcurrencyWhile: f => (w = f()) }, sleutel ? { LIVEALARMERING_SLEUTEL: sleutel } : {}); d.db = db; d.st = st; d.w = w; return d;
}
const rij = d => d.db.prepare('SELECT * FROM p2000_alerts ORDER BY id').all();
const opnieuw = d => d.db.exec('UPDATE p2000_sources SET last_attempt_at = 0');
const nu = Date.now(), T = 'P 1 BZB-01 BR woning (binnen) Kerkstraat Diessen 209232';

let d = maak(); await d.w; A = [la(1, T, nu - 120000, ['1200558', '1201544', '1201999'])]; await d.ronde(); opnieuw(d); await d.ronde();
ok('zelfde antwoord twee keer geeft geen dubbele melding', rij(d).length === 1);
ok('alleen eigen capcodes bewaard', rij(d)[0].matched_capcodes === '1200558,1201544');
ok('straat opgezocht', rij(d)[0].street === 'Kerkstraat' && rij(d)[0].latitude === 51.47);
X = rss(item(50, T, nu - 60000)); opnieuw(d); await d.ronde();
ok('zelfde tekst uit beide bronnen, 60 s na elkaar, is één melding', rij(d).length === 1);
X = rss(item(50, T, nu - 60000), item(51, T.replace('209232', '209281'), nu - 50000)); opnieuw(d); await d.ronde();
ok('ander voertuignummer blijft een aparte melding', rij(d).length === 2 && rij(d)[1].matched_capcodes === '1201583');
A.push(la(2, 'P 2 iets anders', nu - 40000, ['1201999']), la(3, 'P 2 toekomst', nu + 300000, ['1201544']), la(4, '', nu, ['1201544'])); X = rss(item(60, T + ' ', nu - 30 * 36e5)); opnieuw(d); await d.ronde();
ok('onbekende capcode, toekomst, lege tekst en te oud worden overgeslagen', rij(d).length === 2);
ok('112-nu: capcode of voertuignummer in een langer getal telt niet', !van112nu(rss(item(1, 'P 1 test 2092321 12015441', nu)))[0].caps.length);
ok('112-nu: volledige capcode en voertuignummer worden herkend', van112nu(rss(item(1, 'P 1 test 1200558 209261', nu)))[0].caps.join() === '1200558,1201583');
ok('capcode zonder voorloopnul wordt aangevuld', vanLiveAlarmering({ incidents: [la(1, 'P 1 x', nu, [723156, { code: '1201544' }])] })[0].caps.join() === '0723156,1201544');
ok('prioriteit uit de tekst, of uit "met grote spoed"', van112nu(rss(item(1, 'PRIO 3 x', nu), item(2, 'x', nu, 'Met Grote Spoed'), item(3, 'x', nu))).map(x => x.prio).join() === '3,1,2');
ok('HTML en tekens opgeschoond', van112nu(rss(item(1, 'P 1  BR &amp;amp; rook &lt;b&gt;x&lt;/b&gt; caf&eacute;', nu)))[0].tekst === 'P 1 BR & rook x café');
ok('winter- en zomertijd', naarNL(Date.parse('2026-12-23T19:34:50Z')).tijd === '20:34' && naarNL(Date.parse('2026-07-01T10:00:00Z')).tijd === '12:00' && vanNL(2026, 7, 1, 12, 0, 0) === Date.parse('2026-07-01T10:00:00Z') && vanNL(2026, 12, 23, 20, 34, 50) === Date.parse('2026-12-23T19:34:50Z'));
ok('112-nu: tijd klopt', Math.abs(van112nu(rss(item(1, 'x', nu)))[0].ms - nu) < 1000);
ok('globale locatie wordt niet als speld gebruikt', vanLiveAlarmering({ incidents: [la(1, 'x', nu, [], { precision: 'city', latitude: 51, longitude: 5 })] })[0].lat === null);

d = maak(); await d.w; stukA = true; X = rss(item(70, T, nu - 5000)); await d.ronde();
let S = d.db.prepare('SELECT * FROM p2000_sources ORDER BY source').all();
ok('valt één bron uit, dan werkt de andere en staat de fout erbij', rij(d).length === 1 && S.find(s => s.source === 'livealarmering').last_error === 'HTTP 500' && S.find(s => s.source === '112-nu').last_error === null);
stukA = false; d = maak(''); await d.w; tel = {}; await d.ronde();
ok('zonder sleutel werkt 112-nu gewoon en wordt LiveAlarmering niet aangeroepen', rij(d).length === 1 && !tel['livealarmering.nl']);
d = maak(); await d.w; tel = {}; await Promise.all([d.ronde(), d.ronde(), d.alarm()]); await d.ronde();
ok('taken tegelijk en vlak na elkaar: één aanroep per bron', tel['livealarmering.nl'] === 1 && tel['112-nu.nl'] === 1);
ok('achtergrondtaak plant zichzelf opnieuw in, zonder open scherm', d.st.alarm > Date.now() + 25000);
d = maak(); await d.w; A = [la(9, 'P 1 BZB-04 Reanimatie Kerkstraat Diessen 209232', nu - 1000, ['1201544'])]; X = rss(); await d.ronde();
ok('zorgmelding bewaard zonder straat en omschrijving', rij(d)[0].message === 'P 1 Assistentie ambulance Diessen' && !rij(d)[0].street && !JSON.stringify(rij(d)).includes('Reanimatie') && rij(d)[0].latitude === null);
const zorgrij = rij(d)[0]; ok('eigen voertuig blijft bekend bij een zorgmelding', zorgrij.units === '20-9232');
d = maak(); await d.w; A = [la(20, 'P 1 BOB-03 BR woning Kerkstraat Diessen 209261 209281', nu - 60000, ['1201583'])]; X = rss(buur(80, 'P 1 BOB-03 BR woning Kerkstraat Diessen 224041 225067', nu - 600000, 'diessen/kerkstraat'), buur(81, 'P 1 BR ergens anders 221551', nu - 600000, 'reusel/lokbossen')); await d.ronde();
ok('voertuigen van andere posten op hetzelfde adres worden toegevoegd', rij(d).length === 1 && rij(d)[0].units === '20-9261,20-9281,22-4041,22-5067');
X = rss(buur(82, 'P 1 BOB-12 (Grote BR) BR woning Kerkstraat Diessen 225183', nu - 1000, 'diessen/kerkstraat')); opnieuw(d); await d.ronde();
ok('voertuigen van een latere opschaling komen erbij', rij(d)[0].units.endsWith('22-5183') && rij(d).length === 1);
const env = { P2000: { idFromName: () => 1, get: () => ({ fetch: u => d.fetch(new Request(u)) }) } }, R = await worker.fetch(new Request('https://x/'), env), B = await R.text(), C = await (await worker.fetch(new Request('https://x/controle'), env)).text();
ok('antwoord is versleuteld en bevat de sleutel niet', !/p2k_live|Diessen/.test(B + C) && JSON.parse(B).nu > 0);
ok('sleutel gaat alleen naar LiveAlarmering', kop.length > 0 && kop.every(h => h === 'livealarmering.nl'));
ok('andere adressen geven 404', (await worker.fetch(new Request('https://x/meldingen'), env)).status === 404);
if (process.argv[2]) (await import('node:fs')).writeFileSync(process.argv[2], B);
console.log(fout ? fout + ' controle(s) fout' : 'alles goed'); process.exit(fout ? 1 : 0);
