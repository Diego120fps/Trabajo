# Brick Domo: Inventario físico - Reporte diario automático

Cruza **inventario en sistema** contra **conteos (tags)** y, opcionalmente, **ajustes registrados**; calcula avance por planta, varianzas, reconteos y genera el correo diario de avance (o el de cierre) listo para enviar.

## Montarlo en Domo
1. Crea un brick nuevo (Domo Bricks → Blank) y pega `index.html`, `style.css` y `app.js` en sus pestañas.
2. En el botón de datasets (esquina inferior izquierda) asigna **en este orden**:
   1. Dataset de inventario (planta, ubicación, item, cantidad, costo).
   2. Dataset de conteos (tag, planta, ubicación, item, cantidad contada, núm. de conteo, fecha).
   3. *(Opcional)* Dataset de ajustes (planta, item, cantidad, importe, fecha, documento).
3. Abre **Configuración**: ya viene el mapeo de columnas de JDE (ILOC_*, CCD_*, IL_*), BU 2200, moneda MXN (todo se convierte a USD con el tipo de cambio 19.6598) y umbral 40,000 MXN.
   Costo: inventario = valor total de la línea (`ILOC_COST_ON_HAND`), conteos = costo unitario (`CCD_Unit_Cost`),
   ajustes = importe total (`IL_AMOUNT_EXTENDED_COST_PRICE`). Cambia lo que necesites, p. ej. la fecha de inicio y las metas por día.
4. Captura destinatarios, CC y asunto en la sección **Correo**.

## Filtros que se mandan a Domo
| Fuente | Filtro |
|---|---|
| Inventario | `ILOC_BRANCH_PLANT` = cada BU (1221, 2200) |
| Conteos | `CCD_Business_Unit` = cada BU, `CCD_Count_Date` desde el inicio del inventario hasta el día del reporte |
| Ajustes | `IL_BUSINESS_UNIT` = cada BU, `IL_DOCUMENT_TYPE` = 'PI', `IL_DATE_ORDER_TRANSACTION` desde el inicio hasta el día del reporte |

- Se hace una consulta por BU con `=` (el `in (...)` no fue confiable en la Data API).
- Los BU, el tipo de documento y las **fechas de inicio y fin del inventario físico** (16–18 dic) se cambian en Configuración → Filtros de Domo.
  Conteos y ajustes acumulados solo toman días dentro de esas fechas.
  Los **ajustes** tienen sus propias fechas (**Ajustes desde / hasta**, por defecto 16–18 dic), independientes de las de conteos:
  así se pueden simular conteos antes sin sumar ajustes que no son del inventario. Si el día del reporte es antes de "Ajustes desde", salen en 0.
- Las consultas se ordenan por todas las columnas para que la paginación de 5,000 filas no repita ni salte filas.
  Si la fecha de inicio va vacía, se lee solo el día del reporte (`= día actual`); con fecha de inicio se obtiene el avance acumulado y la gráfica por día.
  Lo del día (ajustes del día, columna "Ajustes día") siempre es solo el día del reporte.
- Si la fecha viene como juliano de JDE (CYYDDD) se detecta sola y el filtro se manda en ese formato.
- Si Domo rechaza el filtro de fecha, se trae sin él y se filtra en el navegador.

## Uso diario
- Elige el **Día del reporte** (por defecto hoy). Los datos se vuelven a consultar a Domo con ese día.
- Escribe las notas del día (apertura, auditorías, acciones, comentarios por planta) y agrega las secciones nuevas que necesites con **+ Agregar sección**.
- Con las casillas de "Incluir en el correo" eliges qué bloques automáticos salen en el correo.
- Para enviar:
  - **Enviar correo**: copia el correo con formato y abre uno nuevo con Para/CC/Asunto; solo pega (Ctrl+V) y envía.
  - **Borrador Outlook (.eml)**: descarga un borrador que Outlook abre listo para enviar.
  - **Copiar para Outlook**: solo copia el correo con formato.
- El último día cambia **Tipo** a "Cierre / resultados" para el correo de resultados (ajuste neto, exactitud, días del primer conteo).

## Diagnóstico
El botón **Diagnóstico** muestra paso a paso cuántas filas se leyeron, cuántas quedaron fuera por BU o por fecha, cuántas líneas contadas cruzan con inventario
y una muestra de los conteos que no cruzan (con las ubicaciones donde sí está ese item en inventario). **Exportar conteos sin cruce** baja la lista completa.
Se abre solo si menos del 95% de lo contado cruza o si Domo devolvió filas repetidas.

## Reglas del cálculo
- Línea = planta + ubicación + item (la ubicación se puede quitar en Configuración). Para cruzar se ignoran espacios y mayúsculas/minúsculas.
- Si más de la mitad de los conteos viene **sin ubicación**, el cruce se hace por planta + item (sumando todas las ubicaciones del item en inventario).
- Si un conteo no cruza exacto pero su item está en una sola ubicación de esa planta en inventario, se cruza con esa línea.
- Si un tag tiene varios conteos, se usa el de número más alto (el reconteo).
- % de avance = líneas del sistema con al menos un conteo ÷ líneas del sistema (o por valor, si se configura).
- Varianza = (contado − sistema) × costo unitario, en USD.
- Reconteo = líneas con |varianza| ≥ umbral en MXN.
- Exactitud neta = 1 − |varianza neta| ÷ valor en sistema de lo contado.
- Ajuste neto (cierre) = ajustes registrados acumulados; si no hay dataset de ajustes, la varianza neta calculada.

La configuración y las notas se guardan en el navegador de quien usa el brick. Usa **Exportar configuración y notas** para respaldarlas o pasarlas a otra persona.
Fuera de Domo (abriendo `index.html` directo) aparece un modo de prueba para cargar los tres archivos como CSV.
