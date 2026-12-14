var domo = window.domo;
var datasets = window.datasets;

// ==========================================
// CONFIGURATION
// ==========================================

// ---- datasets[0]: componentes (UseQty por FG) ----

// Campo que identifica una fila del pivot (una fila por componente)
const KEY_FIELD = "COMPONENT";

const ROW_FIELDS = [
    "COMPONENT",
    "C-12", "C-11", "C-10", "C-9", "C-8", "C-7",
    "C-6", "C-5", "C-4", "C-3", "C-2", "C-1",
    "D-1", "D-2", "D-3", "D-4", "D-5", "D-6",
    "ON_HAND", "ON_HAND_COST",
    "Average", "Max_Consumo", "LeadTime", "MOQ",
    "QTY_ORDEN", "MOH"
];

const PIVOT_FIELD = "FG";
const VALUE_FIELD = "UseQty";

const MAX_FIELDS = ["Max_Consumo", "LeadTime", "MOQ"];   // se toma el máximo
const AVG_FIELDS = ["Average"];                          // se toma el promedio

// Opcionales: si el dataset no los trae, Family queda "#N/A" y $$PO_usd en 0
const FAMILY_FIELD = "Family";
const PO_USD_SOURCE_FIELD = "PO_COST_USD";   // columna del dataset
const PO_USD_FIELD = "$$PO_usd";             // nombre con el que se muestra

const ON_HAND_FIELD = "ON_HAND";
const ON_HAND_COST_FIELD = "ON_HAND_COST";

// COST_OH_USD = ON_HAND_COST / TIPO_CAMBIO
const TIPO_CAMBIO = 18.52;

// ---- datasets[1]: demanda ----

const DEMAND_ITEM_FIELD = "CPWF_ORDER_ITEM_NUMBER_SECOND";   // FG
const DEMAND_DATE_FIELD = "Date";                            // fecha de la demanda
const DEMAND_QTY_FIELD = "Qty_Demanda";                      // cantidad

// Filtro de planta: pon aquí el nombre de la columna de planta del dataset
// de demanda. Vacío = no se filtra (el dataset ya viene solo con la 2200).
const DEMAND_PLANT_FIELD = "";
const DEMAND_PLANT = "2200";

// Fechas con "/" se leen como dd/mm/yyyy ("MDY" para mm/dd/yyyy)
const SLASH_DATE_ORDER = "DMY";

// Los meses cargados (2-6) se repiten hasta cubrir este horizonte
const HORIZON_MONTHS = 60;

// ---- vista ----

const PAGE_SIZE = 500;   // filas que se dibujan a la vez

const BUCKETS = [
    "0-6 Months", "6-12 Months", ">1 Year", ">2 Year",
    "> 3 Year", "> 4 Year", "> 5 Year"
];

const MONTH_NAMES = ["ene", "feb", "mar", "abr", "may", "jun",
                     "jul", "ago", "sep", "oct", "nov", "dic"];

let pivotData = [];
let fgValues = [];
let demandRows = [];      // [{ FG, months: [60] }]
let monthLabels = [];
let loadedMonthLabels = [];
let demandStats = null;

let activeTab = "resumen";
let filteredComponents = [];   // componentes filtrados por la búsqueda (para las pivotes)
let filteredData = [];
let visibleRows = PAGE_SIZE;


// ==========================================
// LOAD DATASETS
// ==========================================

