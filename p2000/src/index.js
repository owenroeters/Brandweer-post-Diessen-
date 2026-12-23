// P2000-server van Post Diessen. Informatiescherm, geen vervanging van de officiële alarmering.
import { CAPCODES, vanLiveAlarmering, van112nu, gelijk, naarNL, eenheden, slak } from './bronnen.js';

const SITE = 'https://owenroeters.github.io';
const PUB = 'MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAxPv1We3f82I2TaoL6xVEvOXkCJsbwomyDFHA7WT2uVlt0WjQvJ0X2NMKFuVSir/07t0WX2FkT1ajhVO4+wSgx1/0VvBQYVoGzTZaZjBQ9o66+dcPivKC+YZiWA/s5Ynwsk5Rv3Gk+SVoXL87cyKCY7qHkjW0hrywgP9EjddChHbQoK5Fvs3MTlgWtFlvQlzcH4wkirlZ2uX5/cCpYcmcjfOFEgGcOXBV0QlDFdy4yobyNvGOoz7CH/rZy0Wouw3idXsONU2jQY7xCUOn/RR58H02UmizsbTdgKE4XRhl5my0hd7sJTbDxll5hUhPSL0ETcdaqjc99K1N/kdkcokAQwIDAQAB'; // openbare sleutel: hiermee kun je alleen versleutelen, niet lezen
const WACHT = 30000;
// bij zorgmeldingen worden straat en omschrijving niet bewaard
const ZORG = /ambu|reani|\baed\b|til\s?hulp|\btil(len)?\b|afhijs|medisch|onwel|first resp/i;
const b64 = q => { let t = ''; for (const x of new Uint8Array(q)) t += String.fromCharCode(x); return btoa(t); };
const sha = async t => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(t)))].map(x => x.toString(16).padStart(2, '0')).join('');

async function haal(u, kop = {}) {
  const r = await fetch(u, { headers: { 'user-agent': 'dashboard-post-diessen', ...kop }, signal: AbortSignal.timeout(4000) });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return r;
}
const BRONNEN = {
  livealarmering: async env => {
    const k = String(env.LIVEALARMERING_SLEUTEL || '').trim();
    if (!k) throw new Error('geen sleutel ingesteld');
    return vanLiveAlarmering(await (await haal(`https://livealarmering.nl/api/v1/incidents?capcodes=${Object.keys(CAPCODES).join(',')}&hours=24&limit=500`, { authorization: 'Bearer ' + k })).json());
  },
  '112-nu': async () => van112nu(await (await haal('https://112-nu.nl/brandweer/rss')).text())
};

export class P2000 {
  constructor(ctx, env) {
    this.ctx = ctx; this.env = env; this.sql = ctx.storage.sql; this.bezig = null; this.klaar = null;
    ctx.blockConcurrencyWhile(async () => {
      this.sql.exec(`CREATE TABLE IF NOT EXISTS p2000_capcodes (capcode TEXT PRIMARY KEY, description TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1)`);
      this.sql.exec(`CREATE TABLE IF NOT EXISTS p2000_alerts (id INTEGER PRIMARY KEY AUTOINCREMENT, source TEXT NOT NULL, source_key TEXT NOT NULL UNIQUE, text_key TEXT NOT NULL, alerted_at INTEGER NOT NULL, priority INTEGER NOT NULL DEFAULT 2, message TEXT NOT NULL, matched_capcodes TEXT NOT NULL, street TEXT, city TEXT, latitude REAL, longitude REAL, created_at INTEGER NOT NULL)`);
      if (!this.sql.exec('PRAGMA table_info(p2000_alerts)').toArray().some(k => k.name === 'units')) this.sql.exec(`ALTER TABLE p2000_alerts ADD COLUMN units TEXT NOT NULL DEFAULT ''`);
      // tijdelijk: berichten van andere posten, om bij een eigen melding alle voertuigen te kunnen tonen
      this.sql.exec(`CREATE TABLE IF NOT EXISTS p2000_buren (sleutel TEXT PRIMARY KEY, plek TEXT NOT NULL, ms INTEGER NOT NULL, units TEXT NOT NULL)`);
      this.sql.exec(`CREATE INDEX IF NOT EXISTS p2000_tijd ON p2000_alerts (alerted_at)`);
      this.sql.exec(`CREATE TABLE IF NOT EXISTS p2000_sources (source TEXT PRIMARY KEY, last_attempt_at INTEGER, last_success_at INTEGER, last_error TEXT)`);
      const C = Object.keys(CAPCODES);
      if (this.sql.exec('SELECT COUNT(*) AS n FROM p2000_capcodes WHERE active = 1').toArray()[0].n !== C.length || C.some(c => !this.sql.exec('SELECT 1 AS x FROM p2000_capcodes WHERE capcode = ? AND active = 1', c).toArray().length)) {
        this.sql.exec('UPDATE p2000_capcodes SET active = 0');
        for (const c of C) this.sql.exec('INSERT INTO p2000_capcodes (capcode, description) VALUES (?, ?) ON CONFLICT(capcode) DO UPDATE SET description = excluded.description, active = 1', c, CAPCODES[c]);
      }
      if (!(await ctx.storage.getAlarm())) await ctx.storage.setAlarm(Date.now() + 500);
    });
  }

