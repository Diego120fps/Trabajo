/* =====================================================================
 * Brick: Inventario físico - Reporte diario automático
 *
 * Datasets del brick (botón de la esquina inferior izquierda):
 *   datasets[0] = Inventario en sistema (existencias + costo)
 *   datasets[1] = Conteos (tags capturados)
 *   datasets[2] = Ajustes registrados (opcional)
 *
 * Los nombres de columna se detectan solos y se pueden corregir en
 * "Configuración". La configuración y las notas del correo se guardan
 * en el navegador (localStorage) y se pueden exportar/importar.
 * ===================================================================== */

var domo = window.domo;
var datasets = window.datasets || [];
var IN_DOMO = !!(domo && datasets.length >= 2);

var STORE_CFG = 'invReporte.cfg.v1';
var STORE_NOTES = 'invReporte.notes.v1';
var PAGE_SIZE = 5000;
var MAX_PAGES = 400;

// ---------- Definición de campos por fuente ----------
var SOURCES = {
  inv: {
    label: 'Inventario', idx: 0, required: true,
    fields: [
      { k: 'plant', label: 'Planta / Branch', req: true, re: /business.?unit|plant|planta|branch|mcu|sitio|site|almacen|warehouse/i },
      { k: 'loc', label: 'Ubicación', re: /locn|^loc|ubic|location|rack|bin/i },
      { k: 'item', label: 'Item / P/N', req: true, re: /litm|item|part|^pn$|p\/n|sku|material|numero.?parte/i },
      { k: 'desc', label: 'Descripción', re: /desc|dsc/i },
      { k: 'qty', label: 'Cantidad en sistema', req: true, re: /pqoh|on.?hand|exist|qty|quantity|cant|book|sistema/i },
      { k: 'cost', label: 'Costo', req: true, re: /uncs|cost|costo|valor|value|importe/i }
    ]
  },
  cnt: {
    label: 'Conteos', idx: 1, required: true,
    fields: [
      { k: 'plant', label: 'Planta / Branch', req: true, re: /business.?unit|plant|planta|branch|mcu|sitio|site|almacen|warehouse/i },
      { k: 'loc', label: 'Ubicación', re: /locn|^loc|ubic|location|rack|bin/i },
      { k: 'item', label: 'Item / P/N', req: true, re: /litm|item|part|^pn$|p\/n|sku|material|numero.?parte/i },
      { k: 'qty', label: 'Cantidad contada', req: true, re: /count.?qty|count.?quantity|conteo|contad|counted|qty|quantity|cant/i },
      { k: 'tag', label: 'Tag / Marbete', re: /tag|marbete|etiqueta|ticket/i },
      { k: 'countNo', label: 'Núm. de conteo (1, 2, 3…)', re: /count.?(no|num|#)|num.*conteo|recount|reconteo|pass/i },
      { k: 'date', label: 'Fecha del conteo', re: /count.?date|date|fecha|dia|day/i },
      { k: 'cost', label: 'Costo unitario', re: /unit.?cost|cost|costo/i }
    ]
  },
  adj: {
    label: 'Ajustes', idx: 2, required: false,
    fields: [
      { k: 'plant', label: 'Planta / Branch', req: true, re: /business.?unit|plant|planta|branch|mcu|sitio|site|almacen|warehouse/i },
      { k: 'loc', label: 'Ubicación', re: /locn|^loc|ubic|location|rack|bin/i },
      { k: 'item', label: 'Item / P/N', req: true, re: /litm|item|part|^pn$|p\/n|sku|material|numero.?parte/i },
      { k: 'qty', label: 'Cantidad ajustada', req: true, re: /trqt|qty|quantity|cant/i },
      { k: 'amount', label: 'Importe del ajuste (total de la línea)', re: /paid|amount|importe|monto|valor|value|cost/i },
      { k: 'date', label: 'Fecha del ajuste', req: true, re: /date.?order.?trans|trdj|date|fecha/i },
      { k: 'docType', label: 'Tipo de documento', re: /document.?type|doc.?type|dct/i },
      { k: 'doc', label: 'Documento', re: /^(?!.*type).*(doc|folio|batch)/i }
    ]
  }
};

var DEFAULT_CFG = {
  // Columnas conocidas de los datasets de JDE en Domo (se pueden cambiar en Configuración)
  // '' = "ninguno" a propósito (no se autodetecta).
  map: {
    inv: { plant: 'ILOC_BRANCH_PLANT', loc: 'ILOC_LOCATION', item: 'ITEM_NUMBER_SECOND', desc: 'ITEM_DESC',
      qty: 'ILOC_QTY_ON_HAND', cost: 'ILOC_COST_ON_HAND' },
    cnt: { plant: 'CCD_Business_Unit', loc: 'CCD_Location', item: 'CCD_Second_Item_Number', qty: 'CCD_Total_Prim_Qty_on_Hand',
      tag: '', countNo: '', date: 'CCD_Count_Date', cost: 'CCD_Unit_Cost' },
    adj: { plant: 'IL_BUSINESS_UNIT', loc: 'IL_LOCATION', item: 'IL_ITEM_NUMBER_SECOND', qty: 'IL_QTY_AVAILABLE',
      amount: 'IL_AMOUNT_EXTENDED_COST_PRICE', date: 'IL_DATE_ORDER_TRANSACTION', docType: 'IL_DOCUMENT_TYPE',
      doc: 'IL_DOCUMENT_VOUCHER_INVOICE_ETC' }
  },
  // Filtros que se mandan a Domo en cada consulta
  buCodes: '2200',          // Business Units / Branch Plant del inventario
  piStart: '2026-12-16',   // Inicio del inventario físico (vacío = solo el día del reporte)
  piEnd: '2026-12-18',     // Fin del inventario físico (conteos)
  adjStart: '2026-12-16',  // Fechas de AJUSTES del inventario: independientes de las de conteos,
  adjEnd: '2026-12-18',    // para poder simular conteos antes sin sumar ajustes que no son del inventario
  adjDocType: 'PI',        // Tipo de documento de los ajustes
  useLoc: true,
  invQtyDiv: 1, invCostDiv: 1, cntQtyDiv: 1, adjQtyDiv: 1, adjAmtDiv: 1,
  // costType aplica al costo de INVENTARIO: 'total' = valor total de la línea (ILOC_COST_ON_HAND).
  // En conteos el costo siempre es unitario (CCD_Unit_Cost) y en ajustes el importe es el total de la línea.
  costType: 'total', currency: 'MXN', fx: 19.6598, thrMXN: 40000,
  cfgVersion: 2,
  progressBasis: 'lines',
  prevAcc: null, prevAccLabel: 'January',
  plantNames: '1221=Plataforma\n2200=AMP', targets: '',
  title: 'Physical Inventory',
  to: '', cc: '',
  subject: '{titulo} – Day {dia} Update ({fecha})',
  greeting: 'Team,',
  signature: ''
};

var DEFAULT_OPENING = {
  progress: 'Inventory count is progressing, but financial reconciliation remains highly variable and not yet directional. Variance drivers are under review, and I expect us to see swings tomorrow.',
  final: 'The physical inventory has been completed and operations are ramping back up.'
};
var DISCLAIMER = '***These figures are preliminary and subject to significant fluctuation as recounts are completed, and data integrity improves. We anticipate continued volatility in these values throughout the day tomorrow due to ongoing resolution of entry and count discrepancies***';
var DEFAULT_TOGGLES = { pace: true, plants: true, threshold: true, variance: true, disclaimer: true, top: false, adj: true };

var cfg = loadJSON(STORE_CFG, null) || clone(DEFAULT_CFG);
var storedCfgVersion = cfg.cfgVersion || 1;
cfg = Object.assign(clone(DEFAULT_CFG), cfg);
// Migración de una sola vez: en este proyecto las 3 fuentes vienen en MXN.
// Las configuraciones guardadas antes (con USD) pasan a MXN para que todo se convierta a USD.
if (storedCfgVersion < 2) {
  cfg.currency = 'MXN';
  cfg.cfgVersion = 2;
  try { localStorage.setItem(STORE_CFG, JSON.stringify(cfg)); } catch (e) { console.warn(e); }
}
var notesByDate = loadJSON(STORE_NOTES, {});

var raw = { inv: [], cnt: [], adj: [] };
var columns = { inv: [], cnt: [], adj: [] };
var model = null;
var asOf = todayISO();
var dateKind = { inv: 'iso', cnt: 'iso', adj: 'iso' }; // 'julian' (JDE CYYDDD) o 'iso'

// Si el HTML del brick es de otra versión y le falta un elemento, se usa uno vacío
// (no se muestra) para que el brick no truene, y se avisa qué falta.
var missingIds = [];
var $ = function (id) {
  var el = document.getElementById(id);
  if (el) return el;
  if (missingIds.indexOf(id) < 0) missingIds.push(id);
  el = document.createElement(/^(cfg|n|t)_/.test(id) ? 'input' : 'div');
  el.__missing = true;
  return el;
};

// =====================================================================
// Inicio y carga de datos
// =====================================================================
function init() {
  $('btnRefresh').onclick = loadAll;
  $('btnConfig').onclick = function () { $('configPanel').classList.toggle('hidden'); };
  $('btnApplyCfg').onclick = function () { readCfgForm(); saveCfg(); recompute(); toast('Configuración aplicada'); };
  $('btnExportCfg').onclick = exportCfg;
  $('importCfg').onchange = importCfg;
  $('asOfDate').value = asOf;
  $('asOfDate').onchange = function () { if (!this.value) return; asOf = this.value; if (IN_DOMO) loadAll(); else recompute(); };
  $('reportType').onchange = function () { note().type = this.value; saveNotes(); renderNotes(); renderEmail(); };
  $('btnAddSection').onclick = function () { note().custom.push({ title: 'New section', body: '' }); saveNotes(); renderCustomSections(); renderEmail(); };
  $('btnCopyRich').onclick = copyRich;
  $('btnEml').onclick = downloadEml;
  $('btnMailto').onclick = sendMail;
  $('btnExportPlants').onclick = exportPlants;
  $('btnExportRecount').onclick = function () { exportLines(model ? model.lines.filter(function (l) { return l.flagged; }) : [], 'reconteos.csv'); };
  $('btnExportCross').onclick = function () { exportLines(model ? model.lines : [], 'cruce_inventario_conteos.csv'); };
  $('btnExportAdj').onclick = exportAdj;
  $('btnDiag').onclick = function () { $('diagPanel').classList.toggle('hidden'); };
  $('btnExportUnmatched').onclick = exportUnmatched;

  bindNotes();
  fillCfgForm();

  if (IN_DOMO) {
    loadAll();
  } else {
    $('csvPanel').classList.remove('hidden');
    setStatus('Fuera de Domo: carga los CSV de inventario y conteos (y ajustes si los tienes).');
    ['Inv', 'Cnt', 'Adj'].forEach(function (s) {
      $('csv' + s).onchange = function (e) { loadCsv(s.toLowerCase(), e.target.files[0]); };
    });
  }
}

function loadAll() {
  var keys = ['inv', 'cnt'];
  if (datasets[2]) keys.push('adj');
  setStatus('Leyendo columnas...');
  Promise.all(keys.map(function (key) {
    return domo.get('/data/v1/' + datasets[SOURCES[key].idx] + '?limit=1').then(function (rows) {
      columns[key] = rows && rows[0] ? Object.keys(rows[0]) : [];
      autoMap(key);
      var dcol = cfg.map[key].date;
      dateKind[key] = rows && rows[0] && dcol && /^\s*\d{5,6}\s*$/.test(String(rows[0][dcol])) ? 'julian' : 'iso';
    });
  })).then(function () {
    fillCfgForm();
    var missing = missingFields();
    if (missing.length) {
      $('configPanel').classList.remove('hidden');
      setStatus('Revisa la configuración: faltan columnas para ' + missing.join(', ') + '.', true);
      return;
    }
    return Promise.all(keys.map(function (key) {
      return fetchAll(key).then(function (rows) { raw[key] = rows; });
    })).then(function () {
      setStatus('Datos cargados: ' + fmtInt(raw.inv.length) + ' líneas de inventario, ' + fmtInt(raw.cnt.length) + ' conteos' +
        (keys.indexOf('adj') >= 0 ? ', ' + fmtInt(raw.adj.length) + ' ajustes' : '') + ' · ' + new Date().toLocaleTimeString('es-MX'));
      recompute();
    });
  }).catch(function (err) {
    console.error(err);
    setStatus('Error al cargar los datos: ' + (err && err.message ? err.message : err), true);
  });
}

// Filtros que se mandan a Domo por fuente (unidos con coma = AND):
//   Inventario: ILOC_BRANCH_PLANT = cada BU
//   Conteos:    CCD_Business_Unit = cada BU, CCD_Count_Date entre inicio y el día del reporte
//   Ajustes:    IL_BUSINESS_UNIT = cada BU, IL_DOCUMENT_TYPE = 'PI',
//               IL_DATE_ORDER_TRANSACTION entre inicio y el día del reporte
// Se hace UNA consulta por BU con "=", porque "in (...)" no fue confiable en la Data API.
function buildFilters(key, bu, withDates) {
  var m = cfg.map[key];
  var parts = [];
  if (bu && m.plant) parts.push(eqFilter(m.plant, bu));
  if (key === 'adj' && m.docType && cfg.adjDocType) parts.push(eqFilter(m.docType, cfg.adjDocType));
  if (withDates && key !== 'inv' && m.date) {
    var w = key === 'adj' ? adjWindow() : { from: startDate(), to: endDate() };
    if (dateKind[key] === 'julian') {
      parts.push(m.date + '>=' + isoToJulian(w.from));
      parts.push(m.date + '<=' + isoToJulian(w.to));
    } else {
      parts.push(m.date + ">='" + w.from + "'");
      parts.push(m.date + "<'" + addDays(w.to, 1) + "'");
    }
  }
  return parts.join(',');
}
function eqFilter(field, value) { return field + "='" + String(value).replace(/'/g, "''") + "'"; }
function buList() { return (cfg.buCodes || '').split(/[,;\s]+/).map(norm).filter(Boolean); }
function startDate() { return cfg.piStart && cfg.piStart <= asOf ? cfg.piStart : asOf; }
// Último día que se lee: el día del reporte, sin pasar del fin del inventario.
function endDate() { var s = startDate(); return cfg.piEnd && cfg.piEnd < asOf && cfg.piEnd >= s ? cfg.piEnd : asOf; }

// Ventana de AJUSTES: siempre dentro de las fechas del inventario (inicio–fin) y hasta el día del reporte.
// Si el día del reporte es antes del inicio, no hay ajustes del inventario (null => 0).
// Sin fecha de inicio configurada, solo el día del reporte.
function adjWindow() {
  var start = cfg.adjStart || cfg.piStart, end = cfg.adjEnd || cfg.piEnd;
  if (!start) return { from: asOf, to: asOf };
  var to = end && end < asOf ? end : asOf;
  return to < start ? null : { from: start, to: to };
}
function adjWindowLabel() {
  var start = cfg.adjStart || cfg.piStart, end = cfg.adjEnd || cfg.piEnd;
  return start ? fmtDate(start) + (end ? ' – ' + fmtDate(end) : ' en adelante') : 'solo el día del reporte';
}

function fetchAll(key) {
  if (key === 'adj' && !adjWindow()) return Promise.resolve([]); // fuera de las fechas del inventario
  var bus = buList();
  if (!bus.length) bus = [null];
  var all = [];
  return bus.reduce(function (p, bu) {
    return p.then(function () {
      return fetchPaged(key, buildFilters(key, bu, true)).catch(function (err) {
        // Si Domo rechaza el filtro de fecha, se trae sin él y se filtra aquí.
        if (key === 'inv' || !cfg.map[key].date) throw err;
        console.warn('Filtro de fecha rechazado en ' + key + ', se filtra en el navegador', err);
        return fetchPaged(key, buildFilters(key, bu, false));
      }).then(function (rows) { all = all.concat(rows); });
    });
  }, Promise.resolve()).then(function () { return all; });
}

// Trae todas las filas que cumplen el filtro, en páginas (solo columnas mapeadas).
function fetchPaged(key, filter) {
  var fields = mappedColumns(key);
  var collected = [];
  var offset = 0;
  var page = 0;
  return new Promise(function (resolve, reject) {
    function next() {
      page++;
      if (page > MAX_PAGES) { reject(new Error('Se alcanzó el máximo de páginas leyendo ' + SOURCES[key].label)); return; }
      var q = '/data/v1/' + datasets[SOURCES[key].idx] +
        '?fields=' + fields.map(encodeURIComponent).join(',') +
        (filter ? '&filter=' + encodeURIComponent(filter) : '') +
        // Orden por TODAS las columnas: con una sola columna (constante por BU) las páginas
        // de offset/limit se repetían o saltaban filas al pasar de 5,000.
        '&orderby=' + fields.map(encodeURIComponent).join(',') +
        '&limit=' + PAGE_SIZE + '&offset=' + offset;
      console.log('Query ' + key + ':', q);
      setStatus('Cargando ' + SOURCES[key].label + '... (' + fmtInt(collected.length) + ')');
      domo.get(q).then(function (data) {
        data = data || [];
        collected = collected.concat(data);
        if (data.length < PAGE_SIZE) resolve(collected);
        else { offset += PAGE_SIZE; next(); }
      }).catch(reject);
    }
    next();
  });
}

function loadCsv(key, file) {
  if (!file) return;
  file.text().then(function (txt) {
    raw[key] = parseCSV(txt);
    columns[key] = raw[key][0] ? Object.keys(raw[key][0]) : [];
    autoMap(key);
    fillCfgForm();
    setStatus(SOURCES[key].label + ': ' + fmtInt(raw[key].length) + ' filas cargadas.');
    if (raw.inv.length && raw.cnt.length) {
      var missing = missingFields();
      if (missing.length) { $('configPanel').classList.remove('hidden'); setStatus('Revisa la configuración: faltan columnas para ' + missing.join(', '), true); return; }
      recompute();
    }
  });
}

// =====================================================================
// Mapeo de columnas
// =====================================================================
function autoMap(key) {
  var cols = columns[key];
  var m = cfg.map[key] || (cfg.map[key] = {});
  var used = {};
  SOURCES[key].fields.forEach(function (f) {
    if (m[f.k] === '') return; // "ninguno" elegido a propósito
    if (m[f.k] && cols.indexOf(m[f.k]) >= 0) { used[m[f.k]] = true; return; }
    var hit = cols.filter(function (c) { return !used[c] && f.re.test(c); })[0];
    m[f.k] = hit || '';
    if (hit) used[hit] = true;
  });
}

function mappedColumns(key) {
  var m = cfg.map[key];
  var out = [];
  SOURCES[key].fields.forEach(function (f) { if (m[f.k] && out.indexOf(m[f.k]) < 0) out.push(m[f.k]); });
  return out;
}

function missingFields() {
  var out = [];
  Object.keys(SOURCES).forEach(function (key) {
    if (!SOURCES[key].required && !columns[key].length) return;
    SOURCES[key].fields.forEach(function (f) {
      if (f.req && !cfg.map[key][f.k]) out.push(SOURCES[key].label + ' → ' + f.label);
    });
  });
  return out;
}

// =====================================================================
// Cruce inventario vs conteos (+ ajustes)
// =====================================================================
function recompute() {
  if (!raw.inv.length) return; // un día sin conteos también se recalcula (avance 0)
  var plantName = parsePlantNames(cfg.plantNames);
  var fx = num(cfg.fx) || 1;
  var toUSD = function (v) { return cfg.currency === 'MXN' ? v / fx : v; };
  var thrUSD = (num(cfg.thrMXN) || 0) / fx;
  var mi = cfg.map.inv, mc = cfg.map.cnt, ma = cfg.map.adj;
  var pName = function (v) { var c = norm(v); return plantName[c] || c || '(sin planta)'; };
  // Los mismos filtros se aplican aquí (sirven para el modo CSV y como respaldo)
  var bus = buList();
  var buOk = function (v) { return !bus.length || bus.indexOf(norm(v)) >= 0; };
  var from = startDate();
  var to = endDate();

  // Si la mayoría de los conteos NO trae ubicación, cruzar por planta + item
  // (si no, nada cruzaría y todo saldría como "fuera de sistema" con Sistema = 0).
  var cntBU = raw.cnt.filter(function (r) { return buOk(r[mc.plant]); });
  var blankLoc = mc.loc ? cntBU.filter(function (r) { return !norm(r[mc.loc]); }).length : cntBU.length;
  var useLoc = cfg.useLoc && !!mc.loc && !!mi.loc && (!cntBU.length || blankLoc / cntBU.length <= 0.5);
  var keyOf = function (plant, loc, item) { return plant + '|' + (useLoc ? keyPart(loc) : '') + '|' + keyPart(item); };
  var diag = { inv: { read: raw.inv.length, bu: 0, costSrc: 0, costUSD: 0, dupRows: 0 }, cnt: { read: raw.cnt.length, bu: 0, noDate: 0, before: 0, after: 0, byDate: {}, dupRows: 0 } };
  var seenInv = {};
  raw.inv.forEach(function (r) { var j = JSON.stringify(r); if (seenInv[j]) diag.inv.dupRows++; seenInv[j] = 1; });
  var seenRow = {};
  raw.cnt.forEach(function (r) { var j = JSON.stringify(r); if (seenRow[j]) diag.cnt.dupRows++; seenRow[j] = 1; });

  // --- Inventario ---
  var lines = {};
  var costByItem = {};
  raw.inv.forEach(function (r) {
    if (!buOk(r[mi.plant])) return;
    diag.inv.bu++;
    var cr = (num(r[mi.cost]) || 0) / (num(cfg.invCostDiv) || 1);
    diag.inv.costSrc += cfg.costType === 'total' ? cr : cr * ((num(r[mi.qty]) || 0) / (num(cfg.invQtyDiv) || 1));
    var plant = pName(r[mi.plant]);
    var item = keyPart(r[mi.item]);
    var qty = (num(r[mi.qty]) || 0) / (num(cfg.invQtyDiv) || 1);
    var costRaw = (num(r[mi.cost]) || 0) / (num(cfg.invCostDiv) || 1);
    var k = keyOf(plant, mi.loc ? r[mi.loc] : '', item);
    var l = lines[k] || (lines[k] = newLine(plant, mi.loc ? norm(r[mi.loc]) : '', item, mi.desc ? r[mi.desc] : ''));
    l.inBook = true;
    l.bookQty += qty;
    l._costTotal += cfg.costType === 'total' ? toUSD(costRaw) : toUSD(costRaw) * qty;
    if (cfg.costType === 'unit' && costRaw) costByItem[item] = costByItem[item] || toUSD(costRaw);
  });
  Object.keys(lines).forEach(function (k) {
    var l = lines[k];
    l.unitCost = l.bookQty ? l._costTotal / l.bookQty : 0;
    if (cfg.costType === 'total' && l.unitCost) costByItem[l.item] = costByItem[l.item] || l.unitCost;
  });

  // Líneas de inventario por planta + item (para cruzar conteos sin ubicación o con ubicación distinta)
  var invByItem = {};
  Object.keys(lines).forEach(function (k) { var l = lines[k]; (invByItem[l.plant + '|' + l.item] = invByItem[l.plant + '|' + l.item] || []).push(k); });

  // --- Conteos: fechas disponibles ---
  var cntRows = raw.cnt.filter(function (r) { return buOk(r[mc.plant]); }).map(function (r) {
    return {
      plant: pName(r[mc.plant]), loc: mc.loc ? norm(r[mc.loc]) : '', item: keyPart(r[mc.item]),
      qty: (num(r[mc.qty]) || 0) / (num(cfg.cntQtyDiv) || 1),
      tag: mc.tag ? norm(r[mc.tag]) : '', countNo: mc.countNo ? (num(r[mc.countNo]) || 1) : 1,
      date: mc.date ? toISODate(r[mc.date]) : '', cost: mc.cost ? toUSD(num(r[mc.cost]) || 0) : 0
    };
  });
  diag.cnt.bu = cntRows.length;
  cntRows.forEach(function (r) {
    if (!r.date) diag.cnt.noDate++;
    else { diag.cnt.byDate[r.date] = (diag.cnt.byDate[r.date] || 0) + 1; if (r.date < from) diag.cnt.before++; else if (r.date > to) diag.cnt.after++; }
  });
  cntRows = cntRows.filter(function (r) { return !r.date || (r.date >= from && r.date <= to); });
  diag.cnt.used = cntRows.length;
  var dates = uniq(cntRows.map(function (r) { return r.date; }).filter(Boolean)).sort();
  $('asOfDate').value = asOf;

  var rowsAsOf = cntRows.filter(function (r) { return !r.date || r.date <= asOf; });

  // Si hay tag: por tag se queda el conteo más alto (reconteo) y el más reciente.
  if (mc.tag) {
    var byTag = {};
    rowsAsOf.forEach(function (r) {
      var t = r.tag || ('__' + Math.random());
      var cur = byTag[t];
      if (!cur || r.countNo > cur.countNo || (r.countNo === cur.countNo && r.date >= cur.date)) byTag[t] = r;
    });
    rowsAsOf = Object.keys(byTag).map(function (t) { return byTag[t]; });
  } else if (mc.countNo) {
    // Sin tag: por línea se usan solo los registros del conteo más alto.
    var maxNo = {};
    rowsAsOf.forEach(function (r) { var k = keyOf(r.plant, r.loc, r.item); maxNo[k] = Math.max(maxNo[k] || 0, r.countNo); });
    rowsAsOf = rowsAsOf.filter(function (r) { return r.countNo === maxNo[keyOf(r.plant, r.loc, r.item)]; });
  }

  diag.cnt.fallback = 0;
  rowsAsOf.forEach(function (r) {
    var k = keyOf(r.plant, r.loc, r.item);
    if (!(lines[k] && lines[k].inBook)) {
      // Sin cruce exacto: si el item está en UNA sola ubicación de esa planta, se cruza ahí.
      var cands = invByItem[r.plant + '|' + r.item];
      if (cands && cands.length === 1) { k = cands[0]; diag.cnt.fallback++; }
    }
    var l = lines[k] || (lines[k] = newLine(r.plant, r.loc, r.item, ''));
    l.counted = true;
    l.cntQty += r.qty;
    l.tags++;
    l.maxCountNo = Math.max(l.maxCountNo, r.countNo);
    // Conteos traen costo UNITARIO: se usa cuando la línea de inventario no tiene costo (existencia 0 o item fuera de sistema)
    if (!l.unitCost) l.unitCost = r.cost || costByItem[r.item] || 0;
  });

  // Primera fecha de conteo por línea (para la gráfica de avance)
  var firstDate = {};
  cntRows.forEach(function (r) {
    if (!r.date) return;
    var k = keyOf(r.plant, r.loc, r.item);
    if (!firstDate[k] || r.date < firstDate[k]) firstDate[k] = r.date;
  });

  // --- Varianza por línea ---
  var all = Object.keys(lines).map(function (k) {
    var l = lines[k];
    l.key = k;
    // Valor en sistema = suma directa del costo de inventario (ya convertido a USD),
    // no cantidad × unitario: así no se pierde valor cuando la cantidad neta de la línea es 0.
    l.bookValue = l.inBook ? l._costTotal : 0;
    if (l.counted) {
      l.varQty = l.cntQty - l.bookQty;
      l.varValue = l.varQty * l.unitCost;
      l.flagged = Math.abs(l.varValue) >= thrUSD && thrUSD > 0;
    }
    return l;
  });

  // --- Ajustes ---
  var aw = adjWindow();
  // hasData: el dataset de ajustes está configurado (aunque hoy no haya ajustes dentro de las fechas)
  var adj = { hasData: !!(columns.adj.length && ma.plant && ma.item && ma.qty && ma.date), day: [], cum: [], window: aw, outOfWindow: 0, byDate: {} };
  if (adj.hasData) {
    raw.adj.forEach(function (r) {
      var d = toISODate(r[ma.date]);
      if (!buOk(r[ma.plant])) return;
      if (d) adj.byDate[d] = (adj.byDate[d] || 0) + 1;
      if (!d || !aw || d < aw.from || d > aw.to) { adj.outOfWindow++; return; }
      if (ma.docType && cfg.adjDocType && norm(r[ma.docType]) !== cfg.adjDocType) return;
      var plant = pName(r[ma.plant]);
      var item = keyPart(r[ma.item]);
      var loc = ma.loc ? norm(r[ma.loc]) : '';
      var qty = (num(r[ma.qty]) || 0) / (num(cfg.adjQtyDiv) || 1);
      var amount;
      if (ma.amount) amount = toUSD((num(r[ma.amount]) || 0) / (num(cfg.adjAmtDiv) || 1));
      else {
        var l = lines[keyOf(plant, loc, item)];
        amount = qty * ((l && l.unitCost) || costByItem[item] || 0);
      }
      var a = { plant: plant, loc: loc, item: item, qty: qty, amount: amount, date: d, doc: ma.doc ? r[ma.doc] : '' };
      adj.cum.push(a);
      if (d === asOf) adj.day.push(a);
    });
    adj.daySum = sumAdj(adj.day);
    adj.cumSum = sumAdj(adj.cum);
  }

  // --- Por planta ---
  var plants = {};
  all.forEach(function (l) {
    var p = plants[l.plant] || (plants[l.plant] = newAgg(l.plant));
    addToAgg(p, l);
  });
  if (adj.hasData) {
    adj.day.forEach(function (a) { (plants[a.plant] || (plants[a.plant] = newAgg(a.plant))).adjDay += a.amount; });
    adj.cum.forEach(function (a) { (plants[a.plant] || (plants[a.plant] = newAgg(a.plant))).adjCum += a.amount; });
  }
  var plantList = Object.keys(plants).sort().map(function (k) { return finishAgg(plants[k]); });
  var total = newAgg('Total');
  all.forEach(function (l) { addToAgg(total, l); });
  total.adjDay = adj.hasData ? adj.daySum.net : 0;
  total.adjCum = adj.hasData ? adj.cumSum.net : 0;
  finishAgg(total);

  // --- Avance acumulado por fecha ---
  var bookLines = all.filter(function (l) { return l.inBook; });
  var trend = dates.map(function (d) {
    var cl = 0, cv = 0;
    bookLines.forEach(function (l) { if (firstDate[l.key] && firstDate[l.key] <= d) { cl++; cv += Math.abs(l.bookValue); } });
    var pct = cfg.progressBasis === 'value'
      ? (total.bookValueAbs ? cv / total.bookValueAbs * 100 : 0)
      : (bookLines.length ? cl / bookLines.length * 100 : 0);
    return { date: d, pct: pct, target: targetFor(d) };
  });

  // --- Recuento: P/Ns marcados ---
  var flagged = all.filter(function (l) { return l.flagged; });
  var posFl = flagged.filter(function (l) { return l.varValue > 0; });
  var negFl = flagged.filter(function (l) { return l.varValue < 0; });

  // --- Diagnóstico del cruce ---
  var bookByItem = {};
  all.forEach(function (l) { if (l.inBook) { var k = l.plant + '|' + l.item; (bookByItem[k] = bookByItem[k] || []).push(l.loc); } });
  var extra = all.filter(function (l) { return l.counted && !l.inBook; });
  diag.inv.lines = all.filter(function (l) { return l.inBook; }).length;
  diag.cnt.keys = all.filter(function (l) { return l.counted; }).length;
  diag.cnt.matched = diag.cnt.keys - extra.length;
  diag.cnt.extra = extra.length;
  diag.cnt.extraItemInBook = extra.filter(function (l) { return bookByItem[l.plant + '|' + l.item]; }).length;
  diag.unmatched = extra.map(function (l) {
    return { plant: l.plant, loc: l.loc, item: l.item, qty: l.cntQty, bookLocs: (bookByItem[l.plant + '|' + l.item] || []).slice(0, 5).join(' · ') };
  });
  diag.from = from; diag.to = to;
  diag.useLoc = useLoc; diag.blankLoc = blankLoc; diag.cntBU = cntBU.length;

  model = {
    diag: diag,
    lines: all, plants: plantList, total: total, trend: trend, dates: dates, adj: adj,
    dayNumber: dates.indexOf(asOf) + 1 || dates.length + 1,
    target: targetFor(asOf),
    thrUSD: thrUSD,
    flagged: {
      lines: flagged.length,
      pct: total.countedLines ? flagged.length / total.countedLines * 100 : 0,
      posPNs: uniq(posFl.map(function (l) { return l.item; })).length,
      posAmt: posFl.reduce(function (a, l) { return a + l.varValue; }, 0),
      negPNs: uniq(negFl.map(function (l) { return l.item; })).length,
      negAmt: negFl.reduce(function (a, l) { return a + l.varValue; }, 0)
    },
    top: all.filter(function (l) { return l.counted && l.varValue > 0; }).sort(function (a, b) { return b.varValue - a.varValue; }).slice(0, 10),
    bottom: all.filter(function (l) { return l.counted && l.varValue < 0; }).sort(function (a, b) { return a.varValue - b.varValue; }).slice(0, 10),
    countDays: dates.filter(function (d) { return d <= asOf; }).length
  };
  model.pct = cfg.progressBasis === 'value' ? total.pctValue : total.pctLines;

  renderAll();
}

function newLine(plant, loc, item, desc) {
  return { plant: plant, loc: loc, item: item, desc: desc || '', inBook: false, counted: false, bookQty: 0, cntQty: 0,
    _costTotal: 0, unitCost: 0, tags: 0, maxCountNo: 0, varQty: 0, varValue: 0, flagged: false };
}
function newAgg(name) {
  return { plant: name, bookLines: 0, countedLines: 0, extraLines: 0, bookValue: 0, bookValueAbs: 0, countedValueAbs: 0,
    countedBookValue: 0, pos: 0, neg: 0, absVar: 0, flagged: 0, adjDay: 0, adjCum: 0 };
}
function addToAgg(p, l) {
  if (l.inBook) {
    p.bookLines++;
    p.bookValue += l.bookValue;
    p.bookValueAbs += Math.abs(l.bookValue);
    if (l.counted) { p.countedLines++; p.countedValueAbs += Math.abs(l.bookValue); }
  } else if (l.counted) p.extraLines++;
  if (l.counted) {
    p.countedBookValue += Math.abs(l.bookValue);
    if (l.varValue > 0) p.pos += l.varValue; else p.neg += l.varValue;
    p.absVar += Math.abs(l.varValue);
    if (l.flagged) p.flagged++;
  }
}
function finishAgg(p) {
  p.net = p.pos + p.neg;
  p.pctLines = p.bookLines ? p.countedLines / p.bookLines * 100 : (p.extraLines ? 100 : 0);
  p.pctValue = p.bookValueAbs ? p.countedValueAbs / p.bookValueAbs * 100 : p.pctLines;
  p.pct = cfg.progressBasis === 'value' ? p.pctValue : p.pctLines;
  p.accNet = p.countedBookValue ? (1 - Math.abs(p.net) / p.countedBookValue) * 100 : null;
  p.accGross = p.countedBookValue ? (1 - p.absVar / p.countedBookValue) * 100 : null;
  return p;
}
function sumAdj(list) {
  var pos = 0, neg = 0;
  list.forEach(function (a) { if (a.amount >= 0) pos += a.amount; else neg += a.amount; });
  return { lines: list.length, pns: uniq(list.map(function (a) { return a.item; })).length, pos: pos, neg: neg, net: pos + neg };
}
function targetFor(d) {
  var t = parseTargets(cfg.targets);
  var best = null;
  Object.keys(t).sort().forEach(function (k) { if (k <= d) best = t[k]; });
  return t[d] !== undefined ? t[d] : best;
}

// =====================================================================
// Render del dashboard
// =====================================================================
function renderAll() {
  $('title').textContent = (cfg.title || 'Inventario físico') + ' · Reporte diario';
  renderKPIs();
  renderPlantTable();
  renderTrend();
  renderVarTables();
  renderAdj();
  renderDiag();
  renderNotes();
  renderEmail();
}

function renderDiag() {
  var d = model.diag, c = d.cnt, i = d.inv;
  var pctMatch = c.keys ? c.matched / c.keys * 100 : 100;
  var warn = function (cond) { return cond ? ' class="bad"' : ''; };
  var rows = [
    ['Inventario: filas leídas de Domo', fmtInt(i.read), ''],
    ['Inventario: filas de las BU seleccionadas', fmtInt(i.bu), i.dupRows ? '<span class="bad">' + fmtInt(i.dupRows) + ' filas idénticas repetidas</span>' : ''],
    ['Inventario: valor leído en moneda de origen (' + cfg.currency + ')', '$' + fmtInt(i.costSrc), cfg.currency === 'MXN' ? '÷ ' + cfg.fx + ' = $' + fmtInt(i.costSrc / (num(cfg.fx) || 1)) + ' USD' : 'Sin conversión (moneda USD en Configuración)'],
    ['Inventario: valor en USD usado en las tablas', '$' + fmtInt(model.total.bookValue), ''],
    ['Inventario: líneas únicas (planta+ubicación+item) = denominador del avance', fmtInt(i.lines), i.bu > i.lines ? fmtInt(i.bu - i.lines) + ' filas se juntaron por tener la misma llave' : ''],
    ['Conteos: filas leídas de Domo', fmtInt(c.read), c.dupRows ? '<span class="bad">' + fmtInt(c.dupRows) + ' filas idénticas repetidas</span>' : ''],
    ['Conteos: filas de las BU seleccionadas', fmtInt(c.bu), ''],
    ['Conteos: fuera de fechas (' + fmtDate(d.from) + ' – ' + fmtDate(d.to) + ')', fmtInt(c.before + c.after), c.before + c.after ? fmtInt(c.before) + ' antes · ' + fmtInt(c.after) + ' después' : ''],
    ['Conteos: filas usadas', fmtInt(c.used), c.noDate ? fmtInt(c.noDate) + ' sin fecha' : ''],
    ['Llave del cruce', d.useLoc ? 'Planta + ubicación + item' : 'Planta + item', !d.useLoc && cfg.useLoc ? (fmtInt(d.blankLoc) + ' de ' + fmtInt(d.cntBU) + ' conteos sin ubicación: se cruzó sin ubicación') : ''],
    ['Conteos cruzados por item (sin ubicación exacta, item en una sola ubicación)', fmtInt(c.fallback), ''],
    ['Conteos: líneas únicas contadas', fmtInt(c.keys), ''],
    ['… que cruzan con inventario', fmtInt(c.matched), fmtPct(pctMatch)],
    ['… que NO cruzan con inventario', fmtInt(c.extra), c.extraItemInBook ? '<span class="bad">' + fmtInt(c.extraItemInBook) + ' tienen el item en inventario pero en otra ubicación</span>' : '']
  ];
  var byDate = Object.keys(c.byDate).sort().map(function (k) { return fmtDate(k) + ': ' + fmtInt(c.byDate[k]); }).join(' · ');
  var h = '<thead><tr><th>Paso</th><th class="num">Cantidad</th><th>Nota</th></tr></thead><tbody>' +
    rows.map(function (r, ix) { return '<tr' + warn(ix === 11 && c.extra > 0) + '><td>' + r[0] + '</td><td class="num">' + r[1] + '</td><td>' + r[2] + '</td></tr>'; }).join('') +
    '<tr><td>Conteos por fecha (todas las fechas leídas)</td><td></td><td>' + (byDate || '—') + '</td></tr>' +
    (model.adj.hasData ? '<tr><td>Ajustes: fechas que se suman</td><td></td><td>' + (model.adj.window ? fmtDate(model.adj.window.from) + ' – ' + fmtDate(model.adj.window.to) : 'Ninguna: el día del reporte es antes del inicio del inventario') + '</td></tr>' +
      '<tr><td>Ajustes por fecha (leídos)</td><td></td><td>' + (Object.keys(model.adj.byDate).sort().map(function (k) { return fmtDate(k) + ': ' + fmtInt(model.adj.byDate[k]); }).join(' · ') || '—') + '</td></tr>' +
      '<tr><td>Ajustes: filas usadas / fuera de fechas</td><td class="num">' + fmtInt(model.adj.cumSum.lines) + '</td><td>' + fmtInt(model.adj.outOfWindow) + ' fuera de fechas</td></tr>' : '') +
    '</tbody>';
  $('diagTable').innerHTML = h;
  var u = d.unmatched.slice(0, 15);
  $('diagSample').innerHTML = '<thead><tr><th>Planta</th><th>Ubicación (conteo)</th><th>Item (conteo)</th><th class="num">Cant.</th><th>Ubicaciones del item en inventario</th></tr></thead><tbody>' +
    (u.length ? u.map(function (x) { return '<tr><td>' + esc(x.plant) + '</td><td>' + esc(x.loc) + '</td><td>' + esc(x.item) + '</td><td class="num">' + fmtNum(x.qty) + '</td><td>' + esc(x.bookLocs || '(item no está en inventario)') + '</td></tr>'; }).join('')
      : '<tr><td colspan="5" class="hint">Todo lo contado cruza con inventario.</td></tr>') + '</tbody>';
  // Se abre solo si algo no cuadra
  if (pctMatch < 95 || c.dupRows) $('diagPanel').classList.remove('hidden');
}

function exportUnmatched() {
  var rows = model.diag.unmatched.map(function (x) { return [x.plant, x.loc, x.item, x.qty, x.bookLocs]; });
  download('conteos_sin_cruce_' + asOf + '.csv', '\uFEFF' + toCSV(['Planta', 'Ubicacion conteo', 'Item conteo', 'Cantidad', 'Ubicaciones en inventario'], rows), 'text/csv;charset=utf-8;');
}

function renderKPIs() {
  var m = model, t = m.total, k = [];
  var pace = paceOf();
  k.push(['Día', m.dayNumber, fmtDate(asOf)]);
  k.push(['Avance', fmtPct(m.pct, 2), m.target !== null && m.target !== undefined ? 'Meta ' + fmtPct(m.target) : 'Sin meta capturada']);
  if (pace) k.push(['Ritmo', '<span class="' + (pace === 'behind' ? 'bad' : 'good') + '">' + { ahead: 'Adelantados', ontrack: 'En tiempo', behind: 'Atrasados' }[pace] + '</span>',
    signed(m.pct - m.target, 2) + ' pts vs meta']);
  k.push(['Líneas contadas', fmtInt(t.countedLines) + ' / ' + fmtInt(t.bookLines), t.extraLines ? fmtInt(t.extraLines) + ' encontradas fuera de sistema' : '']);
  k.push(['Varianza neta', money(t.net, true), '+' + moneyAbs(t.pos) + ' / −' + moneyAbs(t.neg)]);
  k.push(['Exactitud neta', t.accNet === null ? '—' : fmtPct(t.accNet), t.accGross === null ? '' : 'Bruta ' + fmtPct(t.accGross)]);
  k.push(['En reconteo', fmtPct(m.flagged.pct), fmtInt(m.flagged.lines) + ' líneas ≥ ' + fmtInt(cfg.thrMXN) + ' MXN']);
  if (m.adj.hasData) k.push(['Ajustes del día', money(m.adj.daySum.net, true), fmtInt(m.adj.daySum.lines) + ' líneas · acum. ' + money(m.adj.cumSum.net)]);
  $('kpis').innerHTML = k.map(function (x) {
    return '<div class="kpi"><div class="k">' + x[0] + '</div><div class="v">' + x[1] + '</div><div class="d">' + x[2] + '</div></div>';
  }).join('');
}

function renderPlantTable() {
  var hasAdj = model.adj.hasData;
  var head = ['Planta', 'Avance', 'Líneas', 'Valor sistema', 'Var. +', 'Var. −', 'Neto', 'Exactitud', 'Reconteo'];
  if (hasAdj) head.push('Ajustes día', 'Ajustes acum.');
  var row = function (p, cls) {
    var cells = [
      esc(p.plant),
      '<span class="pbar"><i class="' + (p.pct >= 100 ? 'done' : '') + '" style="width:' + Math.min(p.pct, 100) + '%"></i></span>' + fmtPct(p.pct),
      fmtInt(p.countedLines) + ' / ' + fmtInt(p.bookLines),
      moneyAbs(p.bookValue), money(p.pos), money(p.neg), money(p.net, true),
      p.accNet === null ? '—' : fmtPct(p.accNet), fmtInt(p.flagged)
    ];
    if (hasAdj) cells.push(money(p.adjDay, true), money(p.adjCum, true));
    return '<tr class="' + (cls || '') + '">' + cells.map(function (c, i) { return '<td class="' + (i > 1 ? 'num' : '') + '">' + c + '</td>'; }).join('') + '</tr>';
  };
  $('plantTable').innerHTML = '<thead><tr>' + head.map(function (h, i) { return '<th class="' + (i > 1 ? 'num' : '') + '">' + h + '</th>'; }).join('') + '</tr></thead><tbody>' +
    model.plants.map(function (p) { return row(p); }).join('') + row(model.total, 'total') + '</tbody>';
}

function renderVarTables() {
  var table = function (rows, title) {
    var h = '<thead><tr><th>' + title + '</th><th>Planta</th><th>Ubicación</th><th>Item</th><th class="num">Sistema</th><th class="num">Conteo</th><th class="num">Var. cant.</th><th class="num">Var. $</th></tr></thead><tbody>';
    rows.forEach(function (l, i) {
      h += '<tr><td>' + (i + 1) + (l.flagged ? ' ⚑' : '') + '</td><td>' + esc(l.plant) + '</td><td>' + esc(l.loc) + '</td><td title="' + esc(l.desc) + '">' + esc(l.item) +
        '</td><td class="num">' + (l.inBook ? fmtNum(l.bookQty) : '<span class="hint" title="La línea contada no existe en inventario">no está en inventario</span>') + '</td><td class="num">' + fmtNum(l.cntQty) + '</td><td class="num">' + fmtNum(l.varQty) + '</td><td class="num">' + money(l.varValue, true) + '</td></tr>';
    });
    if (!rows.length) h += '<tr><td colspan="8" class="hint">Sin varianzas</td></tr>';
    return h + '</tbody>';
  };
  $('topTable').innerHTML = table(model.top, 'Top 10 (+)');
  $('bottomTable').innerHTML = table(model.bottom, 'Bottom 10 (−)');
}

function renderAdj() {
  var a = model.adj;
  $('adjPanel').classList.toggle('hidden', !a.hasData);
  if (!a.hasData) return;
  var byPlant = {};
  a.day.forEach(function (x) {
    var p = byPlant[x.plant] || (byPlant[x.plant] = { lines: 0, pos: 0, neg: 0 });
    p.lines++; if (x.amount >= 0) p.pos += x.amount; else p.neg += x.amount;
  });
  var w = a.window;
  var h = '<thead><tr><th>Ajustes del ' + fmtDate(asOf) + (w && asOf <= w.to ? '' : ' (fuera de las fechas de ajustes)') + '</th><th class="num">Líneas</th><th class="num">Favorable</th><th class="num">Desfavorable</th><th class="num">Neto</th></tr></thead><tbody>';
  Object.keys(byPlant).sort().forEach(function (k) {
    var p = byPlant[k];
    h += '<tr><td>' + esc(k) + '</td><td class="num">' + fmtInt(p.lines) + '</td><td class="num">' + money(p.pos) + '</td><td class="num">' + money(p.neg) + '</td><td class="num">' + money(p.pos + p.neg, true) + '</td></tr>';
  });
  var d = a.daySum, c = a.cumSum;
  h += '<tr class="total"><td>Total del día</td><td class="num">' + fmtInt(d.lines) + '</td><td class="num">' + money(d.pos) + '</td><td class="num">' + money(d.neg) + '</td><td class="num">' + money(d.net, true) + '</td></tr>';
  h += '<tr class="total"><td>Acumulado ' + (w ? '(' + fmtDate(w.from) + ' – ' + fmtDate(w.to) + ')' : '(aún no empiezan: ' + adjWindowLabel() + ')') + '</td><td class="num">' + fmtInt(c.lines) + '</td><td class="num">' + money(c.pos) + '</td><td class="num">' + money(c.neg) + '</td><td class="num">' + money(c.net, true) + '</td></tr></tbody>';
  $('adjDayTable').innerHTML = h;

  var top = a.day.slice().sort(function (x, y) { return Math.abs(y.amount) - Math.abs(x.amount); }).slice(0, 10);
  var t = '<thead><tr><th>Mayores ajustes del día</th><th>Planta</th><th>Item</th><th>Doc.</th><th class="num">Cant.</th><th class="num">Importe</th></tr></thead><tbody>';
  top.forEach(function (x, i) {
    t += '<tr><td>' + (i + 1) + '</td><td>' + esc(x.plant) + '</td><td>' + esc(x.item) + '</td><td>' + esc(x.doc || '') + '</td><td class="num">' + fmtNum(x.qty) + '</td><td class="num">' + money(x.amount, true) + '</td></tr>';
  });
  if (!top.length) t += '<tr><td colspan="6" class="hint">Sin ajustes registrados este día</td></tr>';
  $('adjTopTable').innerHTML = t + '</tbody>';
}

function renderTrend() {
  var svg = $('trend');
  var W = svg.clientWidth || 500, H = 220, m = { l: 38, r: 14, t: 12, b: 28 };
  var pts = model.trend;
  var n = pts.length;
  var x = function (i) { return m.l + (n < 2 ? (W - m.l - m.r) / 2 : i * (W - m.l - m.r) / (n - 1)); };
  var y = function (v) { return m.t + (100 - Math.max(0, Math.min(100, v))) * (H - m.t - m.b) / 100; };
  var g = '';
  [0, 25, 50, 75, 100].forEach(function (v) {
    g += '<line x1="' + m.l + '" x2="' + (W - m.r) + '" y1="' + y(v) + '" y2="' + y(v) + '" stroke="#eef0f3"/>' +
      '<text x="' + (m.l - 6) + '" y="' + (y(v) + 4) + '" font-size="11" text-anchor="end" fill="#6b7280">' + v + '%</text>';
  });
  pts.forEach(function (p, i) {
    var on = p.date === asOf;
    g += '<text x="' + x(i) + '" y="' + (H - 8) + '" font-size="11" text-anchor="middle" fill="' + (on ? '#2c2c2c' : '#6b7280') + '" font-weight="' + (on ? 700 : 400) + '">Día ' + (i + 1) + '</text>';
  });
  var line = function (key, color, dash) {
    var p = pts.map(function (q, i) { return { i: i, v: q[key], d: q.date }; }).filter(function (q) { return q.v !== null && q.v !== undefined; });
    if (!p.length) return '';
    return '<polyline fill="none" stroke="' + color + '" stroke-width="2" ' + (dash ? 'stroke-dasharray="5 4"' : '') + ' points="' +
      p.map(function (q) { return x(q.i) + ',' + y(q.v); }).join(' ') + '"/>' +
      p.map(function (q) { return '<circle cx="' + x(q.i) + '" cy="' + y(q.v) + '" r="3.5" fill="' + color + '"><title>' + fmtDate(q.d) + ': ' + fmtPct(q.v, 2) + '</title></circle>'; }).join('');
  };
  svg.innerHTML = g + line('target', '#98a2b3', true) + line('pct', '#0b6ecc', false);
}

// =====================================================================
// Notas editables por día
// =====================================================================
function note() {
  if (!notesByDate[asOf]) {
    // Hereda secciones personalizadas e interruptores del día anterior
    var prevKey = Object.keys(notesByDate).filter(function (d) { return d < asOf; }).sort().pop();
    var prev = prevKey ? notesByDate[prevKey] : null;
    notesByDate[asOf] = {
      type: 'progress', opening: '', status: '', plantNotes: '', audits: '', actions: prev ? prev.actions : '', next: '', closing: '',
      custom: prev ? prev.custom.map(function (c) { return { title: c.title, body: '' }; }) : [],
      toggles: Object.assign({}, DEFAULT_TOGGLES, prev ? prev.toggles : {})
    };
  }
  var n = notesByDate[asOf];
  n.toggles = Object.assign({}, DEFAULT_TOGGLES, n.toggles);
  n.custom = n.custom || [];
  return n;
}

var NOTE_FIELDS = ['opening', 'status', 'plantNotes', 'audits', 'actions', 'next', 'closing'];
function bindNotes() {
  NOTE_FIELDS.forEach(function (f) {
    $('n_' + f).addEventListener('input', function () { note()[f] = this.value; saveNotes(); renderEmail(); });
  });
  Object.keys(DEFAULT_TOGGLES).forEach(function (t) {
    $('t_' + t).addEventListener('change', function () { note().toggles[t] = this.checked; saveNotes(); renderEmail(); });
  });
}
function renderNotes() {
  var n = note();
  $('notesDate').textContent = '· Día ' + model.dayNumber + ' (' + fmtDate(asOf) + ')';
  $('reportType').value = n.type;
  NOTE_FIELDS.forEach(function (f) { $('n_' + f).value = n[f] || ''; });
  $('n_opening').placeholder = DEFAULT_OPENING[n.type];
  Object.keys(DEFAULT_TOGGLES).forEach(function (t) { $('t_' + t).checked = !!n.toggles[t]; });
  var fin = n.type === 'final';
  ['n_status', 'n_plantNotes', 'n_audits', 'n_actions'].forEach(function (id) { $(id).parentElement.classList.toggle('hidden', fin && id !== 'n_status'); });
  $('n_next').parentElement.classList.toggle('hidden', !fin);
  $('t_adj').parentElement.classList.toggle('hidden', !model.adj.hasData);
  renderCustomSections();
}
function renderCustomSections() {
  var box = $('customSections');
  var n = note();
  box.innerHTML = n.custom.map(function (c, i) {
    return '<div class="custom-sec"><div class="head"><input data-ci="' + i + '" data-f="title" value="' + esc(c.title) + '" placeholder="Título de la sección" />' +
      '<button class="link" data-cdel="' + i + '" title="Quitar sección">✕</button></div>' +
      '<textarea rows="3" data-ci="' + i + '" data-f="body" placeholder="Un bullet por línea">' + esc(c.body) + '</textarea></div>';
  }).join('');
  box.oninput = function (e) {
    var i = e.target.getAttribute('data-ci');
    if (i === null) return;
    n.custom[+i][e.target.getAttribute('data-f')] = e.target.value;
    saveNotes(); renderEmail();
  };
  box.onclick = function (e) {
    var i = e.target.getAttribute('data-cdel');
    if (i === null) return;
    n.custom.splice(+i, 1); saveNotes(); renderCustomSections(); renderEmail();
  };
}

// =====================================================================
// Generación del correo
// =====================================================================
function paceOf() {
  if (model.target === null || model.target === undefined) return null;
  var d = model.pct - model.target;
  return d >= 1 ? 'ahead' : d <= -1 ? 'behind' : 'ontrack';
}

function buildEmail() {
  var n = note(), m = model, t = m.total, T = n.toggles;
  var paras = [], secs = [];
  var opening = (n.opening || DEFAULT_OPENING[n.type]).trim();
  var pace = paceOf();

  if (n.type === 'progress') {
    if (T.pace && pace === 'behind')
      opening += ' Today’s pace was slower than planned; we expected to finish the day at ' + fmtPct(m.target) + ' but we are at ' + fmtPct(m.pct, 2) + '.';
    paras.push(opening);

    var status = [];
    var extra = bullets(n.status);
    var lead = extra.filter(function (b) { return b.sub.length; });        // bullets con sub-bullets (p.ej. auditoría) van primero
    var tail = extra.filter(function (b) { return !b.sub.length; });
    status = status.concat(lead);
    if (T.pace && pace === 'ahead') status.push(b('As of this evening, we are ahead of schedule, having exceeded our ' + fmtPct(m.target) + ' milestone target; overall progress is ' + fmtPct(m.pct, 2) + '.'));
    else if (T.pace && pace === 'ontrack') status.push(b('As of this evening, we are on track with our ' + fmtPct(m.target) + ' milestone target; overall progress is ' + fmtPct(m.pct, 2) + '.'));
    else if (T.pace && !pace) status.push(b('Overall progress is ' + fmtPct(m.pct, 2) + ' (' + fmtInt(t.countedLines) + ' of ' + fmtInt(t.bookLines) + ' lines counted).'));
    if (T.plants) {
      var pn = parsePlantNotes(n.plantNotes);
      // Se acepta el nombre de la planta (AMP) o su código (2200=...)
      var names = parsePlantNames(cfg.plantNames);
      Object.keys(pn).forEach(function (k) { if (names[k]) pn[names[k].toLowerCase()] = pn[names[k].toLowerCase()] || pn[k]; });
      m.plants.filter(function (p) { return p.bookLines; }).forEach(function (p) {
        var extraTxt = pn[p.plant.toLowerCase()];
        if (p.pct >= 100) status.push(b(p.plant + ' has been fully completed' + (extraTxt ? '; ' + extraTxt : '') + '.'));
        else status.push(b(p.plant + ' is currently ' + fmtPct(p.pct) + ' complete' + (extraTxt ? ', ' + extraTxt : '') + '.'));
      });
    }
    status = status.concat(tail);
    if (status.length) secs.push({ title: 'Current Status', items: status });

    var actions = bullets(n.actions);
    if (T.threshold && num(cfg.thrMXN)) {
      actions.push(b('Any count showing a variance of ' + fmtInt(cfg.thrMXN) + ' MXN or $' + fmtInt(m.thrUSD) + ' USD will be flagged for recount. Right now about ' +
        fmtPct(m.flagged.pct) + ' of the counted inventory is flagged for recount (' + fmtInt(m.flagged.lines) + ' lines).'));
    }
    if (actions.length) secs.push({ title: 'Team Actions', items: actions });

    var audits = bullets(n.audits);
    if (audits.length) secs.push({ title: 'Audits', items: audits });

    if (T.variance) {
      var v = [];
      v.push(b('Positive Variance: ' + fmtInt(m.flagged.posPNs) + ' P/Ns currently flagged for recount are contributing to a ' + moneyAbs(m.flagged.posAmt) + ' favorable variance.'));
      v.push(b('Negative Variance: ' + fmtInt(m.flagged.negPNs) + ' P/Ns are contributing to a ' + moneyAbs(m.flagged.negAmt) + ' unfavorable variance.'));
      v.push(b('Net variance on counted inventory: ' + moneyAbs(t.net) + ' ' + favor(t.net) + ' (net accuracy ' + (t.accNet === null ? 'n/a' : fmtPct(t.accNet)) + ').'));
      if (T.top) {
        var top = m.top.slice(0, 5), bot = m.bottom.slice(0, 5);
        if (top.length) v.push({ text: 'Top 5 favorable:', sub: top.map(lineTxt) });
        if (bot.length) v.push({ text: 'Bottom 5 unfavorable:', sub: bot.map(lineTxt) });
      }
      secs.push({ title: 'Variance Snapshot', note: T.disclaimer ? DISCLAIMER : '', items: v });
    }
  } else {
    paras.push(opening);
    var r = [];
    var netAdj = m.adj.hasData ? m.adj.cumSum.net : t.net;
    r.push(b('Net Adjustment: ' + moneyAbs(netAdj) + ' ' + cap(favor(netAdj))));
    if (t.accNet !== null) r.push(b('Overall Accuracy (Net): ' + fmtPct(t.accNet, 0)));
    if (num(cfg.prevAcc) !== null && t.accNet !== null)
      r.push(b('Accuracy improved ' + fmtNum(Math.round(t.accNet) - num(cfg.prevAcc)) + ' percentage points, from ' + fmtPct(num(cfg.prevAcc), 0) + ' in ' + (cfg.prevAccLabel || 'the previous inventory') + ' to ' + fmtPct(t.accNet, 0) + '.'));
    r.push(b('Completion Time (First Count): ' + m.countDays + ' days.'));
    secs.push({ title: 'Initial Results', items: r.concat(bullets(n.status)) });
    var nx = bullets(n.next);
    if (nx.length) secs.push({ title: 'Next steps', items: nx });
  }

  if (T.adj && m.adj.hasData) {
    var d = m.adj.daySum, c = m.adj.cumSum;
    var a = [];
    if (d.lines) a.push(b('Today ' + fmtInt(d.lines) + ' adjustment lines were posted across ' + fmtInt(d.pns) + ' P/Ns: ' + moneyAbs(d.pos) + ' favorable and ' + moneyAbs(d.neg) + ' unfavorable, for a net ' + moneyAbs(d.net) + ' ' + favor(d.net) + '.'));
    else if (!m.adj.window) a.push(b('No physical inventory adjustments have been posted yet (adjustment dates: ' + adjWindowLabel() + ').'));
    else a.push(b('No adjustments were posted today.'));
    a.push(b('Cumulative adjustments posted to date: ' + fmtInt(c.lines) + ' lines, net ' + moneyAbs(c.net) + ' ' + favor(c.net) + '.'));
    secs.push({ title: 'Adjustments Posted', items: a });
  }

  n.custom.forEach(function (cs) {
    var items = bullets(cs.body);
    if (cs.title && items.length) secs.push({ title: cs.title, items: items });
  });

  var closing = (n.closing || '').split(/\n\s*\n/).map(function (s) { return s.trim(); }).filter(Boolean);
  return { greeting: cfg.greeting, paras: paras, secs: secs, closing: closing, signature: cfg.signature };
}

function b(text) { return { text: text, sub: [] }; }
function bullets(txt) {
  var out = [];
  (txt || '').split('\n').map(function (l) { return l.trim(); }).filter(Boolean).forEach(function (l) {
    if (/^[-–o]\s/.test(l) && out.length) out[out.length - 1].sub.push(l.replace(/^[-–o]\s+/, ''));
    else out.push(b(l.replace(/^[•*]\s*/, '')));
  });
  return out;
}
function lineTxt(l) { return l.plant + ' · ' + l.item + (l.loc ? ' @ ' + l.loc : '') + ': ' + money(l.varValue) + ' (' + signed(l.varQty, 2) + ' units)'; }
function favor(v) { return v >= 0 ? 'favorable' : 'unfavorable'; }

function toHTML(e) {
  var li = function (it) {
    return '<li>' + esc(it.text) + (it.sub.length ? '<ul>' + it.sub.map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('') + '</ul>' : '') + '</li>';
  };
  var h = '<p>' + esc(e.greeting) + '</p>';
  e.paras.forEach(function (p) { h += '<p>' + esc(p) + '</p>'; });
  e.secs.forEach(function (s) {
    h += '<p><b><u>' + esc(s.title) + '</u></b></p>';
    if (s.note) h += '<p><i><b>' + esc(s.note) + '</b></i></p>';
    h += '<ul>' + s.items.map(li).join('') + '</ul>';
  });
  e.closing.forEach(function (p) { h += '<p>' + esc(p) + '</p>'; });
  if (e.signature) h += '<p>' + esc(e.signature).replace(/\n/g, '<br>') + '</p>';
  return h;
}
function toText(e) {
  var t = e.greeting + '\n\n' + e.paras.join('\n\n') + '\n\n';
  e.secs.forEach(function (s) {
    t += s.title + '\n';
    if (s.note) t += s.note + '\n';
    s.items.forEach(function (it) { t += '• ' + it.text + '\n'; it.sub.forEach(function (x) { t += '    o ' + x + '\n'; }); });
    t += '\n';
  });
  t += e.closing.join('\n\n');
  if (e.signature) t += '\n\n' + e.signature;
  return t.trim() + '\n';
}
function subject() {
  return (cfg.subject || '').replace('{titulo}', cfg.title || '').replace('{dia}', model.dayNumber).replace('{fecha}', fmtDate(asOf));
}

function renderEmail() {
  if (!model) return;
  $('preview').innerHTML = toHTML(buildEmail());
  $('mailMeta').innerHTML = '<b>Para:</b> ' + esc(cfg.to || '(configura destinatarios)') + (cfg.cc ? ' · <b>CC:</b> ' + esc(cfg.cc) : '') + '<br><b>Asunto:</b> ' + esc(subject());
}

// ---------- Envío ----------
function copyRich() {
  var e = buildEmail();
  var html = '<div style="font-family:Calibri,Arial,sans-serif;font-size:11pt">' + toHTML(e) + '</div>';
  var text = toText(e);
  var done = function () { toast('Correo copiado con formato. Pégalo en Outlook (Ctrl+V).'); };
  if (navigator.clipboard && window.ClipboardItem) {
    return navigator.clipboard.write([new ClipboardItem({
      'text/html': new Blob([html], { type: 'text/html' }),
      'text/plain': new Blob([text], { type: 'text/plain' })
    })]).then(done).catch(function () { fallbackCopyHtml(html); done(); });
  }
  fallbackCopyHtml(html); done();
  return Promise.resolve();
}
function fallbackCopyHtml(html) {
  var div = document.createElement('div');
  div.contentEditable = 'true';
  div.style.position = 'fixed'; div.style.left = '-9999px';
  div.innerHTML = html;
  document.body.appendChild(div);
  var range = document.createRange(); range.selectNodeContents(div);
  var sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(range);
  try { document.execCommand('copy'); } catch (err) { console.warn(err); }
  sel.removeAllRanges(); div.remove();
}

// Abre un correo nuevo con Para/CC/Asunto; el cuerpo con formato ya va en el portapapeles.
function sendMail() {
  if (!cfg.to) { toast('Configura los destinatarios en Configuración → Correo'); $('configPanel').classList.remove('hidden'); return; }
  copyRich().then(function () {
    var url = 'mailto:' + encodeURIComponent(cfg.to).replace(/%40/g, '@').replace(/%3B/gi, ';') +
      '?subject=' + encodeURIComponent(subject()) + (cfg.cc ? '&cc=' + encodeURIComponent(cfg.cc) : '');
    var a = document.createElement('a');
    a.href = url; a.target = '_blank'; a.rel = 'noopener';
    document.body.appendChild(a); a.click(); a.remove();
    toast('Se abrió el correo y el contenido está copiado: pega con Ctrl+V y envía.');
  });
}

// Borrador .eml: Outlook lo abre como correo nuevo listo para enviar, con formato.
function downloadEml() {
  var e = buildEmail();
  var html = '<html><body style="font-family:Calibri,Arial,sans-serif;font-size:11pt">' + toHTML(e) + '</body></html>';
  var eml = [
    'To: ' + (cfg.to || ''),
    cfg.cc ? 'Cc: ' + cfg.cc : null,
    'Subject: =?UTF-8?B?' + b64(subject()) + '?=',
    'X-Unsent: 1',
    'MIME-Version: 1.0',
    'Content-Type: text/html; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    b64(html).replace(/(.{76})/g, '$1\r\n')
  ].filter(function (x) { return x !== null; }).join('\r\n');
  download('Reporte_Inventario_Dia' + model.dayNumber + '_' + asOf + '.eml', eml, 'message/rfc822');
  toast('Borrador descargado: ábrelo y Outlook lo mostrará listo para enviar.');
}
function b64(str) { return btoa(unescape(encodeURIComponent(str))); }

// =====================================================================
// Configuración (formulario)
// =====================================================================
var CFG_FIELDS = ['buCodes', 'piStart', 'piEnd', 'adjStart', 'adjEnd', 'adjDocType', 'useLoc', 'invQtyDiv', 'invCostDiv', 'cntQtyDiv', 'adjQtyDiv', 'adjAmtDiv', 'costType', 'currency', 'fx', 'thrMXN', 'progressBasis',
  'prevAcc', 'prevAccLabel', 'plantNames', 'targets', 'title', 'to', 'cc', 'subject', 'greeting', 'signature'];

function fillCfgForm() {
  CFG_FIELDS.forEach(function (f) {
    var el = $('cfg_' + f);
    if (el.__missing) return;
    if (el.type === 'checkbox') el.checked = !!cfg[f]; else el.value = cfg[f] === null || cfg[f] === undefined ? '' : cfg[f];
  });
  Object.keys(SOURCES).forEach(function (key) {
    var box = $('map' + key.charAt(0).toUpperCase() + key.slice(1));
    var cols = columns[key];
    if (!cols.length) {
      box.innerHTML = '<span class="hint">' + (key === 'adj' && IN_DOMO && !datasets[2] ? 'Agrega un tercer dataset al brick para usar ajustes.' : 'Sin datos cargados todavía.') + '</span>';
      return;
    }
    box.innerHTML = SOURCES[key].fields.map(function (f) {
      var v = cfg.map[key][f.k] || '';
      return '<label>' + f.label + (f.req ? ' <span class="req">*</span>' : '') +
        '<select data-src="' + key + '" data-k="' + f.k + '" class="' + (f.req && !v ? 'missing' : '') + '"><option value="">— ninguno —</option>' +
        cols.map(function (c) { return '<option' + (c === v ? ' selected' : '') + '>' + esc(c) + '</option>'; }).join('') + '</select></label>';
    }).join('');
  });
}
function readCfgForm() {
  CFG_FIELDS.forEach(function (f) {
    var el = $('cfg_' + f);
    if (el.__missing) return;
    if (el.type === 'checkbox') cfg[f] = el.checked;
    else if (el.type === 'number') cfg[f] = el.value === '' ? null : +el.value;
    else cfg[f] = el.value;
  });
  document.querySelectorAll('select[data-src]').forEach(function (s) { cfg.map[s.getAttribute('data-src')][s.getAttribute('data-k')] = s.value; });
  fillCfgForm();
  // Si cambió el mapeo en Domo hay que volver a traer las columnas nuevas
  if (IN_DOMO) loadAll();
}
function saveCfg() { localStorage.setItem(STORE_CFG, JSON.stringify(cfg)); }
function saveNotes() { localStorage.setItem(STORE_NOTES, JSON.stringify(notesByDate)); }

function exportCfg() {
  download('config_reporte_inventario.json', JSON.stringify({ cfg: cfg, notes: notesByDate }, null, 2), 'application/json');
}
function importCfg(e) {
  var f = e.target.files[0];
  if (!f) return;
  f.text().then(function (txt) {
    var j = JSON.parse(txt);
    if (j.cfg) { cfg = Object.assign(clone(DEFAULT_CFG), j.cfg); saveCfg(); }
    if (j.notes) { notesByDate = j.notes; saveNotes(); }
    fillCfgForm(); recompute(); toast('Configuración importada');
  }).catch(function () { toast('Archivo no válido'); });
  e.target.value = '';
}

// =====================================================================
// Exportaciones CSV
// =====================================================================
function exportLines(lines, name) {
  var head = ['Planta', 'Ubicacion', 'Item', 'Descripcion', 'En sistema', 'Contado', 'Cant. sistema', 'Cant. contada', 'Var. cantidad', 'Costo unitario USD', 'Var. USD', 'Reconteo', 'Tags', 'Conteo max'];
  var rows = lines.map(function (l) {
    return [l.plant, l.loc, l.item, l.desc, l.inBook ? 'Si' : 'No', l.counted ? 'Si' : 'No', l.bookQty, l.cntQty, l.counted ? l.varQty : '', round(l.unitCost, 4),
      l.counted ? round(l.varValue, 2) : '', l.flagged ? 'Si' : '', l.tags, l.maxCountNo || ''];
  });
  download(name, '﻿' + toCSV(head, rows), 'text/csv;charset=utf-8;');
}
function exportPlants() {
  var head = ['Planta', '% avance', 'Lineas contadas', 'Lineas sistema', 'Valor sistema USD', 'Var + USD', 'Var - USD', 'Neto USD', 'Exactitud neta %', 'Reconteo', 'Ajustes dia USD', 'Ajustes acum USD'];
  var rows = model.plants.concat([model.total]).map(function (p) {
    return [p.plant, round(p.pct, 2), p.countedLines, p.bookLines, round(p.bookValue, 2), round(p.pos, 2), round(p.neg, 2), round(p.net, 2),
      p.accNet === null ? '' : round(p.accNet, 2), p.flagged, round(p.adjDay, 2), round(p.adjCum, 2)];
  });
  download('avance_por_planta_' + asOf + '.csv', '﻿' + toCSV(head, rows), 'text/csv;charset=utf-8;');
}
function exportAdj() {
  var rows = model.adj.day.map(function (a) { return [a.date, a.plant, a.loc, a.item, a.doc, a.qty, round(a.amount, 2)]; });
  download('ajustes_' + asOf + '.csv', '﻿' + toCSV(['Fecha', 'Planta', 'Ubicacion', 'Item', 'Documento', 'Cantidad', 'Importe USD'], rows), 'text/csv;charset=utf-8;');
}
function toCSV(head, rows) {
  var e = function (v) { var s = v === null || v === undefined ? '' : String(v); return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  return [head.map(e).join(',')].concat(rows.map(function (r) { return r.map(e).join(','); })).join('\r\n');
}
function download(name, content, type) {
  var blob = new Blob([content], { type: type });
  var url = URL.createObjectURL(blob);
  var a = document.createElement('a');
  a.href = url; a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
}

// =====================================================================
// Utilidades
// =====================================================================
function parseCSV(text) {
  var rows = [], row = [], field = '', q = false;
  text = text.replace(/^﻿/, '');
  for (var i = 0; i < text.length; i++) {
    var c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') q = false;
      else field += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field); rows.push(row); row = []; field = '';
    } else field += c;
  }
  if (field || row.length) { row.push(field); rows.push(row); }
  var head = rows.shift() || [];
  return rows.filter(function (r) { return r.some(function (x) { return x !== ''; }); }).map(function (r) {
    var o = {}; head.forEach(function (h, i) { o[h.trim()] = r[i]; }); return o;
  });
}
function parsePlantNames(txt) {
  var out = {};
  (txt || '').split('\n').forEach(function (l) { var p = l.split('='); if (p.length >= 2 && p[0].trim()) out[norm(p[0])] = p.slice(1).join('=').trim(); });
  return out;
}
function parsePlantNotes(txt) {
  var out = {};
  (txt || '').split('\n').forEach(function (l) { var p = l.split('='); if (p.length >= 2 && p[0].trim()) out[p[0].trim().toLowerCase()] = p.slice(1).join('=').trim(); });
  return out;
}
function parseTargets(txt) {
  var out = {};
  (txt || '').split('\n').forEach(function (l) { var p = l.split('='); if (p.length === 2) { var d = toISODate(p[0].trim()); var v = num(p[1]); if (d && v !== null) out[d] = v; } });
  return out;
}
// Acepta: 2026-12-14, 2026-12-14T08:00:00, 14/12/2026, 12/14/2026 y juliano JDE (CYYDDD)
function toISODate(v) {
  if (v === null || v === undefined || v === '') return '';
  var s = String(v).trim();
  var m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return m[1] + '-' + m[2] + '-' + m[3];
  m = s.match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4})/);
  if (m) {
    var a = +m[1], bb = +m[2];
    var day = a > 12 ? a : bb > 12 ? bb : a, mon = a > 12 ? bb : bb > 12 ? a : bb; // por defecto dd/mm
    return m[3] + '-' + pad(mon) + '-' + pad(day);
  }
  if (/^\d{12,13}$/.test(s)) return new Date(+s).toISOString().slice(0, 10); // epoch en ms
  if (/^\d{5,6}$/.test(s)) {
    var n = +s, year = 1900 + Math.floor(n / 1000), doy = n % 1000;
    var d = new Date(Date.UTC(year, 0, doy));
    return d.toISOString().slice(0, 10);
  }
  var dt = new Date(s);
  return isNaN(dt) ? '' : dt.toISOString().slice(0, 10);
}
function isoToJulian(iso) {
  var d = new Date(iso + 'T00:00:00Z');
  var start = Date.UTC(d.getUTCFullYear(), 0, 1);
  var doy = Math.floor((d - start) / 86400000) + 1;
  return (d.getUTCFullYear() - 1900) * 1000 + doy;
}
function addDays(iso, n) { var d = new Date(iso + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }
function pad(n) { return ('0' + n).slice(-2); }
function todayISO() { var d = new Date(); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
// Para cruzar: sin espacios y en mayúsculas ('A 01-02 ' = 'a01-02')
function keyPart(v) { return norm(v).toUpperCase().replace(/\s+/g, ''); }
function norm(v) { return v === null || v === undefined ? '' : String(v).trim(); }
function num(v) {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'number') return isFinite(v) ? v : null;
  var n = parseFloat(String(v).replace(/[$,\s]/g, ''));
  return isNaN(n) ? null : n;
}
function uniq(a) { var s = {}; return a.filter(function (x) { if (s[x]) return false; s[x] = true; return true; }); }
function clone(o) { return JSON.parse(JSON.stringify(o)); }
function round(v, d) { var f = Math.pow(10, d); return Math.round((v || 0) * f) / f; }
function cap(s) { return s.charAt(0).toUpperCase() + s.slice(1); }
function esc(s) { return String(s === null || s === undefined ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
function fmtInt(v) { return (Math.round(v || 0)).toLocaleString('en-US'); }
function fmtNum(v) { return (v || 0).toLocaleString('en-US', { maximumFractionDigits: 2 }); }
function fmtPct(v, d) { return v === null || v === undefined ? '—' : (+v).toLocaleString('en-US', { maximumFractionDigits: d === undefined ? 1 : d }) + '%'; }
function signed(v, d) { return (v >= 0 ? '+' : '−') + Math.abs(v).toLocaleString('en-US', { maximumFractionDigits: d || 0 }); }
function fmtDate(iso) {
  if (!iso) return '';
  var d = new Date(iso + 'T12:00:00');
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}
// Montos en USD: $2.9M, $450K, $1,250
function moneyAbs(v) {
  var a = Math.abs(v || 0);
  if (a >= 1e6) return '$' + (a / 1e6).toLocaleString('en-US', { maximumFractionDigits: 2 }) + 'M';
  if (a >= 1e4) return '$' + (a / 1e3).toLocaleString('en-US', { maximumFractionDigits: 1 }) + 'K';
  return '$' + a.toLocaleString('en-US', { maximumFractionDigits: 0 });
}
function money(v, colored) {
  var s = (v < 0 ? '−' : '') + moneyAbs(v);
  if (!colored || !v) return s;
  return '<span class="' + (v > 0 ? 'good' : 'bad') + '">' + s + '</span>';
}
function setStatus(msg, isError) { var el = $('statusMsg'); el.textContent = msg; el.style.color = isError ? '#b42318' : ''; }
function toast(msg) { var t = $('toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(t._h); t._h = setTimeout(function () { t.classList.remove('show'); }, 3200); }
function loadJSON(k, d) { try { return JSON.parse(localStorage.getItem(k)) || d; } catch (e) { return d; } }
window.addEventListener('resize', function () { if (model) renderTrend(); });

try {
  init();
} catch (err) {
  console.error(err);
  setStatus('Error al iniciar el brick: ' + (err && err.message ? err.message : err), true);
}
if (missingIds.length) {
  console.warn('Faltan elementos en el HTML del brick:', missingIds);
  var warnEl = document.getElementById('statusMsg');
  if (warnEl) {
    var w = document.createElement('div');
    w.className = 'hint';
    w.style.color = '#b42318';
    w.textContent = 'El HTML del brick no corresponde a esta versión de app.js: vuelve a pegar index.html (faltan: ' + missingIds.join(', ') + ').';
    warnEl.parentNode.appendChild(w);
  }
}