async function loadData() {
    const container = document.getElementById("tableContainer");
    container.innerHTML = "<div style='padding:20px'>Cargando...</div>";

    try {
        if (!datasets || datasets.length < 2) {
            throw new Error(
                "El brick necesita 2 datasets: componentes en la posición 1 y demanda en la posición 2."
            );
        }

        const componentFields = [...ROW_FIELDS, PIVOT_FIELD, VALUE_FIELD];
        const demandFields = [DEMAND_ITEM_FIELD, DEMAND_DATE_FIELD, DEMAND_QTY_FIELD];
        if (DEMAND_PLANT_FIELD) demandFields.push(DEMAND_PLANT_FIELD);

        const [componentData, demandData] = await Promise.all([
            fetchDataset(datasets[0], [...componentFields, FAMILY_FIELD, PO_USD_SOURCE_FIELD]),
            fetchDataset(datasets[1], demandFields)
        ]);

        console.log("Rows componentes:", componentData.length, "Rows demanda:", demandData.length);

        checkFields(componentData, componentFields, "componentes");
        checkFields(demandData, demandFields, "demanda");

        buildPivot(componentData);
        buildDemand(demandData);
        computeShortage();

        filteredData = pivotData;
        filteredComponents = pivotData;
        render();

    } catch (error) {
        console.error("ERROR:", error);
        container.innerHTML =
            `<div style="padding:20px;color:red;white-space:pre-line">
                <b>Error loading dataset:</b><br>${escapeHtml(error.message || String(error))}
             </div>`;
    }
}

// Pide solo las columnas necesarias; si alguna no existe (ej. Family),
// Domo rechaza la consulta y se vuelve a pedir el dataset completo.
async function fetchDataset(alias, fields) {
    try {
        return await domo.get(`/data/v1/${alias}?fields=${fields.join(",")}`);
    } catch (e) {
        console.warn(`fields= falló para ${alias}, se pide sin filtrar columnas`, e);
        return await domo.get(`/data/v1/${alias}`);
    }
}

function checkFields(data, fields, name) {
    if (!data || !data.length) return;
    const available = Object.keys(data[0]);
    const missing = fields.filter(f => !available.includes(f));
    if (missing.length) {
        throw new Error(
            `Al dataset de ${name} le faltan las columnas: ${missing.join(", ")}.\n` +
            `Columnas disponibles: ${available.join(", ")}.\n` +
            `Ajusta los nombres en la sección CONFIGURATION de app.js.`
        );
    }
}


// ==========================================
// BUILD PIVOT (una fila por componente)
// ==========================================

function buildPivot(data) {
    const fgSet = new Set();
    const grouped = new Map();

    for (const row of data) {
        const key = String(row[KEY_FIELD] ?? "");
        let g = grouped.get(key);

        if (!g) {
            g = { _fg: {}, _sum: {}, _cnt: {} };
            ROW_FIELDS.forEach(f => g[f] = row[f]);
            MAX_FIELDS.forEach(f => g[f] = null);
            AVG_FIELDS.forEach(f => g[f] = null);
            g.Family = row[FAMILY_FIELD] || "#N/A";
            g[PO_USD_FIELD] = toNumber(row[PO_USD_SOURCE_FIELD]) || 0;
            grouped.set(key, g);
        }

        // UseQty por FG (máximo), guardado solo si existe
        const fg = normalizeItem(row[PIVOT_FIELD]);
        if (fg) {
            fgSet.add(fg);
            const qty = Number(row[VALUE_FIELD]) || 0;
            g._fg[fg] = Math.max(g._fg[fg] || 0, qty);
        }

        MAX_FIELDS.forEach(f => {
            const v = toNumber(row[f]);
            if (v !== null && (g[f] === null || v > g[f])) g[f] = v;
        });

        AVG_FIELDS.forEach(f => {
            const v = toNumber(row[f]);
            if (v !== null) {
                g._sum[f] = (g._sum[f] || 0) + v;
                g._cnt[f] = (g._cnt[f] || 0) + 1;
            }
        });
    }

    for (const g of grouped.values()) {
        AVG_FIELDS.forEach(f => {
            g[f] = g._cnt[f] ? g._sum[f] / g._cnt[f] : null;
        });
        delete g._sum;
        delete g._cnt;
        g.COST_OH_USD = (toNumber(g[ON_HAND_COST_FIELD]) || 0) / TIPO_CAMBIO;
    }

    fgValues = [...fgSet].sort();
    pivotData = [...grouped.values()];

    console.log("Componentes:", pivotData.length, "FG:", fgValues.length);
}