  // achtergrondtaak: loopt elke 30 seconden door, ook als er geen scherm open staat
  async alarm() {
    await this.ctx.storage.setAlarm(Date.now() + WACHT);
    try { await this.ronde(); } catch (e) { console.log('ronde: ' + e.message); }
  }

  ronde() { return this.bezig ??= this.controleer().finally(() => { this.bezig = null; }); }

  async controleer() {
    const nieuw = [];
    const klaar = await Promise.all(Object.entries(BRONNEN).map(async ([naam, lees]) => {
      const nu = Date.now(), s = this.sql.exec('SELECT last_attempt_at AS a FROM p2000_sources WHERE source = ?', naam).toArray()[0];
      if (s?.a && nu - s.a < WACHT - 2000) return [];
      this.sql.exec('INSERT INTO p2000_sources (source, last_attempt_at) VALUES (?, ?) ON CONFLICT(source) DO UPDATE SET last_attempt_at = excluded.last_attempt_at', naam, nu);
      try { const L = await lees(this.env); this.sql.exec('UPDATE p2000_sources SET last_success_at = ?, last_error = NULL WHERE source = ?', Date.now(), naam); return L; }
      catch (e) { this.sql.exec('UPDATE p2000_sources SET last_error = ? WHERE source = ?', String(e.name === 'TimeoutError' ? 'geen antwoord binnen 4 seconden' : e.message).slice(0, 200), naam); return []; }
    }));
    for (const x of klaar.flat().filter(x => x.ms).sort((a, b) => a.ms - b.ms)) { const id = await this.bewaar(x); if (id) nieuw.push([id, x]); }
    this.klaar = null;
    for (const [id, x] of nieuw) await this.zoekPlek(id, x); // pas nadat de melding al zichtbaar is
    this.buren(klaar.flat());
    if (nieuw.length) this.sql.exec('DELETE FROM p2000_alerts WHERE alerted_at < ?', Date.now() - 400 * 864e5);
  }

