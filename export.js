// Descargar una ruta en KML, KMZ o GPX. Mismo contenido que app/lib/geofiles.dart: si cambia uno, mirar el otro.
import { inclColor } from './geo.js';

const esc = s => String(s ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const attr = s => esc(s).replace(/"/g, '&quot;');

/** Color de KML: aabbggrr. */
function kmlColor(angle) {
  const c = inclColor(angle);
  const rgb = c[0] === '#' ? [1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16)) : c.match(/\d+/g).map(Number);
  return `ff${rgb.reverse().map(v => v.toString(16).padStart(2, '0')).join('')}`;
}

export function safeName(s) {
  return s.toLowerCase().replace(/[^a-z0-9áéíóúñü]+/g, '-').replace(/^-|-$/g, '') || 'ruta';
}

const flips = r => r.events.filter(e => e.type === 1);
const place = (name, p, extra = '') =>
  `<Placemark><name>${esc(name)}</name>${extra}<Point><coordinates>${p.lon},${p.lat},${p.alt ?? 0}</coordinates></Point></Placemark>`;

/** r: título, autor…, pts (t, lat, lon, alt, roll, pitch, volts, incl), events y photos. */
export function buildKml(r, photoName = p => p.src) {
  const long = r.meters < 1000 ? `${Math.round(r.meters)} m` : `${(r.meters / 1000).toFixed(2).replace('.', ',')} km`;
  const out = ['<?xml version="1.0" encoding="UTF-8"?>', '<kml xmlns="http://www.opengis.net/kml/2.2">',
    `<Document><name>${esc(r.title)}</name>`,
    `<description>${esc(`${r.author} · ${r.car ? `${r.car} · ` : ''}${long} · +${Math.round(r.gain)} m · ${r.rollovers} vuelcos. Exportado desde CrawlerTrack.`)}</description>`];
  // Tramos agrupados por color de inclinación (cada 5°)
  let seg = [], bucket = null;
  const flush = () => {
    if (seg.length < 2) return;
    out.push(`<Placemark><name>${bucket * 5}°–${bucket * 5 + 5}°</name><Style><LineStyle><color>${kmlColor(bucket * 5 + 2.5)}</color><width>5</width></LineStyle></Style>`
      + '<LineString><tessellate>1</tessellate><altitudeMode>clampToGround</altitudeMode><coordinates>'
      + seg.map(p => `${p.lon.toFixed(7)},${p.lat.toFixed(7)},${(p.alt ?? 0).toFixed(1)}`).join(' ')
      + '</coordinates></LineString></Placemark>');
  };
  for (const p of r.pts) {
    const b = Math.min(9, Math.floor(Math.abs(p.incl || 0) / 5));
    if (bucket != null && b !== bucket) {
      flush();
      seg = [seg[seg.length - 1]];
    }
    bucket = b;
    seg.push(p);
  }
  flush();
  out.push(place('Inicio', r.pts[0]), place('Fin', r.pts[r.pts.length - 1]));
  flips(r).forEach((e, i) => out.push(place(`Vuelco ${i + 1} (${Math.round(Math.abs(e.value || 0))}°)`, e.at,
    '<Style><IconStyle><color>ff3c26e0</color></IconStyle></Style>')));
  for (const p of r.photos.filter(x => x.at)) {
    out.push(place(p.caption || 'Foto', { ...p.at, alt: p.alt },
      `<description><![CDATA[<img src="${attr(photoName(p))}" width="400"/><br/>${Math.round(p.incl || 0)}° · ${Math.round(p.alt || 0)} m]]></description>`));
  }
  out.push('</Document></kml>');
  return out.join('\n');
}

export function buildGpx(r) {
  const start = new Date(r.date).getTime(), t0 = r.pts[0].t ?? 0;
  const out = ['<?xml version="1.0" encoding="UTF-8"?>',
    '<gpx version="1.1" creator="CrawlerTrack" xmlns="http://www.topografix.com/GPX/1/1" xmlns:ct="https://crawlertrack.app/gpx/1">',
    `<metadata><name>${esc(r.title)}</name><time>${new Date(start).toISOString()}</time></metadata>`];
  flips(r).forEach((e, i) => out.push(`<wpt lat="${e.at.lat}" lon="${e.at.lon}"><name>Vuelco ${i + 1}</name><type>vuelco</type></wpt>`));
  for (const p of r.photos.filter(x => x.at)) {
    out.push(`<wpt lat="${p.at.lat}" lon="${p.at.lon}"><ele>${p.alt ?? 0}</ele><name>${esc(p.caption || 'Foto')}</name><type>foto</type></wpt>`);
  }
  out.push(`<trk><name>${esc(r.title)}</name><trkseg>`);
  for (const p of r.pts) {
    out.push(`<trkpt lat="${p.lat.toFixed(7)}" lon="${p.lon.toFixed(7)}"><ele>${(p.alt ?? 0).toFixed(1)}</ele>`
      + `<time>${new Date(start + (p.t ?? 0) - t0).toISOString()}</time>`
      + (p.roll == null ? '' : `<extensions><ct:roll>${p.roll.toFixed(1)}</ct:roll><ct:pitch>${p.pitch.toFixed(1)}</ct:pitch>`
        + `${p.volts > 0 ? `<ct:volts>${p.volts.toFixed(2)}</ct:volts>` : ''}</extensions>`)
      + '</trkpt>');
  }
  out.push('</trkseg></trk></gpx>');
  return out.join('\n');
}

const CRC = Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n >>> 0;
});
const crc32 = b => {
  let c = 0xffffffff;
  for (const x of b) c = CRC[(c ^ x) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};

/** ZIP sin comprimir (las fotos ya lo están). files: [[nombre, Uint8Array], …] */
export function zip(files) {
  const parts = [], dir = [];
  let at = 0, dirSize = 0;
  for (const [name, data] of files) {
    const n = new TextEncoder().encode(name), crc = crc32(data);
    const head = (size, sig, extra) => {
      const v = new DataView(new ArrayBuffer(size)), o = extra ? 2 : 0;
      v.setUint32(0, sig, true);
      if (extra) v.setUint16(4, 20, true);
      v.setUint16(4 + o, 20, true);
      v.setUint16(12 + o, 0x5921, true); // fecha fija: 1-9-2024
      v.setUint32(14 + o, crc, true);
      v.setUint32(18 + o, data.length, true);
      v.setUint32(22 + o, data.length, true);
      v.setUint16(26 + o, n.length, true);
      if (extra) v.setUint32(42, at, true);
      return new Uint8Array(v.buffer);
    };
    dir.push(head(46, 0x02014b50, true), n);
    dirSize += 46 + n.length;
    parts.push(head(30, 0x04034b50, false), n, data);
    at += 30 + n.length + data.length;
  }
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, dirSize, true);
  end.setUint32(16, at, true);
  return new Blob([...parts, ...dir, new Uint8Array(end.buffer)], { type: 'application/vnd.google-earth.kmz' });
}