// ==========================================
// BUILD DEMAND (distinct item+fecha, planta, replicar a 60 meses)
// ==========================================

function buildDemand(data) {
    const monthly = new Map();    // FG -> Map(monthIndex -> qty)
    let minMonth = null;
    let maxMonth = null;

    // Solo demanda del mes actual en adelante
    const today = new Date();
    const currentMonth = today.getFullYear() * 12 + today.getMonth();

    const seenQty = new Map();
    const stats = {
        total: data.length, otherPlant: 0, noItem: 0, badDate: 0, past: 0,
        duplicate: 0, duplicateOtherQty: 0, used: 0, badDateSample: null
    };

    for (const row of data) {
        if (DEMAND_PLANT_FIELD && String(row[DEMAND_PLANT_FIELD] ?? "").trim() !== DEMAND_PLANT) {
            stats.otherPlant++;
            continue;
        }

        const item = normalizeItem(row[DEMAND_ITEM_FIELD]);
        const month = toMonthIndex(row[DEMAND_DATE_FIELD]);
        if (!item) { stats.noItem++; continue; }
        if (month === null) {
            stats.badDate++;
            if (stats.badDateSample === null) stats.badDateSample = row[DEMAND_DATE_FIELD];
            continue;
        }
        if (month < currentMonth) { stats.past++; continue; }

        // distinct por item + fecha (se queda la primera fila)
        const qty = Number(row[DEMAND_QTY_FIELD]) || 0;
        const distinctKey = item + "||" + String(row[DEMAND_DATE_FIELD]);
        if (seenQty.has(distinctKey)) {
            if (seenQty.get(distinctKey) === qty) stats.duplicate++;
            else stats.duplicateOtherQty++;
            continue;
        }
        seenQty.set(distinctKey, qty);
        stats.used++;

        if (!monthly.has(item)) monthly.set(item, new Map());
        const m = monthly.get(item);
        m.set(month, (m.get(month) || 0) + qty);

        if (minMonth === null || month < minMonth) minMonth = month;
        if (maxMonth === null || month > maxMonth) maxMonth = month;
    }

    if (minMonth === null) {
        throw new Error(
            DEMAND_PLANT_FIELD
                ? `No hay demanda para la planta ${DEMAND_PLANT}. Revisa DEMAND_PLANT_FIELD y DEMAND_DATE_FIELD.`
                : `No hay demanda del mes actual (${monthLabel(currentMonth)}) en adelante. Revisa DEMAND_DATE_FIELD.`
        );
    }

    // Meses cargados: del primero al último (un mes sin demanda cuenta como 0)
    const cycle = maxMonth - minMonth + 1;

    loadedMonthLabels = [];
    for (let i = 0; i < cycle; i++) loadedMonthLabels.push(monthLabel(minMonth + i));

    monthLabels = [];
    for (let i = 0; i < HORIZON_MONTHS; i++) monthLabels.push(monthLabel(minMonth + i));

    // Una fila por FG del BOM (igual que la tabla 1 del Excel), más los FG
    // con demanda que no aparecen en el dataset de componentes
    const bomSet = new Set(fgValues);
    const allFg = [...new Set([...fgValues, ...monthly.keys()])].sort();

    demandRows = allFg.map(fg => {
        const m = monthly.get(fg);
        const months = new Array(HORIZON_MONTHS);
        for (let i = 0; i < HORIZON_MONTHS; i++) {
            months[i] = m ? (m.get(minMonth + (i % cycle)) || 0) : 0;
        }
        return { FG: fg, inBom: bomSet.has(fg), hasDemand: !!m, months };
    });

    stats.fgWithDemand = monthly.size;
    stats.fgWithoutBom = [...monthly.keys()].filter(fg => !bomSet.has(fg)).length;
    stats.bomFgWithoutDemand = fgValues.filter(fg => !monthly.has(fg)).length;
    demandStats = stats;
    console.log("Diagnóstico demanda:", stats);
}