  // zelfde straat en plaats, van 2 uur ervoor tot 6 uur erna: dan hoort het voertuig bij dezelfde inzet
  buren(L, nu = Date.now()) {
    for (const x of L) if (x.plek && x.ms && x.ms <= nu + 120000 && !ZORG.test(x.tekst)) {
      const e = eenheden(x.tekst);
      if (e.length && !this.sql.exec('SELECT 1 AS x FROM p2000_buren WHERE sleutel = ?', x.sleutel).toArray().length) this.sql.exec('INSERT INTO p2000_buren (sleutel, plek, ms, units) VALUES (?, ?, ?, ?)', x.sleutel, x.plek, x.ms, e.join());
    }
    if (this.sql.exec('SELECT 1 AS x FROM p2000_buren WHERE ms < ? LIMIT 1', nu - 9 * 36e5).toArray().length) this.sql.exec('DELETE FROM p2000_buren WHERE ms < ?', nu - 9 * 36e5);
    for (const r of this.sql.exec(`SELECT id, alerted_at AS ms, street, city, units FROM p2000_alerts WHERE alerted_at > ? AND street <> '' AND city <> ''`, nu - 7 * 36e5).toArray()) {
      const al = r.units.split(',').filter(Boolean), samen = [...new Set([...al, ...this.sql.exec('SELECT units FROM p2000_buren WHERE plek = ? AND ms BETWEEN ? AND ? ORDER BY ms', slak(r.city) + '/' + slak(r.street), r.ms - 2 * 36e5, r.ms + 6 * 36e5).toArray().flatMap(b => b.units.split(','))])];
      if (samen.length > al.length) { this.sql.exec('UPDATE p2000_alerts SET units = ? WHERE id = ?', samen.join(), r.id); this.klaar = null; }
    }
  }

  // filtert, ontdubbelt en bewaart; geeft het nummer van een nieuwe melding terug
  async bewaar(x, nu = Date.now()) {
    if (!x.tekst || !x.sleutel || !Number.isFinite(x.ms) || !x.caps.length || x.ms > nu + 120000 || (x.bron === '112-nu' && x.ms < nu - 864e5)) return 0;
    const actief = new Set(this.sql.exec('SELECT capcode FROM p2000_capcodes WHERE active = 1').toArray().map(r => r.capcode)), caps = x.caps.filter(c => actief.has(c)).sort();
    if (!caps.length) return 0;
    const sk = await sha(x.bron + '|' + x.sleutel), tk = await sha(gelijk(x.tekst));
    if (this.sql.exec('SELECT 1 AS x FROM p2000_alerts WHERE source_key = ?', sk).toArray().length) return 0;
    for (const r of this.sql.exec('SELECT id, matched_capcodes AS c FROM p2000_alerts WHERE source <> ? AND text_key = ? AND alerted_at BETWEEN ? AND ?', x.bron, tk, x.ms - 90000, x.ms + 90000).toArray()) {
      const al = r.c.split(','); if (!al.some(c => caps.includes(c))) continue;
      const samen = [...new Set([...al, ...caps])].sort().join();
      if (samen !== r.c) { this.sql.exec('UPDATE p2000_alerts SET matched_capcodes = ? WHERE id = ?', samen, r.id); this.klaar = null; }
      return 0;
    }
    const z = ZORG.test(x.tekst);
    return this.sql.exec('INSERT INTO p2000_alerts (source, source_key, text_key, alerted_at, priority, message, matched_capcodes, street, city, latitude, longitude, created_at, units) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?) RETURNING id',
      x.bron, sk, tk, x.ms, x.prio, z ? this.zorg(x.prio, x.plaats) : x.tekst.slice(0, 400), caps.join(), z ? '' : x.straat || '', x.plaats || '', z ? null : x.lat, z ? null : x.lon, nu, eenheden(x.tekst).join()).toArray()[0].id;
  }
  zorg(prio, plaats) { return `P ${prio} Assistentie ambulance ${plaats || ''}`.trim(); }

