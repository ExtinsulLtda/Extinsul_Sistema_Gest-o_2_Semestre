// Proxy de rotas e geocodificação com cache persistente no banco de dados.
// Usa OSM (Nominatim + OSRM) por padrão e suporta GOOGLE_MAPS_API_KEY no servidor quando configurada.
// Nunca expõe chaves de API ao navegador e controla o ritmo de chamadas externas.
const getDb = () => require('./db');
const { HttpErro } = require('./util');

const TTL_GEO_MS = 30 * 24 * 60 * 60 * 1000;   // 30 dias
const TTL_ROTA_MS = 7 * 24 * 60 * 60 * 1000;   // 7 dias
const MIN_INTERVALO_NOMINATIM_MS = 1050;

let ultimoNominatimMs = 0;

function normalizarEnderecoChave(endereco) {
  return String(endereco || '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

function variacoesEndereco(endereco) {
  const original = String(endereco || '').trim();
  if (!original) return [];
  const partes = original.split(',').map((s) => s.trim()).filter(Boolean);
  const cep = (original.match(/\d{5}-?\d{3}/) || [])[0];
  const semNumero = partes.filter((p, k) => k === 0 || (!/^\d+[A-Za-z]?$/.test(p) && !/^s\/?n$/i.test(p)));
  const lista = [original, semNumero.join(', '), cep, partes.slice(-2).join(', '), partes.slice(-1)[0]];
  const temCidade = (q) => /[-,]\s*[A-Z]{2}(\s*,|\s*$)/i.test(q);
  return [...new Set(lista.filter(Boolean))].map((q) => (temCidade(q) ? q : `${q}, Brasil`));
}

async function esperarRitmoNominatim() {
  const agora = Date.now();
  const espera = MIN_INTERVALO_NOMINATIM_MS - (agora - ultimoNominatimMs);
  if (espera > 0) {
    await new Promise((r) => setTimeout(r, espera));
  }
  ultimoNominatimMs = Date.now();
}

async function buscaGoogleGeocode(endereco) {
  const key = process.env.GOOGLE_MAPS_API_KEY;
  if (!key) return null;
  const url = `https://maps.googleapis.com/maps/api/geocode/json?address=${encodeURIComponent(endereco)}&region=br&language=pt-BR&key=${encodeURIComponent(key)}`;
  const r = await fetch(url);
  if (!r.ok) return null;
  const j = await r.json().catch(() => null);
  if (!j || j.status !== 'OK' || !Array.isArray(j.results) || !j.results[0]) return null;
  const loc = j.results[0].geometry && j.results[0].geometry.location;
  if (!loc || typeof loc.lat !== 'number' || typeof loc.lng !== 'number') return null;
  const aprox = j.results[0].geometry.location_type !== 'ROOFTOP' ? 1 : 0;
  return { pos: [loc.lat, loc.lng], aproximado: aprox, provedor: 'google' };
}

async function buscaNominatim(query) {
  await esperarRitmoNominatim();
  const url = `https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=br&accept-language=pt-BR&q=${encodeURIComponent(query)}`;
  const r = await fetch(url, {
    headers: {
      'User-Agent': 'Extinsul-Gestao/1.0 (rotas-motorista)',
      'Accept': 'application/json',
    },
  });
  if (!r.ok) return null;
  const j = await r.json().catch(() => null);
  if (!Array.isArray(j) || !j[0]) return null;
  const lat = Number(j[0].lat);
  const lon = Number(j[0].lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  return [lat, lon];
}

async function geocodificarEndereco(endereco) {
  const original = String(endereco || '').trim();
  if (!original) throw new HttpErro(400, 'Endereço vazio para localizar no mapa.');
  const chave = normalizarEnderecoChave(original);

  const cacheRs = await getDb().execute({
    sql: 'SELECT lat, lon, aproximado, provedor, atualizado_em FROM rotas_geocodificacao_cache WHERE endereco_chave = ?',
    args: [chave],
  });
  if (cacheRs.rows[0]) {
    const row = cacheRs.rows[0];
    const idade = Date.now() - Date.parse(row.atualizado_em || '');
    if (!Number.isNaN(idade) && idade < TTL_GEO_MS) {
      return {
        pos: [Number(row.lat), Number(row.lon)],
        aproximado: Boolean(Number(row.aproximado)),
        provedor: row.provedor,
        cache: true,
      };
    }
  }

  let achado = await buscaGoogleGeocode(original).catch(() => null);
  if (!achado) {
    const vars = variacoesEndereco(original);
    for (let i = 0; i < vars.length; i += 1) {
      const pos = await buscaNominatim(vars[i]).catch(() => null);
      if (pos) {
        achado = { pos, aproximado: i > 0 ? 1 : 0, provedor: 'osm' };
        break;
      }
    }
  }

  if (!achado) {
    return null;
  }

  await getDb().execute({
    sql: `INSERT INTO rotas_geocodificacao_cache(endereco_chave, endereco_original, lat, lon, aproximado, provedor, atualizado_em)
          VALUES (?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(endereco_chave) DO UPDATE SET
            endereco_original = excluded.endereco_original,
            lat = excluded.lat,
            lon = excluded.lon,
            aproximado = excluded.aproximado,
            provedor = excluded.provedor,
            atualizado_em = excluded.atualizado_em`,
    args: [chave, original, achado.pos[0], achado.pos[1], achado.aproximado ? 1 : 0, achado.provedor, new Date().toISOString()],
  });

  return {
    pos: achado.pos,
    aproximado: Boolean(achado.aproximado),
    provedor: achado.provedor,
    cache: false,
  };
}

async function buscarCoordsEmCache(enderecos = []) {
  const unicos = [...new Set((enderecos || []).map(normalizarEnderecoChave).filter(Boolean))];
  const mapa = new Map();
  if (!unicos.length) return mapa;
  try {
    for (let i = 0; i < unicos.length; i += 100) {
      const lote = unicos.slice(i, i + 100);
      const rs = await getDb().execute({
        sql: `SELECT endereco_chave, lat, lon, aproximado, provedor
              FROM rotas_geocodificacao_cache
              WHERE endereco_chave IN (${lote.map(() => '?').join(',')})`,
        args: lote,
      });
      for (const row of rs.rows) {
        mapa.set(row.endereco_chave, {
          pos: [Number(row.lat), Number(row.lon)],
          aproximado: Boolean(Number(row.aproximado)),
          provedor: row.provedor,
        });
      }
    }
  } catch (e) {
    console.warn('[rotas:cache] Falha ao consultar cache de geocodificação:', e && e.message ? e.message : e);
  }
  return mapa;
}

function decodificarPolylineGoogle(str) {
  if (!str) return [];
  const coords = [];
  let index = 0, lat = 0, lng = 0;
  while (index < str.length) {
    let b, shift = 0, result = 0;
    do { b = str.charCodeAt(index++) - 63; result |= (b & 0x1f) << shift; shift += 5; } while (b >= 0x20);
    const dlat = (result & 1) ? ~(result >> 1) : (result >> 1);
    lat += dlat;
    shift = 0; result = 0;
    do { b = str.charCodeAt(index++) - 63; result |= (b & 0x1f) << shift; shift += 5; } while (b >= 0x20);
    const dlng = (result & 1) ? ~(result >> 1) : (result >> 1);
    lng += dlng;
    coords.push([lng / 1e5, lat / 1e5]);
  }
  return coords;
}

async function buscaGoogleRota(origem, destino) {
  const key = process.env.GOOGLE_MAPS_API_KEY;
  if (!key) return null;
  const r = await fetch('https://routes.googleapis.com/directions/v2:computeRoutes', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Goog-Api-Key': key,
      'X-Goog-FieldMask': 'routes.duration,routes.distanceMeters,routes.polyline.encodedPolyline',
    },
    body: JSON.stringify({
      origin: { location: { latLng: { latitude: origem[0], longitude: origem[1] } } },
      destination: { location: { latLng: { latitude: destino[0], longitude: destino[1] } } },
      travelMode: 'DRIVE',
      routingPreference: 'TRAFFIC_AWARE',
    }),
  });
  if (!r.ok) return null;
  const j = await r.json().catch(() => null);
  const rt = j && Array.isArray(j.routes) && j.routes[0];
  if (!rt || !rt.polyline || !rt.polyline.encodedPolyline) return null;
  const coords = decodificarPolylineGoogle(rt.polyline.encodedPolyline);
  if (!coords.length) return null;
  const durSeg = Number(String(rt.duration || '0s').replace(/[^0-9.]/g, '')) || 0;
  return {
    distancia_m: Number(rt.distanceMeters || 0),
    duracao_s: durSeg,
    geometria: { type: 'LineString', coordinates: coords },
    provedor: 'google',
  };
}

async function buscaOSRM(origem, destino) {
  const url = `https://router.project-osrm.org/route/v1/driving/${origem[1]},${origem[0]};${destino[1]},${destino[0]}?overview=full&geometries=geojson`;
  const r = await fetch(url, {
    headers: { 'User-Agent': 'Extinsul-Gestao/1.0 (rotas-motorista)' },
  });
  if (!r.ok) return null;
  const j = await r.json().catch(() => null);
  const rt = j && Array.isArray(j.routes) && j.routes[0];
  if (!rt || !rt.geometry) return null;
  return {
    distancia_m: Number(rt.distance || 0),
    duracao_s: Number(rt.duration || 0),
    geometria: rt.geometry,
    provedor: 'osm',
  };
}

async function calcularTrajeto({ origem, destino, enderecoDestino }) {
  if (!Array.isArray(origem) || origem.length !== 2) {
    throw new HttpErro(400, 'Coordenadas de origem inválidas.');
  }
  const oLat = Number(origem[0]), oLon = Number(origem[1]);
  if (!Number.isFinite(oLat) || !Number.isFinite(oLon) || oLat < -90 || oLat > 90 || oLon < -180 || oLon > 180) {
    throw new HttpErro(400, 'Coordenadas de origem inválidas.');
  }

  let destGeo = null;
  let dPos = null;
  if (Array.isArray(destino) && destino.length === 2 && Number.isFinite(Number(destino[0])) && Number.isFinite(Number(destino[1]))) {
    const dLat = Number(destino[0]), dLon = Number(destino[1]);
    if (dLat < -90 || dLat > 90 || dLon < -180 || dLon > 180) {
      throw new HttpErro(400, 'Coordenadas de destino inválidas.');
    }
    dPos = [dLat, dLon];
  } else if (enderecoDestino) {
    destGeo = await geocodificarEndereco(enderecoDestino);
    if (!destGeo) {
      return { encontrado: false, motivo: 'nao_localizado', provedor: process.env.GOOGLE_MAPS_API_KEY ? 'google' : 'osm' };
    }
    dPos = destGeo.pos;
  } else {
    throw new HttpErro(400, 'Informe o destino ou endereço para traçar o trajeto.');
  }

  const provPref = process.env.GOOGLE_MAPS_API_KEY ? 'google' : 'osm';
  const chave = `${provPref}:${oLat.toFixed(4)},${oLon.toFixed(4)}->${dPos[0].toFixed(4)},${dPos[1].toFixed(4)}`;

  const cacheRs = await getDb().execute({
    sql: 'SELECT distancia_m, duracao_s, geometria_json, provedor, atualizado_em FROM rotas_trajetos_cache WHERE chave = ?',
    args: [chave],
  });
  if (cacheRs.rows[0]) {
    const row = cacheRs.rows[0];
    const idade = Date.now() - Date.parse(row.atualizado_em || '');
    if (!Number.isNaN(idade) && idade < TTL_ROTA_MS) {
      return {
        encontrado: true,
        destino: dPos,
        aproximado: destGeo ? destGeo.aproximado : false,
        distancia_m: Number(row.distancia_m),
        duracao_s: Number(row.duracao_s),
        geometria: JSON.parse(row.geometria_json),
        provedor: row.provedor,
        cache: true,
      };
    }
  }

  let rota = await buscaGoogleRota([oLat, oLon], dPos).catch(() => null);
  if (!rota) {
    rota = await buscaOSRM([oLat, oLon], dPos).catch(() => null);
  }
  if (!rota) {
    return {
      encontrado: true,
      sem_percurso: true,
      destino: dPos,
      aproximado: destGeo ? destGeo.aproximado : false,
      provedor: provPref,
      cache: false,
    };
  }

  await getDb().execute({
    sql: `INSERT INTO rotas_trajetos_cache(chave, origem_lat, origem_lon, destino_lat, destino_lon, distancia_m, duracao_s, geometria_json, provedor, atualizado_em)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(chave) DO UPDATE SET
            distancia_m = excluded.distancia_m,
            duracao_s = excluded.duracao_s,
            geometria_json = excluded.geometria_json,
            provedor = excluded.provedor,
            atualizado_em = excluded.atualizado_em`,
    args: [chave, oLat, oLon, dPos[0], dPos[1], rota.distancia_m, rota.duracao_s, JSON.stringify(rota.geometria), rota.provedor, new Date().toISOString()],
  });

  return {
    encontrado: true,
    destino: dPos,
    aproximado: destGeo ? destGeo.aproximado : false,
    distancia_m: rota.distancia_m,
    duracao_s: rota.duracao_s,
    geometria: rota.geometria,
    provedor: rota.provedor,
    cache: false,
  };
}

module.exports = {
  normalizarEnderecoChave,
  geocodificarEndereco,
  buscarCoordsEmCache,
  calcularTrajeto,
};