// ==========================================
// CORTO: saldo mes a mes, MesCorto y Bucket
// ==========================================

function computeShortage() {
    const demandByFg = new Map(demandRows.map(d => [d.FG, d.months]));

    for (const row of pivotData) {
        const balances = new Array(HORIZON_MONTHS);
        let balance = toNumber(row[ON_HAND_FIELD]) || 0;
        let mesCorto = 0;

        for (let i = 0; i < HORIZON_MONTHS; i++) {
            let consumo = 0;
            for (const fg in row._fg) {
                const months = demandByFg.get(fg);
                if (months) consumo += row._fg[fg] * months[i];
            }
            balance -= consumo;
            balances[i] = balance;
            if (balance >= 0) mesCorto++;
        }

        row._balances = balances;
        row.MesCorto = mesCorto;
        row.Bucket = bucketFor(mesCorto);
    }
}

function bucketFor(m) {
    if (m <= 6) return "0-6 Months";
    if (m <= 12) return "6-12 Months";
    if (m <= 24) return ">1 Year";
    if (m <= 36) return ">2 Year";
    if (m <= 48) return "> 3 Year";
    if (m <= 60) return "> 4 Year";
    return "> 5 Year";
}


// ==========================================
// COLUMNS
// ==========================================

// Mismo orden que la tabla 2 del Excel
function componentColumns() {
    const cols = [
        { label: "Family", get: r => r.Family },
        { label: "MesCorto", get: r => r.MesCorto },
        { label: "Bucket", get: r => r.Bucket }
    ];
    ROW_FIELDS.forEach(f => {
        cols.push({ label: f, get: r => r[f] });
        if (f === ON_HAND_COST_FIELD) cols.push({ label: "COST_OH_USD", get: r => r.COST_OH_USD });
        if (f === "QTY_ORDEN") cols.push({ label: PO_USD_FIELD, get: r => r[PO_USD_FIELD] });
    });
    fgValues.forEach(fg => cols.push({ label: fg, get: r => r._fg[fg] || 0 }));
    monthLabels.forEach((m, i) => cols.push({ label: m, get: r => r._balances[i], balance: true }));
    return cols;
}

function demandColumns() {
    const cols = [
        { label: "FG", get: r => r.FG },
        { label: "En BOM", get: r => r.inBom ? "Sí" : "No" },
        { label: "Con demanda", get: r => r.hasDemand ? "Sí" : "No" }
    ];
    monthLabels.forEach((m, i) => cols.push({ label: m, get: r => r.months[i] }));
    return cols;
}


// ==========================================
// RENDER
// ==========================================

function render() {
    const status = document.getElementById("statusMsg");
    status.textContent = monthLabels.length
        ? `${DEMAND_PLANT_FIELD ? `Planta ${DEMAND_PLANT} · ` : ""}Meses cargados: ${loadedMonthLabels.join(", ")} ` +
          `(se repiten de ${monthLabels[0]} a ${monthLabels[monthLabels.length - 1]})` +
          (activeTab === "demanda" ? "\n" + demandDiagnostics() : "")
        : "";

    if (activeTab === "resumen") {
        renderSummary();
    } else if (activeTab === "componentes") {
        renderTable(componentColumns(), "componentes");
    } else {
        renderTable(demandColumns(), "FG");
    }
}