  // straat en plaats opzoeken bij het Kadaster; alleen goed als beide echt in de tekst staan
  async zoekPlek(id, x) {
    try {
      const t = x.tekst.replace(/\([^)]*\)/g, ' ').replace(/(\s+\d{6})+\s*$/, '').replace(/\s+/g, ' ').trim(), k = ' ' + t.toLowerCase() + ' ';
      const j = await (await haal('https://api.pdok.nl/bzk/locatieserver/search/v3_1/free?rows=10&fq=type:weg&fl=straatnaam,woonplaatsnaam,centroide_ll&q=' + encodeURIComponent(t.split(' ').slice(-6).join(' ')))).json();
      const d = j.response.docs.filter(q => k.includes(' ' + String(q.straatnaam).toLowerCase() + ' ') && k.includes(' ' + String(q.woonplaatsnaam).toLowerCase() + ' ')).sort((a, b) => b.straatnaam.length - a.straatnaam.length)[0];
      if (!d) return;
      const c = d.centroide_ll.match(/[\d.]+/g);
      if (ZORG.test(x.tekst)) this.sql.exec('UPDATE p2000_alerts SET city = ?, message = ? WHERE id = ?', d.woonplaatsnaam, this.zorg(x.prio, d.woonplaatsnaam), id);
      else this.sql.exec('UPDATE p2000_alerts SET street = ?, city = ?, latitude = COALESCE(latitude, ?), longitude = COALESCE(longitude, ?) WHERE id = ?', d.straatnaam, d.woonplaatsnaam, +c[1], +c[0], id);
      this.klaar = null;
    } catch (e) { console.log('locatie: ' + e.message); }
  }

  status() { return this.sql.exec('SELECT * FROM p2000_sources ORDER BY source').toArray(); }

  // het scherm leest alleen de database, versleuteld met de openbare sleutel van het dashboard
  async antwoord() {
    if (!this.klaar) {
      const B = this.status(), m = this.sql.exec('SELECT * FROM p2000_alerts WHERE alerted_at > ? ORDER BY alerted_at DESC, id DESC LIMIT 40', Date.now() - 45 * 864e5).toArray().map(r => ({ id: 'S' + r.id, start: r.alerted_at, ...naarNL(r.alerted_at), caps: r.matched_capcodes.split(','), eenheden: r.units.split(',').filter(Boolean), plaats: r.city, straat: r.street, lat: r.latitude, lon: r.longitude, tekst: r.message }));
      const o = JSON.stringify({ t: Math.max(0, ...B.map(b => b.last_success_at || 0)), server: 1, bronnen: Object.fromEntries(B.map(b => [b.source, !b.last_error])), m });
      const s = crypto.subtle, pub = await s.importKey('spki', Uint8Array.from(atob(PUB), c => c.charCodeAt(0)), { name: 'RSA-OAEP', hash: 'SHA-256' }, false, ['encrypt']);
      const k = await s.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt']), i = crypto.getRandomValues(new Uint8Array(12));
      const d = await s.encrypt({ name: 'AES-GCM', iv: i }, k, new TextEncoder().encode(o.padEnd(Math.ceil(o.length / 4000) * 4000)));
      this.klaar = { k: b64(await s.encrypt('RSA-OAEP', pub, await s.exportKey('raw', k))), i: b64(i), d: b64(d) };
    }
    return { ...this.klaar, nu: Date.now() };
  }

  async fetch(req) {
    const p = new URL(req.url).pathname;
    if (p === '/controle') return Response.json({ bronnen: this.status().map(b => ({ bron: b.source, laatst_gelukt: b.last_success_at ? new Date(b.last_success_at).toISOString() : null, fout: b.last_error })), meldingen: this.sql.exec('SELECT COUNT(*) AS n FROM p2000_alerts').toArray()[0].n });
    return Response.json(await this.antwoord());
  }
}

const server = env => env.P2000.get(env.P2000.idFromName('diessen'));
export default {
  async fetch(req, env) {
    const h = { 'access-control-allow-origin': SITE, 'cache-control': 'no-store', 'content-type': 'application/json', 'x-content-type-options': 'nosniff' }, p = new URL(req.url).pathname;
    if (req.method !== 'GET' || !['/', '/controle'].includes(p)) return new Response('{}', { status: 404, headers: h });
    try { return new Response(await (await server(env).fetch('https://p2000' + p)).text(), { headers: h }); }
    catch (e) { console.log(e.message); return new Response('{"fout":"niet bereikbaar"}', { status: 503, headers: h }); }
  },
  // vangnet: zorgt dat de achtergrondtaak blijft lopen
  async scheduled(_, env) { await server(env).fetch('https://p2000/controle'); }
};
