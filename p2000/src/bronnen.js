// Bronnen en omzetters. Elke bron levert hetzelfde formaat:
// { bron, sleutel, ms, tekst, caps, plaats, straat, lat, lon, prio }

export const CAPCODES = {
  1200551: 'Chauffeurs HA', 1200553: 'Bevelvoerders', 1200554: 'Chauffeurs', 1200558: 'Groep 1',
  1200559: 'Postalarm', 1201544: 'TS 9232', 1201583: 'HA 9281', 1201928: 'Lichtkrant'
};
// 112-nu vermeldt geen capcodes maar voertuignummers; die horen bij deze capcodes
export const VOERTUIGEN = { 209232: '1201544', 209281: '1201583', 209261: '1201583' };

const EXACT = ['exact', 'address', 'street', 'house_number', 'building', 'gps'];
const PRIO = /\b(?:P|PRIO(?:RITEIT)?)\s*[-:]?\s*([1-5])\b/iu;
const getal = v => { const n = typeof v === 'string' && v.trim() ? +v : v; return typeof n === 'number' && isFinite(n) && n !== 0 ? n : null; };

export const net = s => String(s || '').trim().replace(/^./, q => q.toUpperCase()).replace(/ (?!aan |de |den |en |op |in |van |het )[a-z]/g, q => q.toUpperCase());
export const zevental = c => /^\d{1,7}$/.test(String(c).trim()) ? String(c).trim().padStart(7, '0') : '';
export const prioriteit = (t, extra = '') => { const m = PRIO.exec(t); return m ? +m[1] : /met grote spoed/i.test(extra) ? 1 : 2; };
// kleine letters, leestekens worden spaties; prioriteit en voertuignummers blijven staan
export const gelijk = t => String(t).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

// alle gealarmeerde voertuigen in een bericht, ook van andere posten: 209232 wordt 20-9232
export const eenheden = t => [...new Set([...String(t).matchAll(/(?<![\d-])(\d\d)-?(\d{4})(?![\d-])/g)].map(m => m[1] + '-' + m[2]))].filter(e => +e.slice(0, 2) >= 1 && +e.slice(0, 2) <= 27);
export const slak = t => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

export function schoneTekst(t) {
  const E = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', eacute: 'é', euml: 'ë', iuml: 'ï', ouml: 'ö', uuml: 'ü' };
  const uit = s => s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (h, c) => { try { return c[0] === '#' ? String.fromCodePoint(/^#x/i.test(c) ? parseInt(c.slice(2), 16) : +c.slice(1)) : E[c.toLowerCase()] ?? h; } catch { return ' '; } });
  return uit(uit(String(t || '').replace(/^<!\[CDATA\[|\]\]>$/g, '')).replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
}

// Nederlandse kloktijd naar een echt tijdstip, in zomer- en wintertijd
export function vanNL(j, m, d, u, min, s) {
  const doel = Date.UTC(j, m - 1, d, u, min, s);
  const wijst = ms => { const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Amsterdam', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric', hourCycle: 'h23' }).formatToParts(new Date(ms)).map(q => [q.type, +q.value])); return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second); };
  const t = doel - (wijst(doel) - doel);
  return t - (wijst(t) - doel);
}
export function naarNL(ms) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Amsterdam', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(ms)).map(q => [q.type, q.value]));
  return { datum: `${p.year}-${p.month}-${p.day}`, tijd: `${p.hour}:${p.minute}` };
}

export function vanLiveAlarmering(j) {
  if (!Array.isArray(j?.incidents)) throw new Error('onverwacht antwoord');
  return j.incidents.map(x => {
    const l = x.location || {}, tekst = String(x.message || '').replace(/\s+/g, ' ').trim(), goed = EXACT.includes(String(l.precision || '').toLowerCase());
    return {
      bron: 'livealarmering', sleutel: x.id == null ? '' : String(x.id), ms: Date.parse(x.received_at || x.updated_at || ''), tekst,
      caps: [...new Set((x.capcodes || []).map(c => zevental(c && typeof c === 'object' ? c.capcode ?? c.code ?? '' : c)).filter(Boolean))],
      plaats: net(l.city), straat: net(l.street || ''), lat: goed ? getal(l.latitude) : null, lon: goed ? getal(l.longitude) : null, prio: prioriteit(tekst)
    };
  });
}

export function van112nu(xml) {
  if (!/<rss[\s>]/i.test(xml)) throw new Error('onverwacht antwoord');
  const M = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
  return [...xml.matchAll(/<item[\s>][\s\S]*?<\/item>/gi)].map(([it]) => {
    const veld = n => schoneTekst((new RegExp(`<${n}(?:\\s[^>]*)?>([\\s\\S]*?)</${n}>`, 'i').exec(it) || [])[1]);
    const titel = veld('title'), tekst = veld('description') || titel, link = veld('link'), datum = veld('pubDate'), alles = ' ' + titel + ' ' + tekst + ' ';
    // de tijden dragen het label Z (UTC), maar zijn in werkelijkheid Nederlandse tijd
    const d = /(\d{1,2}) (\w{3})\w* (\d{4}) (\d\d):(\d\d):(\d\d)/.exec(datum), ms = d ? vanNL(+d[3], M.indexOf(d[2].toLowerCase()) + 1, +d[1], +d[4], +d[5], +d[6]) : NaN;
    const staat = n => new RegExp(`(?<!\\d)${n}(?!\\d)`).test(alles), caps = new Set();
    for (const c of Object.keys(CAPCODES)) { const lang = zevental(c), kort = lang.replace(/^0+/, ''); if (staat(lang) || (kort.length >= 6 && staat(kort))) caps.add(lang); }
    for (const [v, c] of Object.entries(VOERTUIGEN)) if (staat(v) || staat(v.slice(0, 2) + '-' + v.slice(2))) caps.add(c);
    const w = /\/melding\/\d+\/([^/]+)\/(?:([^/]+)\/)?/.exec(link) || [], plek = w[1] && w[2] ? w[1] + '/' + w[2] : '', los = q => q && !/\.html$/.test(q) ? net(q.replace(/-/g, ' ')) : '';
    return { bron: '112-nu', sleutel: link || [veld('guid'), datum, titel].join('|'), ms, tekst, plek, caps: [...caps], plaats: los(w[1]), straat: '', lat: null, lon: null, prio: prioriteit(tekst, titel) };
  });
}