function renderTable(cols, noun) {
    const container = document.getElementById("tableContainer");
    const rows = filteredData.slice(0, visibleRows);
    const parts = [];

    parts.push(
        `<div style="padding:6px 0">Mostrando ${rows.length.toLocaleString()} de ` +
        `${filteredData.length.toLocaleString()} ${noun}</div>`
    );

    parts.push('<table class="data-table"><thead><tr>');
    cols.forEach(c => parts.push(`<th>${escapeHtml(c.label)}</th>`));
    parts.push("</tr></thead><tbody>");

    for (const row of rows) {
        parts.push("<tr>");
        for (const c of cols) {
            const v = c.get(row);
            const classes = [];
            if (isNumeric(v)) classes.push("numeric");
            if (c.balance && v < 0) classes.push("neg");
            parts.push(`<td${classes.length ? ` class="${classes.join(" ")}"` : ""}>${formatValue(v)}</td>`);
        }
        parts.push("</tr>");
    }

    parts.push("</tbody></table>");

    if (rows.length < filteredData.length) {
        parts.push(`<button id="moreButton" style="margin:10px 0">Ver ${PAGE_SIZE} más</button>`);
    }

    container.innerHTML = parts.join("");

    const more = document.getElementById("moreButton");
    if (more) {
        more.addEventListener("click", () => {
            visibleRows += PAGE_SIZE;
            render();
        });
    }
}


// ==========================================
// RESUMEN (las 4 pivotes de la hoja "Pivote")
// ==========================================

function buildSummaries(rows) {
    const byBucket = new Map();
    const byBucketFamily = new Map();
    const byFamilyBucket = new Map();

    const add = (map, key) => {
        if (!map.has(key)) map.set(key, { count: 0, cost: 0, po: 0, children: new Map() });
        return map.get(key);
    };
    const acc = (node, r) => {
        node.count++;
        node.cost += r.COST_OH_USD || 0;
        node.po += r[PO_USD_FIELD] || 0;
    };

    for (const r of rows) {
        acc(add(byBucket, r.Bucket), r);

        const bf = add(byBucketFamily, r.Bucket);
        acc(bf, r);
        acc(add(bf.children, r.Family), r);

        const fb = add(byFamilyBucket, r.Family);
        acc(fb, r);
        acc(add(fb.children, r.Bucket), r);
    }

    const total = { count: 0, cost: 0, po: 0 };
    rows.forEach(r => acc(total, r));

    return { byBucket, byBucketFamily, byFamilyBucket, total };
}

const sortBuckets = keys => [...keys].sort((a, b) => BUCKETS.indexOf(a) - BUCKETS.indexOf(b));
const sortFamilies = keys => [...keys].sort((a, b) =>
    (a === "#N/A") - (b === "#N/A") || String(a).localeCompare(String(b)));

function renderSummary() {
    const s = buildSummaries(filteredComponents);
    const money = v => formatValue(v);

    const flat = (title, map, valueCols) => {
        const parts = [`<div class="summary-card"><h4>${title}</h4><table class="data-table"><thead><tr><th>Bucket</th>`];
        valueCols.forEach(c => parts.push(`<th>${c.label}</th>`));
        parts.push("</tr></thead><tbody>");
        sortBuckets(map.keys()).forEach(k => {
            const n = map.get(k);
            parts.push(`<tr><td>${escapeHtml(k)}</td>`);
            valueCols.forEach(c => parts.push(`<td class="numeric">${c.get(n)}</td>`));
            parts.push("</tr>");
        });
        parts.push(`<tr class="total"><td>Grand Total</td>`);
        valueCols.forEach(c => parts.push(`<td class="numeric">${c.get(s.total)}</td>`));
        parts.push("</tr></tbody></table></div>");
        return parts.join("");
    };

    const nested = (title, firstLabel, map, sortOuter, sortInner) => {
        const parts = [`<div class="summary-card"><h4>${title}</h4><table class="data-table"><thead><tr>` +
            `<th>${firstLabel}</th><th>Sum of COST_OH_USD</th><th>Sum of $$PO_usd</th></tr></thead><tbody>`];
        sortOuter(map.keys()).forEach(k => {
            const n = map.get(k);
            parts.push(`<tr class="subtotal"><td>${escapeHtml(k)}</td>` +
                `<td class="numeric">${money(n.cost)}</td><td class="numeric">${money(n.po)}</td></tr>`);
            sortInner(n.children.keys()).forEach(ck => {
                const c = n.children.get(ck);
                parts.push(`<tr><td class="indent">${escapeHtml(ck)}</td>` +
                    `<td class="numeric">${money(c.cost)}</td><td class="numeric">${money(c.po)}</td></tr>`);
            });
        });
        parts.push(`<tr class="total"><td>Grand Total</td><td class="numeric">${money(s.total.cost)}</td>` +
            `<td class="numeric">${money(s.total.po)}</td></tr></tbody></table></div>`);
        return parts.join("");
    };

    document.getElementById("tableContainer").innerHTML =
        // Renglón 1: pivotes por bucket · Renglón 2: Bucket/Family y Family/Bucket
        '<div class="summary-grid">' +
        '<div class="summary-row">' +
        flat("Componentes por bucket", s.byBucket, [
            { label: "Count of Bucket", get: n => formatValue(n.count) }
        ]) +
        flat("Costo por bucket", s.byBucket, [
            { label: "Sum of COST_OH_USD", get: n => money(n.cost) },
            { label: "Sum of $$PO_usd", get: n => money(n.po) }
        ]) +
        "</div>" +
        '<div class="summary-row">' +
        nested("Bucket / Family", "Bucket", s.byBucketFamily, sortBuckets, sortFamilies) +
        nested("Family / Bucket", "Family", s.byFamilyBucket, sortFamilies, sortBuckets) +
        "</div>" +
        "</div>";
}