/** KMZ = zip con doc.kml y las fotos dentro. La foto que no se pueda bajar se queda como enlace. */
export async function buildKmz(r, get = src => fetch(src)) {
  const inside = new Map(), files = [];
  await Promise.all(r.photos.filter(p => p.at).map(async (p, i) => {
    try {
      const res = await get(p.src);
      if (!res.ok) return;
      const name = `files/foto_${i + 1}.${/\.png$/i.test(p.src) ? 'png' : 'jpg'}`;
      files.push([name, new Uint8Array(await res.arrayBuffer())]);
      inside.set(p, name);
    } catch { /* sin esa foto */ }
  }));
  return zip([['doc.kml', new TextEncoder().encode(buildKml(r, p => inside.get(p) ?? p.src))], ...files]);
}

export const FORMATS = [
  ['kmz', 'Google Earth. Con colores de inclinación, vuelcos y las fotos dentro.'],
  ['kml', 'Google Earth y Google My Maps. Igual, pero sin las fotos dentro.'],
  ['gpx', 'Wikiloc, Garmin, OsmAnd, Strava… con altitud y hora.'],
];

export async function buildFile(r, format) {
  const blob = format === 'kmz' ? await buildKmz(r)
    : format === 'kml' ? new Blob([buildKml(r)], { type: 'application/vnd.google-earth.kml+xml' })
      : new Blob([buildGpx(r)], { type: 'application/gpx+xml' });
  return new File([blob], `${safeName(r.title)}.${format}`, { type: blob.type });
}

/** En el iPhone, el menú de compartir (Guardar en Archivos, Wikiloc…). En lo demás, una descarga normal. */
export async function deliver(file) {
  const ios = /iPhone|iPad/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  if (ios && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file] });
      return 'shared';
    } catch (e) {
      if (e.name === 'AbortError') return 'cancelled';
    }
  }
  const url = URL.createObjectURL(file), a = document.createElement('a');
  a.href = url;
  a.download = file.name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
  return 'saved';
}
