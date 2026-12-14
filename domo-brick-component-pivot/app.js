var domo = window.domo;
var datasets = window.datasets;

// ==========================================
// CONFIGURATION
// ==========================================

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

const PAGE_SIZE = 500;   // filas que se dibujan a la vez

let pivotData = [];
let filteredData = [];
let fgValues = [];
let visibleRows = PAGE_SIZE;


// ==========================================
// LOAD DATASET (solo las columnas necesarias)
// ==========================================

async function loadData() {
    const container = document.getElementById("tableContainer");
    container.innerHTML = "<div style='padding:20px'>Cargando...</div>";

    try {
        if (!datasets || !datasets.length) {
            throw new Error("No dataset selected in the Brick.");
        }

        const fields = [...ROW_FIELDS, PIVOT_FIELD, VALUE_FIELD].join(",");
        const data = await domo.get(`/data/v1/${datasets[0]}?fields=${fields}`);

        console.log("Rows:", data.length);
        buildPivot(data);

    } catch (error) {
        console.error("ERROR:", error);
        container.innerHTML =
            `<div style="padding:20px;color:red">
                <b>Error loading dataset:</b><br>${escapeHtml(String(error))}
             </div>`;
    }
}


// ==========================================
// BUILD PIVOT
// ==========================================

function buildPivot(data) {
    if (!data || data.length === 0) {
        document.getElementById("tableContainer").innerHTML =
            "<div style='padding:20px'>No data</div>";
        return;
    }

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
            grouped.set(key, g);
        }

        // UseQty por FG (máximo), guardado solo si existe
        const fg = row[PIVOT_FIELD];
        if (fg !== null && fg !== undefined && fg !== "") {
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
    }

    fgValues = [...fgSet].sort();
    pivotData = [...grouped.values()];
    filteredData = pivotData;
    visibleRows = PAGE_SIZE;

    console.log("Componentes:", pivotData.length, "FG:", fgValues.length);
    renderTable();
}


// ==========================================
// RENDER TABLE (por páginas, con array.join)
// ==========================================

function renderTable() {
    const container = document.getElementById("tableContainer");
    const rows = filteredData.slice(0, visibleRows);
    const parts = [];

    parts.push(
        `<div style="padding:6px 0">Mostrando ${rows.length.toLocaleString()} de ` +
        `${filteredData.length.toLocaleString()} componentes · ${fgValues.length.toLocaleString()} FG</div>`
    );

    parts.push('<table id="pivotTable"><thead><tr>');
    ROW_FIELDS.forEach(f => parts.push(`<th>${escapeHtml(f)}</th>`));
    fgValues.forEach(fg => parts.push(`<th>${escapeHtml(fg)}</th>`));
    parts.push("</tr></thead><tbody>");

    for (const row of rows) {
        parts.push("<tr>");
        for (const f of ROW_FIELDS) {
            const v = row[f];
            parts.push(`<td${isNumeric(v) ? ' class="numeric"' : ""}>${formatValue(v)}</td>`);
        }
        for (const fg of fgValues) {
            parts.push(`<td class="numeric">${formatValue(row._fg[fg] || 0)}</td>`);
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
            renderTable();
        });
    }
}


// ==========================================
// HELPERS
// ==========================================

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

function exportToCSV() {
    if (!filteredData.length) {
        alert("No data available to export.");
        return;
    }

    const q = v => `"${String(v ?? "").replace(/"/g, '""')}"`;

    // Una cadena por línea: el Blob las une sin crear un string gigante
    const lines = ["﻿" + [...ROW_FIELDS, ...fgValues].map(q).join(",") + "\r\n"];

    for (const row of filteredData) {
        const values = [
            ...ROW_FIELDS.map(f => row[f]),
            ...fgValues.map(fg => row._fg[fg] || 0)
        ];
        lines.push(values.map(q).join(",") + "\r\n");
    }

    const blob = new Blob(lines, { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "Component_Pivot_" + new Date().toISOString().slice(0, 10) + ".csv";
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
}


// ==========================================
// EVENTS
// ==========================================

document.getElementById("exportButton").addEventListener("click", exportToCSV);

let searchTimer = null;
document.getElementById("searchBox").addEventListener("input", function () {
    clearTimeout(searchTimer);
    const search = this.value.toLowerCase().trim();

    searchTimer = setTimeout(() => {
        filteredData = !search
            ? pivotData
            : pivotData.filter(row =>
                ROW_FIELDS.some(f => String(row[f] ?? "").toLowerCase().includes(search))
              );
        visibleRows = PAGE_SIZE;
        renderTable();
    }, 300);
});


// ==========================================
// START
// ==========================================

loadData();