// ==========================================
// HELPERS
// ==========================================

// Mes como número continuo (año*12 + mes) para poder sumar/restar meses
function toMonthIndex(value) {
    if (value === null || value === undefined || value === "") return null;
    const s = String(value).trim();

    // Juliano JDE (CYYDDD), ej. 125305
    if (/^1\d{5}$/.test(s)) {
        const n = Number(s);
        const year = 1900 + Math.floor(n / 1000);
        const d = new Date(year, 0, n % 1000);
        return d.getFullYear() * 12 + d.getMonth();
    }

    let m = s.match(/^(\d{4})-(\d{1,2})/);
    if (m) return Number(m[1]) * 12 + Number(m[2]) - 1;

    m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
    if (m) {
        const month = SLASH_DATE_ORDER === "DMY" ? Number(m[2]) : Number(m[1]);
        return Number(m[3]) * 12 + month - 1;
    }

    const d = new Date(s);
    return isNaN(d) ? null : d.getFullYear() * 12 + d.getMonth();
}

// Mismo item escrito igual en los dos datasets (JDE suele traer espacios)
function normalizeItem(value) {
    return String(value ?? "").trim().toUpperCase();
}

function demandDiagnostics() {
    const d = demandStats;
    if (!d) return "";
    const parts = [
        `Filas de demanda: ${d.total.toLocaleString()}`,
        `usadas: ${d.used.toLocaleString()}`,
        `meses anteriores: ${d.past.toLocaleString()}`,
        `duplicadas (mismo item, fecha y cantidad): ${d.duplicate.toLocaleString()}`,
        `misma fecha con otra cantidad (descartadas): ${d.duplicateOtherQty.toLocaleString()}`
    ];
    if (d.otherPlant) parts.push(`otra planta: ${d.otherPlant.toLocaleString()}`);
    if (d.noItem) parts.push(`sin item: ${d.noItem.toLocaleString()}`);
    if (d.badDate) parts.push(`fecha no reconocida: ${d.badDate.toLocaleString()} (ej. "${d.badDateSample}")`);
    return parts.join(" · ") +
        `\nFG con demanda: ${d.fgWithDemand.toLocaleString()} · ` +
        `con demanda pero sin BOM: ${d.fgWithoutBom.toLocaleString()} · ` +
        `en BOM sin demanda: ${d.bomFgWithoutDemand.toLocaleString()}`;
}

function monthLabel(index) {
    const year = Math.floor(index / 12);
    return MONTH_NAMES[index % 12] + "-" + String(year).slice(-2);
}

function toNumber(value) {
    if (value === null || value === undefined || value === "") return null;
    const n = Number(value);
    return isNaN(n) ? null : n;
}

function isNumeric(value) {
    return toNumber(value) !== null;
}

function formatValue(value) {
    if (value === null || value === undefined || value === "") return "";
    if (isNumeric(value)) {
        return Number(value).toLocaleString("en-US", { maximumFractionDigits: 2 });
    }
    return escapeHtml(String(value));
}

function escapeHtml(s) {
    return String(s)
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;");
}


// ==========================================
// EXPORT CSV (desde los datos, no desde la tabla)
// ==========================================

function exportToCSV(what) {
    const q = v => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const lines = [];

    if (what === "resumen") {
        const s = buildSummaries(filteredComponents);
        const line = values => lines.push(values.map(q).join(",") + "\r\n");

        line(["Componentes por bucket"]);
        line(["Bucket", "Count of Bucket"]);
        sortBuckets(s.byBucket.keys()).forEach(k => line([k, s.byBucket.get(k).count]));
        line(["Grand Total", s.total.count]);
        line([]);

        line(["Costo por bucket"]);
        line(["Bucket", "Sum of COST_OH_USD", "Sum of $$PO_usd"]);
        sortBuckets(s.byBucket.keys()).forEach(k => {
            const n = s.byBucket.get(k);
            line([k, n.cost, n.po]);
        });
        line(["Grand Total", s.total.cost, s.total.po]);
        line([]);

        // Pivotes anidadas: fila de subtotal por grupo y luego su detalle
        const nested = (title, outerLabel, innerLabel, map, sortOuter, sortInner) => {
            line([title]);
            line([outerLabel, innerLabel, "Sum of COST_OH_USD", "Sum of $$PO_usd"]);
            sortOuter(map.keys()).forEach(k => {
                const n = map.get(k);
                line([k, "Total " + k, n.cost, n.po]);
                sortInner(n.children.keys()).forEach(ck => {
                    const c = n.children.get(ck);
                    line([k, ck, c.cost, c.po]);
                });
            });
            line(["Grand Total", "", s.total.cost, s.total.po]);
            line([]);
        };

        nested("Bucket / Family", "Bucket", "Family", s.byBucketFamily, sortBuckets, sortFamilies);
        nested("Family / Bucket", "Family", "Bucket", s.byFamilyBucket, sortFamilies, sortBuckets);
    } else {
        const cols = activeTab === "componentes" ? componentColumns() : demandColumns();
        if (!filteredData.length) {
            alert("No data available to export.");
            return;
        }
        lines.push(cols.map(c => q(c.label)).join(",") + "\r\n");
        // Una cadena por línea: el Blob las une sin crear un string gigante
        for (const row of filteredData) {
            lines.push(cols.map(c => q(c.get(row))).join(",") + "\r\n");
        }
    }

    lines[0] = "﻿" + lines[0];
    const blob = new Blob(lines, { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `CTB_${what}_` + new Date().toISOString().slice(0, 10) + ".csv";
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
}


// ==========================================
// EVENTS
// ==========================================

function applySearch() {
    const search = document.getElementById("searchBox").value.toLowerCase().trim();

    filteredComponents = !search
        ? pivotData
        : pivotData.filter(row =>
            ROW_FIELDS.some(f => String(row[f] ?? "").toLowerCase().includes(search)) ||
            String(row.Family).toLowerCase().includes(search)
          );

    filteredData = activeTab === "demanda"
        ? (!search ? demandRows : demandRows.filter(r => r.FG.toLowerCase().includes(search)))
        : filteredComponents;
    visibleRows = PAGE_SIZE;
    render();
}

document.getElementById("exportButton").addEventListener("click", () => exportToCSV(activeTab));

document.querySelectorAll(".tab").forEach(btn => {
    btn.addEventListener("click", () => {
        document.querySelectorAll(".tab").forEach(b => b.classList.toggle("active", b === btn));
        activeTab = btn.dataset.tab;
        applySearch();
    });
});

let searchTimer = null;
document.getElementById("searchBox").addEventListener("input", () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(applySearch, 300);
});


// ==========================================
// START
// ==========================================

loadData();
