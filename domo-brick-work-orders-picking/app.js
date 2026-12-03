var domo = window.domo;
var datasets = window.datasets;

// Datasets, en este orden en el botón de la esquina inferior izquierda:
// 1 = Inventario (FIFO de componentes), 2 = BOM (FG -> componentes),
// 3 = Work Orders (FG abiertas).
var datasetId = datasets[0];
var bomDatasetId = datasets[1];
var workOrdersDatasetId = datasets[2];

var FIELD_ITEM_INV = 'ITEM_NUMBER_SECOND';       // Código de item en el dataset de inventario (ahora: el componente, no el FG)
var FIELD_BRANCH_PLANT = 'ILOC_BRANCH_PLANT';    // Branch/Plant: se usa solo para filtrar (BRANCH_CODES)
var FIELD_LOCATION = 'ILOC_LOCATION';            // Localidad real a donde ir por el material
var FIELD_QTY_DISPONIBLE = 'ILOC_QTY_ON_HAND';   // Cantidad disponible en esa localidad
var FIELD_FIFO_ORDEN = 'ILOC_DATE_LAST_RECEIPT'; // Fecha de último recibo: se usa para ordenar FIFO
var INVENTARIO_LIMIT = 5000;

// Localidades que nunca cuentan como disponibles (ni para el FIFO ni para
// el OH de la tabla de componentes).
var LOCALIDADES_EXCLUIDAS = ['SMK', 'PROD', 'RECIVE', 'RECIBE', 'CUAREN', 'TRANSI'];

// Este almacén (Calle2, según el nombre de ALMACEN_COLLECTION de abajo)
// solo surte desde estos Branch/Plant. El operador "in (...)" de la Data
// API de DOMO no se comportó confiable con varios valores, así que si
// agregas más de un código se hace UNA consulta por código y se juntan
// resultados (mismo patrón usado para WO y para BOM).
var BRANCH_CODES = ['2190'];

// ============================================================
// Field IDs reales del dataset de Work Orders (dataset 3). Son a nivel
// Finished Good (FG): la cantidad real a surtir se calcula por componente
// vía BOM (ver más abajo), no se surte el FG directo.
// ============================================================
var FIELD_WO_NUMBER = 'WO_DOC_NUMBER';                        // Número/folio de la Work Order
var FIELD_WO_ITEM = 'WO_ITEM_NUMBER_SECOND';                  // Item Finished Good a producir
var FIELD_WO_LINEA = 'WO_CAT_CODE_01';                        // Línea/centro de trabajo
var FIELD_WO_BRANCH_PLANT = 'WO_BRANCH_PLANT';                // Branch/Plant de la orden
var FIELD_WO_DATE_START = 'WO_DATE_START';                    // Fecha de inicio: se ordena de más antigua a más nueva
var FIELD_WO_DELTA = 'Delta';                                 // Cantidad pendiente (FG), ya calculada en el ETL -- ya no se calcula aquí como ordenada - completada
var FIELD_WO_COSTO = 'CostoOrden';                            // Costo que representa la WO
var FIELD_WO_ESTATUS = 'WO_NEXT_STATUS_WO';                   // Campo de estatus de la orden: también define la Prioridad (ver prioridadWO)

// "Abierta" = WO_NEXT_STATUS_WO entre estos dos valores (inclusive).
var WO_ESTATUS_ABIERTO_MIN = 40;
var WO_ESTATUS_ABIERTO_MAX = 80;
var WO_LIMIT = 50000; // antes 5000, se veia truncado exacto en ese numero

// ============================================================
// Field IDs del dataset de BOM (dataset 2): qué componentes (materia
// prima) hacen falta por cada Finished Good, y en qué proporción. Ya
// viene filtrado por branch del lado de DOMO -- no tiene columna de branch.
// ============================================================
var FIELD_BOM_FG_ITEM = 'FINISHED_GOOD';    // FG: se junta con FIELD_WO_ITEM
var FIELD_BOM_COMPONENT_ITEM = 'COMPONENT_ITEM_NUMBER'; // Componente que hay que surtir
var FIELD_BOM_COMPONENT_QTY = 'COMPONENT_QUANTITY';     // Factor de uso: se multiplica x la cantidad pendiente de la WO
var BOM_LIMIT = 50000; // antes 5000, se veia truncado exacto en ese numero

// ============================================================
// AppDB: tracking de Asignar/Release por componente x Work Order (no por
// WO completa: una WO puede tener varios componentes, cada uno con su
// propio ciclo de Asignar/Release). Vive en UN SOLO brick/app (este) --
// AppDB está aislado por app en DOMO, así que no se puede compartir con
// el proyecto de Solicitudes aunque uses el mismo nombre de colección.
// ============================================================
var TRACKING_COLLECTION = 'work_order_picking';
var TRACKING_DOCS_URL = '/domo/datastores/v1/collections/' + TRACKING_COLLECTION + '/documents';
// Cuántos documentos de tracking se crean/borran en paralelo a la vez (ver
// ejecutarEnLotes/sincronizarTracking): disparar miles de peticiones de
// golpe revienta el navegador con ERR_INSUFFICIENT_RESOURCES.
var TRACKING_BATCH_SIZE = 20;

// Lista blanca de quién puede Asignar/Release y/o administrar usuarios,
// propia de este proyecto (Calle2). El campo "rol" tiene dos valores:
// "almacen" (puede Asignar/Release, no ve la pestaña Usuarios) y "admin"
// (ve y administra la pestaña Usuarios, y además puede Asignar/Release --
// admin incluye los permisos de almacén). Un documento sin "rol" (los que
// ya existían antes de esta pestaña) se trata como "almacen" por
// compatibilidad. El campo "activo" permite desactivar a alguien sin
// borrarlo: ausente/distinto de "NO" = activo. El primer Admin se sigue
// dando de alta a mano en el explorador de AppDB de DOMO (no hay
// autoregistro): sin al menos un Admin ya cargado, nadie puede abrir la
// pestaña Usuarios para dar de alta a los demás. OJO: esto es control de
// UI, NO una barrera de seguridad real.
var ALMACEN_COLLECTION = 'almacen_usuarios_calle2';
var ALMACEN_DOCS_URL = '/domo/datastores/v1/collections/' + ALMACEN_COLLECTION + '/documents';

var ESTATUS_LABELS = { 0: 'Pendiente', 1: 'En proceso', 2: 'Completado' };

// Umbrales del semáforo en minutos desde que se detectó el componente
// pendiente (o el tiempo de respuesta ya congelado si se liberó).
var AGING_AMARILLO_MIN = 30;
var AGING_ROJO_MIN = 45;

var AUTO_REFRESH_MS = 600000; // 10 minutos

// ---------- DOM ----------
var tabBtnAlmacen = document.getElementById('tabBtnAlmacen');
var tabBtnSemaforo = document.getElementById('tabBtnSemaforo');
var tabBtnUsuarios = document.getElementById('tabBtnUsuarios');
var tabAlmacen = document.getElementById('tabAlmacen');
var tabSemaforo = document.getElementById('tabSemaforo');
var tabUsuarios = document.getElementById('tabUsuarios');

var usuariosTbody = document.querySelector('#usuariosTable tbody');
var domoUsersListEl = document.getElementById('domoUsersList');
var nuevoUserIdInput = document.getElementById('nuevoUserIdInput');
var nuevoNombreInput = document.getElementById('nuevoNombreInput');
var nuevoRolInput = document.getElementById('nuevoRolInput');
var btnAgregarUsuario = document.getElementById('btnAgregarUsuario');

var userLabelEl = document.getElementById('userLabel');
var roleBadgeEl = document.getElementById('roleBadge');

var btnRefrescar = document.getElementById('btnRefrescar');
var btnExportarWO = document.getElementById('btnExportarWO');
var workOrdersTbody = document.querySelector('#workOrdersTable tbody');

var btnExportarComponentes = document.getElementById('btnExportarComponentes');
var buscarInput = document.getElementById('buscarInput');
var mostrarCompletadasInput = document.getElementById('mostrarCompletadasInput');
var statusMsg = document.getElementById('statusMsg');
var loadingEl = document.getElementById('loading');
var tbody = document.querySelector('#solicitudesTable tbody');

var buscarSemaforoInput = document.getElementById('buscarSemaforoInput');
var mostrarCompletadasSemaforoInput = document.getElementById('mostrarCompletadasSemaforoInput');
var semaforoTbody = document.querySelector('#semaforoTable tbody');
var countVerdeEl = document.getElementById('countVerde');
var countAmarilloEl = document.getElementById('countAmarillo');
var countRojoEl = document.getElementById('countRojo');

// ---------- Estado ----------
// Tabla 1 (resumen, solo lectura): una fila por Work Order abierta, con el
// % de cumplimiento calculado sobre filasComponentes.
var filasWO = [];
// Tabla 2 (Asignar/Release): una fila por componente de BOM x Work Order,
// mezclando el dato vivo (item/cantidad/línea/prioridad) con el tracking de
// AppDB (userPicking/userRelease/fechas/estatus). Ver mezclarComponentes().
var filasComponentes = [];
// OH disponible total por componente (item), calculado una vez por
// refresco para TODOS los componentes distintos de filasComponentes (no
// por renglón): { itemCode: cantidadDisponibleTotal | null }.
var disponibilidadPorItem = {};
var almacenUsuarios = []; // lista blanca: [{id, content: {userId, nombre, rol, activo}}, ...]
var CURRENT_USER = { id: null, label: 'Usuario desconocido' };
var isAlmacen = false;
var isAdmin = false;
// Usuarios de DOMO precargados para el autocompletado de la pestaña
// Usuarios (ver cargarDomoUsers): [{id, nombre}, ...].
var domoUsers = [];

// Fila (identificada por key = woNumber+componentItem) donde se está
// capturando el usuario de Asignar o de Release ahora mismo.
var actionMode = null;
// Cache de la sugerencia FIFO por componente (keyed por fila.key) mientras se está Asignando.
var fifoCache = {};

init();

function init() {
  tabBtnAlmacen.addEventListener('click', function () { switchTab('almacen'); });
  tabBtnSemaforo.addEventListener('click', function () { switchTab('semaforo'); });
  tabBtnUsuarios.addEventListener('click', function () { switchTab('usuarios'); });

  btnRefrescar.addEventListener('click', cargarTodo);
  btnExportarWO.addEventListener('click', exportarWorkOrders);
  buscarInput.addEventListener('input', renderTable);
  mostrarCompletadasInput.addEventListener('change', renderTable);
  btnExportarComponentes.addEventListener('click', exportarComponentes);

  buscarSemaforoInput.addEventListener('input', renderSemaforoTable);
  mostrarCompletadasSemaforoInput.addEventListener('change', renderSemaforoTable);

  nuevoUserIdInput.addEventListener('input', function () {
    var u = domoUserDesdeInput(this.value);
    if (u) nuevoNombreInput.value = u.nombre;
  });
  btnAgregarUsuario.addEventListener('click', agregarUsuario);

  ensureCollections()
    .then(cargarUsuarioActual)
    .then(function () {
      cargarDomoUsers(); // no bloquea: solo alimenta el autocompletado de la pestaña Usuarios
      return cargarAlmacenUsuarios();
    })
    .then(function () {
      renderRoleUI();
      return cargarTodo();
    })
    .catch(function (err) {
      showStatus('Error inicializando: ' + describeError(err));
    });

  setInterval(cargarTodo, AUTO_REFRESH_MS);
}

function switchTab(tab) {
  // Control de UI, no de seguridad real: aun así, nunca se muestra la
  // pestaña Usuarios a quien no es Admin, ni siquiera si alguien forzara
  // el botón a mano (quedó oculto por renderRoleUI(), pero por si acaso).
  if (tab === 'usuarios' && !isAdmin) {
    showStatus('Solo un Admin puede ver la pestaña de Usuarios.');
    return;
  }
  tabAlmacen.style.display = tab === 'almacen' ? '' : 'none';
  tabSemaforo.style.display = tab === 'semaforo' ? '' : 'none';
  tabUsuarios.style.display = tab === 'usuarios' ? '' : 'none';
  tabBtnAlmacen.classList.toggle('active', tab === 'almacen');
  tabBtnSemaforo.classList.toggle('active', tab === 'semaforo');
  tabBtnUsuarios.classList.toggle('active', tab === 'usuarios');
  if (tab === 'semaforo') renderSemaforoTable();
  if (tab === 'usuarios') renderUsuariosTable();
}

// ---------- Colecciones AppDB ----------
function ensureCollections() {
  return Promise.all([
    domo
      .post('/domo/datastores/v1/collections', {
        name: TRACKING_COLLECTION,
        schema: {
          columns: [
            { name: 'woNumber', type: 'STRING' },
            { name: 'componentItem', type: 'STRING' },
            { name: 'fechaHoraPendienteDetectada', type: 'DATETIME' },
            { name: 'estatus', type: 'LONG' },
            { name: 'userPicking', type: 'STRING' },
            { name: 'fechaHoraPicking', type: 'DATETIME' },
            { name: 'userRelease', type: 'STRING' },
            { name: 'fechaHoraRelease', type: 'DATETIME' },
            { name: 'tiempoRespuestaSegundos', type: 'DOUBLE' }
          ]
        }
      })
      .catch(function () { return null; }),
    domo
      .post('/domo/datastores/v1/collections', {
        name: ALMACEN_COLLECTION,
        schema: {
          columns: [
            { name: 'userId', type: 'STRING' },
            { name: 'nombre', type: 'STRING' },
            { name: 'rol', type: 'STRING' },
            { name: 'activo', type: 'STRING' }
          ]
        }
      })
      .catch(function () { return null; })
  ]);
}

// ---------- Usuario actual y rol ----------
// Identidad real de sesión de DOMO (igual que domo-brick-mro): domo.env.userId
// es una PROPIEDAD (no una función) con el id numérico del usuario logueado;
// con eso se pide su nombre a /domo/users/v1/<id>. Ya no se pide/recuerda un
// nombre manual: si domo.env.userId no está disponible en este tipo de
// brick, simplemente no se puede identificar al usuario.
function cargarUsuarioActual() {
  var domoUserId = domo.env && domo.env.userId;
  if (!domoUserId) {
    CURRENT_USER = { id: null, label: 'Usuario desconocido' };
    isAlmacen = false;
    isAdmin = false;
    showStatus('No se encontró domo.env.userId: no se pudo identificar tu usuario de DOMO en este brick.');
    return Promise.resolve();
  }
  return domo
    .get('/domo/users/v1/' + encodeURIComponent(domoUserId) + '?includeDetails=true')
    .then(function (user) {
      CURRENT_USER = { id: String(user.id || domoUserId), label: user.displayName || user.name || 'Usuario sin nombre' };
    })
    .catch(function (err) {
      CURRENT_USER = { id: null, label: 'Usuario desconocido' };
      isAlmacen = false;
      isAdmin = false;
      showStatus('No se pudo obtener el usuario de DOMO: ' + describeError(err));
    });
}

// "rol" ausente (documentos de antes de la pestaña Usuarios) se trata como
// "almacen" por compatibilidad.
function rolDe(doc) {
  var c = doc && doc.content ? doc.content : {};
  return c.rol === 'admin' ? 'admin' : 'almacen';
}

function activoDe(doc) {
  var c = doc && doc.content ? doc.content : {};
  return String(c.activo === undefined || c.activo === null ? 'SI' : c.activo).toUpperCase() !== 'NO';
}

// Solo matchea por userId (id numérico real de DOMO) -- no hay fallback por
// nombre ni autoregistro. Admin incluye los permisos de Almacén (puede
// Asignar/Release) además de administrar la pestaña Usuarios.
function cargarAlmacenUsuarios() {
  if (!CURRENT_USER.id) {
    almacenUsuarios = [];
    isAlmacen = false;
    isAdmin = false;
    return Promise.resolve();
  }
  return domo
    .get(ALMACEN_DOCS_URL + '?limit=1000')
    .then(function (docs) {
      almacenUsuarios = docs || [];
      var miDoc = almacenUsuarios.filter(function (doc) {
        var c = doc && doc.content ? doc.content : {};
        return String(c.userId || '') === String(CURRENT_USER.id) && activoDe(doc);
      })[0];
      isAlmacen = !!miDoc;
      isAdmin = !!miDoc && rolDe(miDoc) === 'admin';
    })
    .catch(function (err) {
      console.error('Error consultando usuarios de Almacén:', err);
      almacenUsuarios = [];
      isAlmacen = false;
      isAdmin = false;
    });
}

// Control de UI (no es seguridad real): bloquea Asignar/Release/Editar si
// no se pudo identificar al usuario o no está en la lista blanca activa
// (como Almacén o como Admin, ambos pueden Asignar/Release).
function requireAlmacen() {
  if (!CURRENT_USER.id) {
    showStatus('No se pudo identificar tu usuario de DOMO. No puedes realizar esta acción.');
    return false;
  }
  if (!isAlmacen) {
    showStatus('Tu usuario no está registrado como Almacén/Admin activo. Solo tienes permiso de consulta.');
    return false;
  }
  return true;
}

// Control de UI (no es seguridad real): bloquea las acciones de la
// pestaña Usuarios si no se pudo identificar al usuario o no es Admin.
function requireAdmin() {
  if (!CURRENT_USER.id) {
    showStatus('No se pudo identificar tu usuario de DOMO.');
    return false;
  }
  if (!isAdmin) {
    showStatus('Solo un Admin puede administrar usuarios.');
    return false;
  }
  return true;
}

function renderRoleUI() {
  userLabelEl.textContent = CURRENT_USER.label;
  var etiqueta = isAdmin ? 'Admin' : (isAlmacen ? 'Almacén' : 'Sin rol');
  roleBadgeEl.textContent = etiqueta;
  roleBadgeEl.className = 'role-badge ' + (isAdmin ? 'role-admin' : (isAlmacen ? 'role-almacen' : 'role-solicitante'));

  tabBtnUsuarios.style.display = isAdmin ? '' : 'none';
  // Si estaba viendo Usuarios y dejó de ser Admin (p.ej. otro Admin le
  // quitó el rol), no se queda viendo una pestaña a la que ya no tiene
  // acceso.
  if (!isAdmin && tabUsuarios.style.display !== 'none') {
    switchTab('almacen');
  }

  renderTable();
}

// ---------- USUARIOS (solo Admin) ----------
// Precarga de usuarios de DOMO para buscar por nombre al dar de alta, igual
// que domo-brick-mro: una sola consulta a /domo/users/v1 (sin id, lista
// general) con includeDetails=true, en vez de pedir el ID y buscarlo uno
// por uno contra /domo/users/v1/<id>. Si por lo que sea esta consulta
// fallara o no trajera a alguien, sigue aceptándose escribir el ID
// numérico directo (domoUserDesdeInput cae a eso si no hay match).
// Paginado igual que fetchTracking(): /domo/users/v1 con un solo
// &limit=500 se topaba ahí si la organización tiene más usuarios que eso
// (por eso "buscar y no aparece"). Se va acumulando por offset hasta
// agotar las páginas, con los mismos seguros (para si offset no se
// respetara y se repitiera la misma página, no entra en loop infinito).
function cargarDomoUsers() {
  var PAGE_SIZE = 500;
  var MAX_PAGES = 50; // tope de seguridad: 50 x 500 = 25,000 usuarios como mucho
  var todos = [];
  var idsVistos = {};

  function leerPagina(offset, paginaNumero) {
    if (paginaNumero > MAX_PAGES) {
      console.warn('cargarDomoUsers(): se alcanzó MAX_PAGES (' + MAX_PAGES + '), se corta la paginación.');
      return Promise.resolve(todos);
    }
    return domo
      .get('/domo/users/v1?includeDetails=true&limit=' + PAGE_SIZE + '&offset=' + offset)
      .then(function (pagina) {
        if (!Array.isArray(pagina)) {
          console.warn('cargarDomoUsers(): respuesta inesperada, se corta la paginación.', pagina);
          return todos;
        }
        var nuevos = [];
        pagina.forEach(function (u) {
          var id = u && u.id !== undefined && u.id !== null ? String(u.id) : null;
          if (id && !idsVistos[id]) {
            nuevos.push(u);
            idsVistos[id] = true;
          }
        });
        todos = todos.concat(nuevos);
        if (pagina.length < PAGE_SIZE) return todos; // última página
        if (nuevos.length === 0) {
          console.warn('cargarDomoUsers(): la página no trajo usuarios nuevos, se corta la paginación.');
          return todos;
        }
        return leerPagina(offset + pagina.length, paginaNumero + 1);
      });
  }

  return leerPagina(0, 1)
    .then(function (usuarios) {
      domoUsers = usuarios
        .map(function (u) { return { id: String(u.id), nombre: u.displayName || u.name || '' }; })
        .filter(function (u) { return u.id && u.nombre; });
      domoUsersListEl.innerHTML = '';
      domoUsers
        .sort(function (a, b) { return a.nombre < b.nombre ? -1 : 1; })
        .forEach(function (u) {
          var opt = document.createElement('option');
          opt.value = u.nombre + ' — ' + u.id;
          domoUsersListEl.appendChild(opt);
        });
      console.log('cargarDomoUsers(): ' + domoUsers.length + ' usuario(s) de DOMO cargados para el autocompletado.');
    })
    .catch(function (err) {
      console.error('No se pudo precargar la lista de usuarios de DOMO:', err);
      domoUsers = [];
    });
}

// El input de búsqueda guarda "Nombre — id" (lo que deja el datalist) o,
// si no se encontró en la lista, se acepta tal cual como ID numérico.
function domoUserDesdeInput(valor) {
  valor = String(valor || '').trim();
  if (!valor) return null;
  var partes = valor.split(' — ');
  var id = (partes.length > 1 ? partes[partes.length - 1] : valor).trim();
  for (var i = 0; i < domoUsers.length; i++) {
    if (domoUsers[i].id === id) return domoUsers[i];
  }
  return null;
}

function agregarUsuario() {
  if (!requireAdmin()) return;
  var valor = nuevoUserIdInput.value.trim();
  var encontrado = domoUserDesdeInput(valor);
  var id = encontrado ? encontrado.id : (valor.split(' — ').pop() || '').trim();
  var nombre = nuevoNombreInput.value.trim() || (encontrado ? encontrado.nombre : '');

  if (!/^\d+$/.test(id)) {
    showStatus('Busca y selecciona un usuario de la lista, o escribe su ID numérico de DOMO.');
    return;
  }
  if (!nombre) {
    showStatus('Captura el nombre del usuario.');
    return;
  }
  var yaExiste = almacenUsuarios.some(function (doc) {
    return String(doc.content.userId || '') === String(id);
  });
  if (yaExiste) {
    showStatus('Ese usuario ya está en la lista.');
    return;
  }

  var rol = nuevoRolInput.value === 'admin' ? 'admin' : 'almacen';
  setLoading(true);
  showStatus('');
  domo
    .post(ALMACEN_DOCS_URL, {
      content: { userId: String(id), nombre: nombre, rol: rol, activo: 'SI' }
    })
    .then(function () {
      nuevoUserIdInput.value = '';
      nuevoNombreInput.value = '';
      return cargarAlmacenUsuarios();
    })
    .then(function () {
      renderRoleUI();
      renderUsuariosTable();
    })
    .catch(function (err) {
      showStatus('No se pudo agregar el usuario: ' + describeError(err));
    })
    .then(function () {
      setLoading(false);
    });
}

function guardarUsuario(doc, rol, activo) {
  if (!requireAdmin()) return;

  // Nunca permite que el único Admin activo se quite el rol o se
  // desactive desde aquí: nadie más podría volver a dar acceso a nadie.
  var esUnoMismo = String(doc.content.userId) === String(CURRENT_USER.id);
  if (esUnoMismo && (rol !== 'admin' || activo !== 'SI')) {
    var hayOtroAdminActivo = almacenUsuarios.some(function (otro) {
      if (String(otro.content.userId) === String(CURRENT_USER.id)) return false;
      return rolDe(otro) === 'admin' && activoDe(otro);
    });
    if (!hayOtroAdminActivo) {
      showStatus('No puedes quitarte el rol de Admin ni desactivarte: eres el único Admin activo.');
      renderUsuariosTable();
      return;
    }
  }

  setLoading(true);
  showStatus('');
  domo
    .put(ALMACEN_DOCS_URL + '/' + doc.id, { content: Object.assign({}, doc.content, { rol: rol, activo: activo }) })
    .then(function () {
      return cargarAlmacenUsuarios();
    })
    .then(function () {
      renderRoleUI();
      renderUsuariosTable();
    })
    .catch(function (err) {
      showStatus('No se pudo guardar el usuario: ' + describeError(err));
    })
    .then(function () {
      setLoading(false);
    });
}

function eliminarUsuario(doc) {
  if (!requireAdmin()) return;
  if (String(doc.content.userId) === String(CURRENT_USER.id)) {
    showStatus('No puedes eliminarte a ti mismo de la lista.');
    return;
  }
  if (!window.confirm('¿Eliminar a ' + (doc.content.nombre || doc.content.userId) + ' de la lista de usuarios?')) {
    return;
  }

  setLoading(true);
  showStatus('');
  domo
    .delete(ALMACEN_DOCS_URL + '/' + doc.id)
    .then(function () {
      return cargarAlmacenUsuarios();
    })
    .then(function () {
      renderRoleUI();
      renderUsuariosTable();
    })
    .catch(function (err) {
      showStatus('No se pudo eliminar el usuario: ' + describeError(err));
    })
    .then(function () {
      setLoading(false);
    });
}

function renderUsuariosTable() {
  usuariosTbody.innerHTML = '';

  if (almacenUsuarios.length === 0) {
    var emptyTr = document.createElement('tr');
    var emptyTd = document.createElement('td');
    emptyTd.colSpan = 5;
    emptyTd.className = 'empty-cell';
    emptyTd.textContent = 'Sin usuarios registrados.';
    emptyTr.appendChild(emptyTd);
    usuariosTbody.appendChild(emptyTr);
    return;
  }

  almacenUsuarios.forEach(function (doc) {
    usuariosTbody.appendChild(buildUsuarioRow(doc));
  });
}

function buildUsuarioRow(doc) {
  var tr = document.createElement('tr');

  tr.appendChild(cell(doc.content.nombre));
  tr.appendChild(cell(doc.content.userId));

  var rolTd = document.createElement('td');
  var rolSelect = document.createElement('select');
  [['almacen', 'Almacén'], ['admin', 'Admin']].forEach(function (par) {
    var opt = document.createElement('option');
    opt.value = par[0];
    opt.textContent = par[1];
    if (rolDe(doc) === par[0]) opt.selected = true;
    rolSelect.appendChild(opt);
  });
  rolTd.appendChild(rolSelect);
  tr.appendChild(rolTd);

  var activoTd = document.createElement('td');
  var activoSelect = document.createElement('select');
  [['SI', 'Activo'], ['NO', 'Inactivo']].forEach(function (par) {
    var opt = document.createElement('option');
    opt.value = par[0];
    opt.textContent = par[1];
    if ((activoDe(doc) ? 'SI' : 'NO') === par[0]) opt.selected = true;
    activoSelect.appendChild(opt);
  });
  activoTd.appendChild(activoSelect);
  tr.appendChild(activoTd);

  var accionesTd = document.createElement('td');
  var btnGuardar = document.createElement('button');
  btnGuardar.className = 'small';
  btnGuardar.textContent = 'Guardar';
  btnGuardar.addEventListener('click', function () {
    guardarUsuario(doc, rolSelect.value, activoSelect.value);
  });
  accionesTd.appendChild(btnGuardar);

  var btnEliminar = document.createElement('button');
  btnEliminar.className = 'secondary small';
  btnEliminar.textContent = 'Eliminar';
  btnEliminar.addEventListener('click', function () {
    eliminarUsuario(doc);
  });
  accionesTd.appendChild(btnEliminar);

  tr.appendChild(accionesTd);

  return tr;
}

// ---------- Prioridad (según WO_NEXT_STATUS_WO) ----------
// P1: 70-80, P2: 50-69, todo lo demás (incluye 40-49, que sigue "abierta"): P3.
function prioridadWO(estatusValor) {
  if (estatusValor >= 70 && estatusValor <= 80) return 'P1';
  if (estatusValor >= 50 && estatusValor <= 69) return 'P2';
  return 'P3';
}

// ---------- Fuente de datos: Work Orders abiertas + BOM + tracking ----------
// cargarTodo() ya NO espera a que termine de sincronizar AppDB (crear
// tracking faltante / borrar obsoleto) ni a calcular el OH disponible antes
// de pintar las tablas: eso es lo que hacía que tardara varios minutos sin
// terminar al quitar el tope de WO (AppDB no tiene un insertado masivo --
// cada documento nuevo es un POST aparte). Ahora:
//  1) Se lee WO + BOM + tracking YA EXISTENTE en AppDB (solo lecturas) y se
//     pinta de inmediato con eso.
//  2) En segundo plano, sin bloquear lo ya pintado, se crea/borra lo que
//     haga falta en AppDB (sincronizarTrackingEnSegundoPlano) y se calcula
//     el OH disponible por componente (cargarDisponibilidadEnSegundoPlano);
//     cuando cualquiera de los dos termina, se repinta para reflejarlo
//     (p.ej. el botón "Asignar" se habilita en cuanto su tracking ya existe).
var cargando = false; // evita que el timer dispare una corrida "rápida" nueva encima de otra en curso
var sincronizando = false; // evita que se dupliquen las corridas de alta/baja de tracking en AppDB
var calculandoDisponibilidad = false; // evita que se dupliquen las corridas de OH disponible

function cargarTodo() {
  if (cargando) {
    console.log('cargarTodo() sigue en curso, se omite esta llamada (probablemente el timer o un refresco manual encima de otro).');
    return Promise.resolve();
  }
  cargando = true;
  setLoading(true);
  showStatus('');
  var t0 = Date.now();
  return fetchWorkOrdersAbiertas()
    .then(function (wosAbiertas) {
      console.log('[cargarTodo] WO abiertas: ' + wosAbiertas.length + ' (' + (Date.now() - t0) + 'ms)');
      return fetchBom().then(function (bomRows) {
        console.log('[cargarTodo] BOM: ' + bomRows.length + ' renglón(es) (' + (Date.now() - t0) + 'ms)');
        var pendientes = expandirComponentes(wosAbiertas, bomRows);
        console.log('[cargarTodo] Componentes pendientes (WO x BOM): ' + pendientes.length + ' (' + (Date.now() - t0) + 'ms)');
        return fetchTracking().then(function (trackingDocs) {
          console.log('[cargarTodo] Tracking leído de AppDB: ' + trackingDocs.length + ' documento(s) (' + (Date.now() - t0) + 'ms)');
          actualizarYRenderizar(wosAbiertas, pendientes, trackingDocs);
          console.log('[cargarTodo] Primer render listo (' + (Date.now() - t0) + 'ms)');
          sincronizarTrackingEnSegundoPlano(wosAbiertas, pendientes, trackingDocs);
        });
      });
    })
    .catch(function (err) {
      logFetchError('Error general en cargarTodo()', err);
      showStatus('No se pudo cargar: ' + describeError(err));
    })
    .then(function () {
      cargando = false;
      setLoading(false);
    });
}

// Mezcla pendientes + tracking (lo que haya en ese momento), actualiza el
// estado en memoria, pinta las 3 vistas, y dispara el cálculo de OH
// disponible en segundo plano (no bloquea este render).
function actualizarYRenderizar(wosAbiertas, pendientes, trackingDocs) {
  var componentesFinal = mezclarComponentes(pendientes, trackingDocs);
  var woFinal = construirFilasWO(wosAbiertas, componentesFinal);
  filasWO = woFinal;
  filasComponentes = componentesFinal;
  renderWorkOrdersTable();
  renderTable();
  renderSemaforoTable();
  cargarDisponibilidadEnSegundoPlano(componentesFinal);
}

// Crea el tracking faltante y borra el obsoleto en AppDB (sincronizarTracking,
// ver más abajo) SIN bloquear el render ya hecho. Al terminar, vuelve a
// mezclar con el tracking final y repinta -- así los botones "Asignar" que
// estaban deshabilitados por falta de docId se habilitan solos, sin que el
// usuario tenga que refrescar a mano.
function sincronizarTrackingEnSegundoPlano(wosAbiertas, pendientes, trackingDocs) {
  if (sincronizando) {
    console.log('sincronizarTracking() sigue en curso, se omite esta corrida.');
    return;
  }
  sincronizando = true;
  var t0 = Date.now();
  // Promise.resolve().then(...) envuelve la llamada: si sincronizarTracking()
  // (o actualizarYRenderizar dentro del .then) llegara a tirar un error de
  // forma síncrona en vez de rechazar una promesa, aquí se convierte en un
  // rechazo normal -- así el .catch/.then de abajo SIEMPRE corre y
  // "sincronizando" nunca se queda atascado en true (lo que dejaría esta
  // sincronización muerta para siempre, en todos los refrescos futuros).
  Promise.resolve()
    .then(function () {
      return sincronizarTracking(pendientes, trackingDocs);
    })
    .then(function (trackingFinal) {
      console.log('[sincronizarTracking] listo (' + (Date.now() - t0) + 'ms)');
      actualizarYRenderizar(wosAbiertas, pendientes, trackingFinal);
    })
    .catch(function (err) {
      logFetchError('Error sincronizando tracking en AppDB', err);
    })
    .then(function () {
      sincronizando = false;
    });
}

// Calcula el OH disponible por componente distinto (lecturas de inventario,
// en lotes) SIN bloquear el render ya hecho. Al terminar, solo repinta la
// tabla de componentes (no vuelve a tocar WO/BOM/tracking).
function cargarDisponibilidadEnSegundoPlano(componentesFinal) {
  if (calculandoDisponibilidad) {
    console.log('cargarDisponibilidadComponentes() sigue en curso, se omite esta corrida.');
    return;
  }
  calculandoDisponibilidad = true;
  var t0 = Date.now();
  // Mismo blindaje que en sincronizarTrackingEnSegundoPlano: si
  // cargarDisponibilidadComponentes() tirara un error síncrono en vez de
  // rechazar una promesa, "calculandoDisponibilidad" se quedaría en true
  // para siempre y OH/Estatus Inventario se verían como "—" en todos los
  // refrescos futuros, sin ningún error visible.
  Promise.resolve()
    .then(function () {
      return cargarDisponibilidadComponentes(componentesFinal);
    })
    .then(function () {
      console.log('[cargarDisponibilidadComponentes] listo (' + (Date.now() - t0) + 'ms)');
      renderTable();
    })
    .catch(function (err) {
      logFetchError('Error calculando disponibilidad de componentes', err);
    })
    .then(function () {
      calculandoDisponibilidad = false;
    });
}

// Trae las Work Orders (Finished Good) de los Branch/Plant de BRANCH_CODES
// (una consulta por código, mismo patrón ya usado para el inventario), y se
// queda solo con las que están "abiertas" (WO_NEXT_STATUS_WO entre
// WO_ESTATUS_ABIERTO_MIN/MAX) y con cantidad FG pendiente > 0. El rango de
// estatus se filtra en JS (Number()): WO_NEXT_STATUS_WO puede venir como
// texto (ej. "040") y el operador >=/<= del filtro de DOMO no se comportó
// confiable contra eso. Se procesan TODAS las que cumplan -- ya no hay tope
// de "top N más nuevas".
function fetchWorkOrdersAbiertas() {
  if (!workOrdersDatasetId) {
    showStatus('Selecciona el dataset de Work Orders en el brick (esquina inferior izquierda, dataset 3).');
    return Promise.resolve([]);
  }

  var fields = [FIELD_WO_NUMBER, FIELD_WO_ITEM, FIELD_WO_LINEA, FIELD_WO_BRANCH_PLANT, FIELD_WO_DATE_START, FIELD_WO_DELTA, FIELD_WO_COSTO, FIELD_WO_ESTATUS];

  var queries = BRANCH_CODES.map(function (branchCode) {
    var filter = buildFieldFilter(FIELD_WO_BRANCH_PLANT, branchCode);
    var query =
      '/data/v1/' + workOrdersDatasetId +
      '?fields=' + fields.join() +
      '&filter=' + filter +
      '&limit=' + WO_LIMIT;
    console.log('Query Work Orders (Branch/Plant ' + branchCode + '):', query);
    return domo.get(query).catch(function (err) {
      logFetchError('Error en query Work Orders (Branch/Plant ' + branchCode + ')', err);
      throw err;
    });
  });

  return Promise.all(queries).then(function (results) {
    console.log('Respuesta Work Orders (por Branch/Plant):', results);
    var rows = [].concat.apply([], results.map(function (r) { return r || []; }));
    rows = dedupeWorkOrders(rows);
    return rows.filter(function (r) {
      var estatus = Number(r[FIELD_WO_ESTATUS]);
      var cantidad = cantidadPendiente(r);
      return (
        estatus >= WO_ESTATUS_ABIERTO_MIN && estatus <= WO_ESTATUS_ABIERTO_MAX &&
        cantidad > 0 &&
        fechaInicioHastaHoy(r)
      );
    });
  });
}

// Si el dataset de Work Orders trae más de un renglón para la misma
// WO_DOC_NUMBER (p.ej. varias operaciones/secuencias de la misma orden), se
// conserva solo el primero -- de lo contrario cada componente de esa WO se
// duplicaría tantas veces como renglones tenga en el origen.
function dedupeWorkOrders(rows) {
  var vistos = {};
  var resultado = [];
  rows.forEach(function (r) {
    var wo = String(r[FIELD_WO_NUMBER]);
    if (vistos[wo]) return;
    vistos[wo] = true;
    resultado.push(r);
  });
  return resultado;
}

// Cantidad pendiente (FG) ya viene calculada desde el ETL en la columna
// Delta -- ya no se calcula aquí como ordenada - completada.
function cantidadPendiente(wo) {
  return Number(wo[FIELD_WO_DELTA]) || 0;
}

// Solo WO cuya fecha de inicio ya llegó (<= hoy, comparando hasta el final
// del día de hoy para no perder las que arrancan hoy mismo). Si
// WO_DATE_START no se pudo interpretar como fecha, no se descarta por
// esto (mejor mostrarla que ocultarla por un parseo raro).
function fechaInicioHastaHoy(wo) {
  var fecha = new Date(wo[FIELD_WO_DATE_START]);
  if (isNaN(fecha.getTime())) return true;
  var finDeHoy = new Date();
  finDeHoy.setHours(23, 59, 59, 999);
  return fecha <= finDeHoy;
}

// Trae el BOM completo (ya viene filtrado por branch del lado de DOMO, no
// hace falta filtrarlo aquí -- de hecho COMPONENT_ITEM_BRANCH ni existe en
// este dataset, por eso filtrar por ese campo daba 400).
function fetchBom() {
  if (!bomDatasetId) {
    showStatus('Selecciona el dataset de BOM en el brick (esquina inferior izquierda, dataset 2).');
    return Promise.resolve([]);
  }

  var fields = [FIELD_BOM_FG_ITEM, FIELD_BOM_COMPONENT_ITEM, FIELD_BOM_COMPONENT_QTY];
  var query =
    '/data/v1/' + bomDatasetId +
    '?fields=' + fields.join() +
    '&limit=' + BOM_LIMIT;
  console.log('Query BOM:', query);

  return domo
    .get(query)
    .catch(function (err) {
      logFetchError('Error en query BOM', err);
      throw err;
    })
    .then(function (rows) {
      console.log('Respuesta BOM:', rows);
      return rows || [];
    });
}

// Por cada WO abierta, junta sus componentes de BOM (por FINISHED_GOOD =
// item FG de la WO) y calcula cuánto de cada componente hace falta:
// COMPONENT_QUANTITY (factor de uso por 1 FG) x cantidad FG pendiente. La
// prioridad se calcula una vez por WO (de su WO_NEXT_STATUS_WO) y se le
// pega a cada componente que genera, porque la tabla de componentes se
// ordena por prioridad.
function expandirComponentes(wosAbiertas, bomRows) {
  var bomPorFgItem = {};
  bomRows.forEach(function (b) {
    var fg = String(b[FIELD_BOM_FG_ITEM]);
    if (!bomPorFgItem[fg]) bomPorFgItem[fg] = [];
    bomPorFgItem[fg].push(b);
  });

  var pendientes = [];
  wosAbiertas.forEach(function (wo) {
    var woNumber = String(wo[FIELD_WO_NUMBER]);
    var fgItem = String(wo[FIELD_WO_ITEM]);
    var cantidadFG = cantidadPendiente(wo);
    var prioridad = prioridadWO(Number(wo[FIELD_WO_ESTATUS]));
    var componentesBom = bomPorFgItem[fgItem] || [];

    componentesBom.forEach(function (comp) {
      var factor = Number(comp[FIELD_BOM_COMPONENT_QTY]) || 0;
      var cantidadComponente = factor * cantidadFG;
      if (cantidadComponente <= 0) return;
      pendientes.push({
        woNumber: woNumber,
        fgItem: fgItem,
        componentItem: String(comp[FIELD_BOM_COMPONENT_ITEM]),
        cantidad: cantidadComponente,
        linea: wo[FIELD_WO_LINEA],
        branchPlant: wo[FIELD_WO_BRANCH_PLANT],
        prioridad: prioridad
      });
    });
  });
  return dedupePendientes(pendientes);
}

// Si el dataset de origen (Work Orders o BOM) trae más de un renglón para
// la misma combinación WO+componente -- por ejemplo, la misma WO repetida
// por varias operaciones/secuencias, o un renglón de BOM duplicado --, aquí
// se colapsa a uno solo (se conserva el primero). Sin esto, la tabla de
// componentes mostraba el mismo renglón repetido aunque la fuente que se
// revisara a mano pareciera tener un solo registro.
function dedupePendientes(pendientes) {
  var vistos = {};
  var resultado = [];
  pendientes.forEach(function (p) {
    var key = trackingKey(p.woNumber, p.componentItem);
    if (vistos[key]) return;
    vistos[key] = true;
    resultado.push(p);
  });
  return resultado;
}

// Paginado: el listado de documentos de AppDB se topa alrededor de 1000 por
// página. Con potencialmente miles de registros de tracking (sin tope de
// WO), hay que ir acumulando por offset hasta agotar las páginas.
function fetchTracking() {
  var PAGE_SIZE = 1000;
  var MAX_PAGES = 500;
  var todos = [];
  var idsVistos = {};

  function leerPagina(offset, paginaNumero) {
    if (paginaNumero > MAX_PAGES) {
      console.warn('fetchTracking(): se alcanzó MAX_PAGES (' + MAX_PAGES + '), se corta la paginación.');
      return Promise.resolve(todos);
    }
    return domo.get(TRACKING_DOCS_URL + '?limit=' + PAGE_SIZE + '&offset=' + offset).then(function (pagina) {
      if (!Array.isArray(pagina)) {
        console.warn('fetchTracking(): respuesta inesperada, se corta la paginación.', pagina);
        return todos;
      }
      var nuevos = [];
      pagina.forEach(function (doc) {
        var id = doc && doc.id ? String(doc.id) : null;
        if (!id || !idsVistos[id]) {
          nuevos.push(doc);
          if (id) idsVistos[id] = true;
        }
      });
      todos = todos.concat(nuevos);
      if (pagina.length < PAGE_SIZE) return todos;
      if (nuevos.length === 0) {
        console.warn('fetchTracking(): la página no trajo documentos nuevos, se corta la paginación.');
        return todos;
      }
      return leerPagina(offset + pagina.length, paginaNumero + 1);
    });
  }

  return leerPagina(0, 1).catch(function (err) {
    logFetchError('Error leyendo tracking de AppDB', err);
    return todos;
  });
}

// Clave única por componente x Work Order (una WO puede necesitar varios
// componentes, cada uno con su propio ciclo de Asignar/Release).
function trackingKey(woNumber, componentItem) {
  return woNumber + '|' + componentItem;
}

// Indexa tracking por key. Si por algún motivo llegaran dos documentos con
// la misma combinación WO+componente (p.ej. AppDB no garantiza un orden
// estable entre páginas y una corrida alcanzó a crear un duplicado), se
// queda con el de fecha MÁS ANTIGUA -- así un duplicado recién creado nunca
// "resetea" visualmente el aging del registro real.
function indexarTrackingPorKey(trackingDocs) {
  var trackingPorKey = {};
  trackingDocs.forEach(function (doc) {
    var key = trackingKey(doc.content.woNumber, doc.content.componentItem);
    var existente = trackingPorKey[key];
    if (!existente || new Date(doc.content.fechaHoraPendienteDetectada) < new Date(existente.content.fechaHoraPendienteDetectada)) {
      trackingPorKey[key] = doc;
    }
  });
  return trackingPorKey;
}

// Sincroniza AppDB contra lo que hoy es pendiente según WO+BOM:
//  - ALTA: crea tracking para componentes pendientes que todavía no lo tienen,
//    con la fecha/hora en que esta app lo detectó por primera vez (esa fecha
//    es la que nunca se vuelve a tocar: es la base del aging).
//  - BAJA: borra tracking cuya combinación WO+componente ya NO es pendiente
//    (la WO se cerró, cambió de estatus, o el BOM ya no la incluye) Y que
//    nunca se tocó (estatus 0, sin userPicking ni userRelease) -- un
//    registro fantasma sin trabajo no tiene razón de seguir ahí.
//  - Si se trabajó (se asignó o se liberó) se conserva siempre como
//    histórico, aunque la combinación ya no exista en WO/BOM.
function sincronizarTracking(pendientes, trackingDocs) {
  var trackingPorKey = indexarTrackingPorKey(trackingDocs);
  var keysPendientes = {};
  pendientes.forEach(function (p) {
    keysPendientes[trackingKey(p.woNumber, p.componentItem)] = true;
  });

  var faltantes = pendientes.filter(function (p) {
    return !trackingPorKey[trackingKey(p.woNumber, p.componentItem)];
  });

  var obsoletos = trackingDocs.filter(function (doc) {
    var key = trackingKey(doc.content.woNumber, doc.content.componentItem);
    if (keysPendientes[key]) return false;
    return doc.content.estatus === 0 && !doc.content.userPicking && !doc.content.userRelease;
  });

  var tareas = [];

  if (faltantes.length > 0) {
    console.log('Creando tracking para ' + faltantes.length + ' componente(s) nuevo(s), en lotes de ' + TRACKING_BATCH_SIZE + '...');
    // En lotes, NO todo con un solo Promise.all: con miles de componentes
    // nuevos de golpe (primer arranque sin tope de WO), disparar todas las
    // peticiones a la vez tronaba el navegador con ERR_INSUFFICIENT_RESOURCES.
    tareas.push(
      ejecutarEnLotes(faltantes, TRACKING_BATCH_SIZE, function (p) {
        return domo.post(TRACKING_DOCS_URL, {
          content: {
            woNumber: p.woNumber,
            componentItem: p.componentItem,
            fechaHoraPendienteDetectada: new Date().toISOString(),
            estatus: 0
          }
        });
      })
    );
  }

  if (obsoletos.length > 0) {
    console.log('Eliminando ' + obsoletos.length + ' registro(s) de tracking obsoleto(s) sin tocar...');
    tareas.push(
      ejecutarEnLotes(obsoletos, TRACKING_BATCH_SIZE, function (doc) {
        return domo.delete(TRACKING_DOCS_URL + '/' + doc.id).catch(function (err) {
          console.error('No se pudo borrar tracking obsoleto ' + doc.id, err);
        });
      })
    );
  }

  if (tareas.length === 0) return Promise.resolve(trackingDocs);
  return Promise.all(tareas).then(function () {
    return fetchTracking();
  });
}

function mezclarComponentes(pendientes, trackingDocs) {
  var trackingPorKey = indexarTrackingPorKey(trackingDocs);

  return pendientes.map(function (p) {
    var key = trackingKey(p.woNumber, p.componentItem);
    var trackingDoc = trackingPorKey[key];
    return {
      key: key,
      docId: trackingDoc ? trackingDoc.id : null, // null = aún no se pudo crear su tracking; refresca
      woNumber: p.woNumber,
      fgItem: p.fgItem,
      item: p.componentItem, // el componente: reutiliza "item" para no duplicar FIFO/render
      linea: p.linea,
      branchPlant: p.branchPlant,
      cantidad: p.cantidad,
      prioridad: p.prioridad,
      content: trackingDoc
        ? trackingDoc.content
        : { woNumber: p.woNumber, componentItem: p.componentItem, fechaHoraPendienteDetectada: new Date().toISOString(), estatus: 0 }
    };
  });
}

// Tabla 1 (resumen): una fila por WO con su % de cumplimiento, calculado
// como componentes ya Liberados / total de componentes de esa WO. Es un
// conteo, no una suma de cantidades, porque los componentes pueden venir
// en unidades distintas entre sí (sumar cantidades crudas no sería
// comparable). Ordenada por WO_DATE_START, de más antigua a más nueva.
function construirFilasWO(wosAbiertas, componentesFinal) {
  var componentesPorWo = {};
  componentesFinal.forEach(function (fc) {
    if (!componentesPorWo[fc.woNumber]) componentesPorWo[fc.woNumber] = [];
    componentesPorWo[fc.woNumber].push(fc);
  });

  return wosAbiertas
    .map(function (wo) {
      var woNumber = String(wo[FIELD_WO_NUMBER]);
      var componentes = componentesPorWo[woNumber] || [];
      var total = componentes.length;
      var completados = componentes.filter(function (fc) {
        return fc.content.estatus === 2;
      }).length;

      var estatus;
      if (total === 0) {
        estatus = 'Sin BOM';
      } else if (completados === 0) {
        estatus = 'Pendiente';
      } else if (completados === total) {
        estatus = 'Completado';
      } else {
        estatus = 'En proceso';
      }

      return {
        woNumber: woNumber,
        item: wo[FIELD_WO_ITEM],
        linea: wo[FIELD_WO_LINEA],
        cantidad: cantidadPendiente(wo),
        costo: Number(wo[FIELD_WO_COSTO]) || 0,
        prioridad: prioridadWO(Number(wo[FIELD_WO_ESTATUS])),
        fechaInicio: wo[FIELD_WO_DATE_START],
        estatus: estatus,
        porcentaje: total > 0 ? Math.round((completados / total) * 100) : null
      };
    })
    .sort(function (a, b) {
      var pa = PRIORIDAD_ORDEN.hasOwnProperty(a.prioridad) ? PRIORIDAD_ORDEN[a.prioridad] : 3;
      var pb = PRIORIDAD_ORDEN.hasOwnProperty(b.prioridad) ? PRIORIDAD_ORDEN[b.prioridad] : 3;
      if (pa !== pb) return pa - pb;
      return b.costo - a.costo;
    });
}

// ---------- Disponibilidad de inventario (OH) por componente ----------
// Antes esto hacía UNA consulta por componente DISTINTO (en lotes de 20):
// con cientos de componentes, aunque en lotes, son muchas idas y vueltas y
// tardaba varios minutos en aparecer. Ahora se trae el inventario COMPLETO
// del branch en una sola consulta (una por BRANCH_CODES, igual que las
// demás fuentes) y se suma por componente en el navegador -- mismo patrón
// que ya se usa para WO/BOM (traer todo de golpe y filtrar/agrupar en JS).
var OH_LIMIT = 200000;

function fetchInventarioCompleto() {
  var fields = [FIELD_ITEM_INV, FIELD_LOCATION, FIELD_QTY_DISPONIBLE];

  var queries = BRANCH_CODES.map(function (branchCode) {
    var filter = buildFieldFilter(FIELD_BRANCH_PLANT, branchCode);
    var query =
      '/data/v1/' + datasetId +
      '?fields=' + fields.join() +
      '&filter=' + filter +
      '&limit=' + OH_LIMIT;
    console.log('Query inventario completo para OH (Branch/Plant ' + branchCode + '):', query);
    return domo.get(query);
  });

  return Promise.all(queries).then(function (results) {
    var rows = [].concat.apply([], results.map(function (r) { return r || []; }));
    return rows.filter(function (r) {
      return LOCALIDADES_EXCLUIDAS.indexOf(r[FIELD_LOCATION]) === -1;
    });
  });
}

function cargarDisponibilidadComponentes(filas) {
  if (!datasetId) return Promise.resolve();

  var itemsDistintos = {};
  filas.forEach(function (f) {
    itemsDistintos[f.item] = true;
  });
  var items = Object.keys(itemsDistintos);
  if (items.length === 0) return Promise.resolve();

  console.log('Calculando OH disponible para ' + items.length + ' componente(s) distinto(s): trayendo inventario completo del branch de una sola vez...');
  return fetchInventarioCompleto()
    .then(function (rows) {
      var sumaPorItem = {};
      rows.forEach(function (r) {
        var item = String(r[FIELD_ITEM_INV]);
        sumaPorItem[item] = (sumaPorItem[item] || 0) + (Number(r[FIELD_QTY_DISPONIBLE]) || 0);
      });
      items.forEach(function (item) {
        disponibilidadPorItem[item] = sumaPorItem.hasOwnProperty(item) ? sumaPorItem[item] : 0;
      });
    })
    .catch(function (err) {
      logFetchError('Error calculando OH disponible (inventario completo)', err);
      items.forEach(function (item) {
        disponibilidadPorItem[item] = null;
      });
    });
}

function disponibilidadDe(item) {
  return disponibilidadPorItem.hasOwnProperty(item) ? disponibilidadPorItem[item] : undefined;
}

function cubreInventario(fila) {
  var disponible = disponibilidadDe(fila.item);
  return disponible !== null && disponible !== undefined && disponible >= fila.cantidad;
}

// ---------- Tabla 1: Work Orders (resumen, solo lectura) ----------
function renderWorkOrdersTable() {
  workOrdersTbody.innerHTML = '';

  if (filasWO.length === 0) {
    var emptyTr = document.createElement('tr');
    var emptyTd = document.createElement('td');
    emptyTd.colSpan = 9;
    emptyTd.className = 'empty-cell';
    emptyTd.textContent = 'Sin Work Orders abiertas para mostrar.';
    emptyTr.appendChild(emptyTd);
    workOrdersTbody.appendChild(emptyTr);
    return;
  }

  filasWO.forEach(function (fila) {
    var tr = document.createElement('tr');
    tr.appendChild(cell(fila.woNumber));
    tr.appendChild(cell(fila.item));
    tr.appendChild(cell(fila.linea));
    tr.appendChild(cell(formatNumber(fila.cantidad), 'numeric'));
    tr.appendChild(cell(formatCurrency(fila.costo), 'numeric'));
    tr.appendChild(buildPrioridadCell(fila.prioridad));
    tr.appendChild(cell(formatDateTime(fila.fechaInicio)));
    tr.appendChild(cell(fila.estatus));
    tr.appendChild(cell(fila.porcentaje === null ? 'Sin BOM' : fila.porcentaje + '%', 'numeric'));
    workOrdersTbody.appendChild(tr);
  });
}

// ---------- Tabla 2: Componentes a surtir (Asignar / Release) ----------
var COMPONENTES_COLSPAN = 14;
var PRIORIDAD_ORDEN = { P1: 0, P2: 1, P3: 2 };

// Mismo filtro/orden que se ve en pantalla; se reutiliza para exportar a
// CSV exactamente lo que el usuario está viendo (filtro de búsqueda,
// mostrar completados, y el orden por prioridad/cobertura).
function filasComponentesVisibles() {
  var filtro = buscarInput.value.trim().toLowerCase();
  var mostrarCompletadas = mostrarCompletadasInput.checked;
  var rows = filasComponentes.filter(function (fila) {
    var c = fila.content;
    if (!mostrarCompletadas && c.estatus === 2) return false;
    if (!filtro) return true;
    return (
      fila.woNumber.toLowerCase().indexOf(filtro) !== -1 ||
      (fila.item || '').toLowerCase().indexOf(filtro) !== -1
    );
  });
  return ordenarPorPrioridadYCobertura(rows);
}

function renderTable() {
  var rows = filasComponentesVisibles();

  tbody.innerHTML = '';

  if (rows.length === 0) {
    var emptyTr = document.createElement('tr');
    var emptyTd = document.createElement('td');
    emptyTd.colSpan = COMPONENTES_COLSPAN;
    emptyTd.className = 'empty-cell';
    emptyTd.textContent = 'Sin componentes pendientes para mostrar.';
    emptyTr.appendChild(emptyTd);
    tbody.appendChild(emptyTr);
    return;
  }

  rows.forEach(function (fila) {
    buildRowGroup(fila).forEach(function (tr) {
      tbody.appendChild(tr);
    });
  });
}

// Orden pedido: primero por prioridad (P1 antes que P2 antes que P3, según
// WO_NEXT_STATUS_WO), luego lo que el inventario SÍ puede cubrir hoy antes
// que lo que está corto, y como desempate lo más antiguo primero.
function ordenarPorPrioridadYCobertura(rows) {
  return rows.slice().sort(function (a, b) {
    var pa = PRIORIDAD_ORDEN.hasOwnProperty(a.prioridad) ? PRIORIDAD_ORDEN[a.prioridad] : 3;
    var pb = PRIORIDAD_ORDEN.hasOwnProperty(b.prioridad) ? PRIORIDAD_ORDEN[b.prioridad] : 3;
    if (pa !== pb) return pa - pb;

    var cubreA = cubreInventario(a);
    var cubreB = cubreInventario(b);
    if (cubreA !== cubreB) return cubreA ? -1 : 1;

    return aging(b.content) - aging(a.content);
  });
}

function buildRowGroup(fila) {
  var trs = [buildRow(fila)];
  if (isAlmacen && actionMode && actionMode.key === fila.key && actionMode.type === 'picking' && !actionMode.esEdicion) {
    trs.push(buildFifoRow(fila));
  }
  return trs;
}

function buildRow(fila) {
  var c = fila.content;
  var tr = document.createElement('tr');
  var disponible = disponibilidadDe(fila.item);

  tr.appendChild(cell(fila.woNumber));
  tr.appendChild(cell(fila.item));
  tr.appendChild(cell(formatNumber(fila.cantidad), 'numeric'));
  tr.appendChild(cell(disponible === null || disponible === undefined ? '—' : formatNumber(disponible), 'numeric'));
  tr.appendChild(buildEstatusInventarioCell(disponible, fila.cantidad));
  tr.appendChild(buildPrioridadCell(fila.prioridad));
  tr.appendChild(cell(fila.linea));
  tr.appendChild(cell(formatDateTime(c.fechaHoraPendienteDetectada)));
  tr.appendChild(cell(ESTATUS_LABELS[c.estatus] !== undefined ? ESTATUS_LABELS[c.estatus] : c.estatus));
  tr.appendChild(buildPickingCell(fila));
  tr.appendChild(cell(formatDateTime(c.fechaHoraPicking)));
  tr.appendChild(buildReleaseCell(fila));
  tr.appendChild(cell(formatDateTime(c.fechaHoraRelease)));
  tr.appendChild(cell(formatTiempoRespuestaHoras(c)));

  return tr;
}

function buildEstatusInventarioCell(disponible, cantidadNecesaria) {
  var td = document.createElement('td');
  if (disponible === null || disponible === undefined) {
    td.textContent = '—';
    return td;
  }
  var cubre = disponible >= cantidadNecesaria;
  var span = document.createElement('span');
  span.className = 'inv-badge ' + (cubre ? 'inv-badge-ok' : 'inv-badge-corto');
  span.textContent = cubre ? 'OK' : 'CORTO';
  td.appendChild(span);
  return td;
}

// P1 rojo, P2 amarillo, P3 azul -- mismo patrón visual que el badge de
// Estatus Inventario (OK/CORTO).
function buildPrioridadCell(prioridad) {
  var td = document.createElement('td');
  if (!prioridad) {
    td.textContent = '—';
    return td;
  }
  var span = document.createElement('span');
  span.className = 'prioridad-badge ' + prioridadClase(prioridad);
  span.textContent = prioridad;
  td.appendChild(span);
  return td;
}

function prioridadClase(prioridad) {
  if (prioridad === 'P1') return 'prioridad-p1';
  if (prioridad === 'P2') return 'prioridad-p2';
  return 'prioridad-p3';
}

// ---------- ASIGNAR (Picking) + sugerencia FIFO — solo Almacén ----------
function buildPickingCell(fila) {
  var c = fila.content;
  var td = document.createElement('td');

  if (!isAlmacen) {
    td.textContent = c.userPicking || '';
    return td;
  }

  if (actionMode && actionMode.key === fila.key && actionMode.type === 'picking') {
    td.appendChild(
      buildInlineCapture('Usuario que asigna', actionMode.valorInicial, function (valor) {
        if (actionMode.esEdicion) {
          editarPicking(fila, valor);
        } else {
          confirmarPicking(fila, valor);
        }
      })
    );
    return td;
  }

  if (c.userPicking) {
    var valorSpan = document.createElement('span');
    valorSpan.textContent = c.userPicking;
    td.appendChild(valorSpan);

    var btnEditarPicking = document.createElement('button');
    btnEditarPicking.className = 'secondary small';
    btnEditarPicking.textContent = 'Editar';
    btnEditarPicking.addEventListener('click', function () {
      if (!requireAlmacen()) return;
      actionMode = { key: fila.key, type: 'picking', esEdicion: true, valorInicial: c.userPicking };
      renderTable();
    });
    td.appendChild(btnEditarPicking);
    return td;
  }

  if (c.estatus === 0) {
    var btnAsignar = document.createElement('button');
    btnAsignar.className = 'small';
    btnAsignar.textContent = 'Asignar';
    btnAsignar.disabled = !fila.docId;
    btnAsignar.title = fila.docId ? '' : 'Todavía preparando este registro, refresca en unos segundos.';
    btnAsignar.addEventListener('click', function () {
      if (!requireAlmacen()) return;
      actionMode = { key: fila.key, type: 'picking', esEdicion: false, valorInicial: CURRENT_USER.label };
      fetchFifoLines(fila);
    });
    td.appendChild(btnAsignar);
  }

  return td;
}

function confirmarPicking(fila, userPicking) {
  if (!requireAlmacen()) return;
  if (!userPicking) {
    showStatus('Ingresa el usuario que asigna.');
    return;
  }
  var fifo = fifoCache[fila.key];
  var content = Object.assign({}, fila.content, {
    userPicking: userPicking,
    fechaHoraPicking: new Date().toISOString(),
    estatus: 1,
    lineasFifo: fifo ? fifo.lineas : []
  });
  guardarCambios(fila, content);
}

function editarPicking(fila, userPicking) {
  if (!requireAlmacen()) return;
  if (!userPicking) {
    showStatus('Ingresa el usuario que asigna.');
    return;
  }
  var content = Object.assign({}, fila.content, { userPicking: userPicking });
  guardarCambios(fila, content);
}

// ---------- Sugerencia FIFO (según la cantidad de componente requerida) ----------
function fetchFifoLines(fila) {
  fifoCache[fila.key] = { loading: true, lineas: [], cubierto: 0, faltante: fila.cantidad, error: null };
  renderTable();

  if (!datasetId) {
    fifoCache[fila.key] = {
      loading: false,
      lineas: [],
      cubierto: 0,
      faltante: fila.cantidad,
      error: 'Selecciona el dataset de Inventario en el brick (esquina inferior izquierda, dataset 1).'
    };
    renderTable();
    return;
  }

  fetchInventoryRows(fila.item)
    .then(function (rows) {
      var resultado = calcularLineasFifo(rows, fila.cantidad);
      resultado.loading = false;
      resultado.error = null;
      fifoCache[fila.key] = resultado;
      renderTable();
    })
    .catch(function (err) {
      fifoCache[fila.key] = {
        loading: false,
        lineas: [],
        cubierto: 0,
        faltante: fila.cantidad,
        error: describeError(err)
      };
      renderTable();
    });
}

function fetchInventoryRows(itemCode) {
  var fields = [FIELD_ITEM_INV, FIELD_BRANCH_PLANT, FIELD_LOCATION, FIELD_QTY_DISPONIBLE, FIELD_FIFO_ORDEN];
  var itemFilter = buildFieldFilter(FIELD_ITEM_INV, itemCode);

  var queries = BRANCH_CODES.map(function (branchCode) {
    var filter = itemFilter + ',' + buildFieldFilter(FIELD_BRANCH_PLANT, branchCode);
    var query =
      '/data/v1/' + datasetId +
      '?fields=' + fields.join() +
      '&filter=' + filter +
      '&orderby=' + FIELD_FIFO_ORDEN +
      '&limit=' + INVENTARIO_LIMIT;
    console.log('Query FIFO inventario:', query);
    return domo.get(query);
  });

  return Promise.all(queries).then(function (results) {
    console.log('Respuesta FIFO inventario (por Branch/Plant):', results);
    var rows = [].concat.apply(
      [],
      results.map(function (r) { return r || []; })
    );
    rows = rows.filter(function (r) {
      return LOCALIDADES_EXCLUIDAS.indexOf(r[FIELD_LOCATION]) === -1;
    });
    rows.sort(function (a, b) {
      return new Date(a[FIELD_FIFO_ORDEN]) - new Date(b[FIELD_FIFO_ORDEN]);
    });
    return rows;
  });
}

function calcularLineasFifo(rows, cantidadNecesaria) {
  var lineas = [];
  var restante = cantidadNecesaria;
  for (var i = 0; i < rows.length && restante > 0; i++) {
    var disponible = Number(rows[i][FIELD_QTY_DISPONIBLE]) || 0;
    if (disponible <= 0) continue;
    var tomar = Math.min(disponible, restante);
    lineas.push({
      branchPlant: rows[i][FIELD_BRANCH_PLANT],
      localidad: rows[i][FIELD_LOCATION],
      cantidadTomar: tomar,
      disponible: disponible
    });
    restante -= tomar;
  }
  return { lineas: lineas, cubierto: cantidadNecesaria - restante, faltante: restante, rowCount: rows.length };
}

function buildFieldFilter(field, value) {
  return field + "='" + String(value).replace(/'/g, "''") + "'";
}

function buildFifoRow(fila) {
  var tr = document.createElement('tr');
  tr.className = 'fifo-row';
  var td = document.createElement('td');
  td.colSpan = COMPONENTES_COLSPAN;
  td.appendChild(renderFifoPanel(fila));
  tr.appendChild(td);
  return tr;
}

function renderFifoPanel(fila) {
  var wrapper = document.createElement('div');
  wrapper.className = 'fifo-panel';

  var estado = fifoCache[fila.key];
  if (!estado || estado.loading) {
    wrapper.textContent = 'Calculando localidades FIFO...';
    return wrapper;
  }
  if (estado.error) {
    wrapper.textContent = 'No se pudo calcular FIFO: ' + estado.error;
    return wrapper;
  }

  var titulo = document.createElement('div');
  titulo.className = 'fifo-title';
  titulo.textContent =
    'Localidades sugeridas (FIFO) para cubrir ' + formatNumber(fila.cantidad) + ' de ' + fila.item + ' (WO ' + fila.woNumber + '):';
  wrapper.appendChild(titulo);

  if (estado.lineas.length === 0) {
    var vacio = document.createElement('div');
    vacio.className = 'hint';
    if (!estado.rowCount) {
      vacio.textContent =
        'No se encontró inventario para el componente "' + fila.item + '" en los Branch/Plant ' + BRANCH_CODES.join('/') +
        '. Revisa la consola del navegador (se imprime la query exacta) o confirma que el item existe tal cual en el dataset.';
    } else {
      vacio.textContent = 'Hay ' + estado.rowCount + ' registro(s) de este componente, pero con cantidad disponible en 0.';
    }
    wrapper.appendChild(vacio);
  } else {
    var tabla = document.createElement('table');
    tabla.className = 'fifo-table';
    var thead = document.createElement('thead');
    var headTr = document.createElement('tr');
    headTr.appendChild(th('Branch/Plant'));
    headTr.appendChild(th('Localidad'));
    headTr.appendChild(th('Cantidad a tomar'));
    headTr.appendChild(th('Disponible'));
    thead.appendChild(headTr);
    tabla.appendChild(thead);

    var tb = document.createElement('tbody');
    estado.lineas.forEach(function (linea) {
      var lineaTr = document.createElement('tr');
      lineaTr.appendChild(cell(linea.branchPlant));
      lineaTr.appendChild(cell(linea.localidad));
      lineaTr.appendChild(cell(formatNumber(linea.cantidadTomar), 'numeric'));
      lineaTr.appendChild(cell(formatNumber(linea.disponible), 'numeric'));
      tb.appendChild(lineaTr);
    });
    tabla.appendChild(tb);
    wrapper.appendChild(tabla);
  }

  if (estado.faltante > 0) {
    var warn = document.createElement('div');
    warn.className = 'fifo-warning';
    warn.textContent = 'Inventario insuficiente: faltan ' + formatNumber(estado.faltante) + ' unidades.';
    wrapper.appendChild(warn);
  }

  return wrapper;
}

function th(text) {
  var el = document.createElement('th');
  el.textContent = text;
  return el;
}

// ---------- RELEASE — solo Almacén ----------
function buildReleaseCell(fila) {
  var c = fila.content;
  var td = document.createElement('td');

  if (!isAlmacen) {
    td.textContent = c.userRelease || '';
    return td;
  }

  if (actionMode && actionMode.key === fila.key && actionMode.type === 'release') {
    td.appendChild(
      buildInlineCapture('Usuario que libera', actionMode.valorInicial, function (valor) {
        if (actionMode.esEdicion) {
          editarRelease(fila, valor);
        } else {
          confirmarRelease(fila, valor);
        }
      })
    );
    return td;
  }

  if (c.userRelease) {
    var valorSpan = document.createElement('span');
    valorSpan.textContent = c.userRelease;
    td.appendChild(valorSpan);

    var btnEditarRelease = document.createElement('button');
    btnEditarRelease.className = 'secondary small';
    btnEditarRelease.textContent = 'Editar';
    btnEditarRelease.addEventListener('click', function () {
      if (!requireAlmacen()) return;
      actionMode = { key: fila.key, type: 'release', esEdicion: true, valorInicial: c.userRelease };
      renderTable();
    });
    td.appendChild(btnEditarRelease);
    return td;
  }

  if (c.estatus === 1) {
    var btnRelease = document.createElement('button');
    btnRelease.className = 'small';
    btnRelease.textContent = 'Release';
    btnRelease.addEventListener('click', function () {
      if (!requireAlmacen()) return;
      actionMode = { key: fila.key, type: 'release', esEdicion: false, valorInicial: CURRENT_USER.label };
      renderTable();
    });
    td.appendChild(btnRelease);
  }

  return td;
}

function confirmarRelease(fila, userRelease) {
  if (!requireAlmacen()) return;
  if (!userRelease) {
    showStatus('Ingresa el usuario que libera.');
    return;
  }
  var ahora = new Date();
  var tiempoRespuestaSegundos = (ahora.getTime() - new Date(fila.content.fechaHoraPendienteDetectada).getTime()) / 1000;
  var content = Object.assign({}, fila.content, {
    userRelease: userRelease,
    fechaHoraRelease: ahora.toISOString(),
    estatus: 2,
    tiempoRespuestaSegundos: tiempoRespuestaSegundos
  });
  guardarCambios(fila, content);
}

function editarRelease(fila, userRelease) {
  if (!requireAlmacen()) return;
  if (!userRelease) {
    showStatus('Ingresa el usuario que libera.');
    return;
  }
  var content = Object.assign({}, fila.content, { userRelease: userRelease });
  guardarCambios(fila, content);
}

// Guarda en AppDB y parchea el estado local en memoria en vez de volver a
// correr cargarTodo() (que vuelve a traer TODAS las Work Orders + TODO el
// BOM + reconciliar tracking): eso es lo que hacía que cada Asignar/Release
// se sintiera lentísimo con muchas WO. El ciclo completo de
// fetch+reconciliación solo corre en la carga inicial, el timer de 10
// minutos, o "Refrescar" manual -- aquí solo se actualiza el renglón que
// cambió y el % de la WO a la que pertenece.
function guardarCambios(fila, content) {
  if (!requireAlmacen()) return;
  if (!fila.docId) {
    showStatus('Todavía se está preparando el registro de este componente. Refresca e intenta de nuevo.');
    return;
  }
  setLoading(true);
  showStatus('');
  domo
    .put(TRACKING_DOCS_URL + '/' + fila.docId, { content: content })
    .then(function () {
      actionMode = null;
      fila.content = content;
      actualizarPorcentajeWO(fila.woNumber);
      renderWorkOrdersTable();
      renderTable();
      renderSemaforoTable();
    })
    .catch(function (err) {
      showStatus('No se pudo actualizar: ' + describeError(err));
    })
    .then(function () {
      setLoading(false);
    });
}

function actualizarPorcentajeWO(woNumber) {
  var filaWO = filasWO.filter(function (w) { return w.woNumber === woNumber; })[0];
  if (!filaWO) return;
  var componentes = filasComponentes.filter(function (fc) { return fc.woNumber === woNumber; });
  var total = componentes.length;
  var completados = componentes.filter(function (fc) { return fc.content.estatus === 2; }).length;
  filaWO.estatus = total === 0 ? 'Sin BOM' : completados === 0 ? 'Pendiente' : completados === total ? 'Completado' : 'En proceso';
  filaWO.porcentaje = total > 0 ? Math.round((completados / total) * 100) : null;
}

function buildInlineCapture(placeholder, valorInicial, onConfirm) {
  var wrapper = document.createElement('div');
  wrapper.className = 'inline-action';

  var input = document.createElement('input');
  input.type = 'text';
  input.placeholder = placeholder;
  input.value = valorInicial || '';

  var btnConfirmar = document.createElement('button');
  btnConfirmar.className = 'small';
  btnConfirmar.textContent = 'Confirmar';
  btnConfirmar.addEventListener('click', function () {
    onConfirm(input.value.trim());
  });

  var btnCancelar = document.createElement('button');
  btnCancelar.className = 'secondary small';
  btnCancelar.textContent = 'Cancelar';
  btnCancelar.addEventListener('click', function () {
    actionMode = null;
    renderTable();
  });

  wrapper.appendChild(input);
  wrapper.appendChild(btnConfirmar);
  wrapper.appendChild(btnCancelar);
  return wrapper;
}

// ---------- SEMÁFORO (solo lectura, por componente) ----------
function renderSemaforoTable() {
  var filtro = buscarSemaforoInput.value.trim().toLowerCase();
  var mostrarCompletadas = mostrarCompletadasSemaforoInput.checked;

  var rows = filasComponentes
    .filter(function (fila) {
      var c = fila.content;
      if (!mostrarCompletadas && c.estatus === 2) return false;
      if (!filtro) return true;
      return (
        fila.woNumber.toLowerCase().indexOf(filtro) !== -1 ||
        (fila.item || '').toLowerCase().indexOf(filtro) !== -1
      );
    })
    .slice()
    .sort(function (a, b) {
      var aCerrada = a.content.estatus === 2;
      var bCerrada = b.content.estatus === 2;
      if (aCerrada !== bCerrada) return aCerrada ? 1 : -1;
      return aging(b.content) - aging(a.content);
    });

  renderSemaforoCards(rows);

  semaforoTbody.innerHTML = '';

  if (rows.length === 0) {
    var emptyTr = document.createElement('tr');
    var emptyTd = document.createElement('td');
    emptyTd.colSpan = 8;
    emptyTd.className = 'empty-cell';
    emptyTd.textContent = 'Sin componentes para mostrar.';
    emptyTr.appendChild(emptyTd);
    semaforoTbody.appendChild(emptyTr);
    return;
  }

  rows.forEach(function (fila) {
    semaforoTbody.appendChild(buildSemaforoRow(fila));
  });
}

function buildSemaforoRow(fila) {
  var c = fila.content;
  var tr = document.createElement('tr');

  tr.appendChild(buildSemaforoCell(c));
  tr.appendChild(cell(fila.woNumber));
  tr.appendChild(cell(fila.item));
  tr.appendChild(cell(formatNumber(fila.cantidad), 'numeric'));
  tr.appendChild(cell(ESTATUS_LABELS[c.estatus] !== undefined ? ESTATUS_LABELS[c.estatus] : c.estatus));
  tr.appendChild(cell(c.userPicking));
  tr.appendChild(cell(c.userRelease));
  tr.appendChild(cell(formatTiempoRespuesta(c)));

  return tr;
}

function aging(c) {
  if (typeof c.tiempoRespuestaSegundos === 'number') return c.tiempoRespuestaSegundos;
  return (Date.now() - new Date(c.fechaHoraPendienteDetectada).getTime()) / 1000;
}

function nivelSemaforo(c) {
  var minutos = aging(c) / 60;
  if (minutos < AGING_AMARILLO_MIN) return 'verde';
  if (minutos < AGING_ROJO_MIN) return 'amarillo';
  return 'rojo';
}

function renderSemaforoCards(rows) {
  var conteos = { verde: 0, amarillo: 0, rojo: 0 };
  rows.forEach(function (fila) {
    conteos[nivelSemaforo(fila.content)]++;
  });
  countVerdeEl.textContent = conteos.verde;
  countAmarilloEl.textContent = conteos.amarillo;
  countRojoEl.textContent = conteos.rojo;
}

function buildSemaforoCell(c) {
  var td = document.createElement('td');
  var dot = document.createElement('span');
  dot.className = 'semaforo-dot semaforo-' + nivelSemaforo(c);
  td.appendChild(dot);
  return td;
}

// ---------- Exportar a CSV ----------
function exportarWorkOrders() {
  var headers = ['Work Order', 'Item (FG)', 'Línea', 'Cantidad pendiente', 'Costo', 'Prioridad', 'Fecha inicio', 'Estatus', '% Cumplimiento'];
  var rows = filasWO.map(function (fila) {
    return [
      fila.woNumber,
      fila.item,
      fila.linea,
      fila.cantidad,
      fila.costo,
      fila.prioridad,
      formatDateTime(fila.fechaInicio),
      fila.estatus,
      fila.porcentaje === null ? 'Sin BOM' : fila.porcentaje + '%'
    ];
  });
  descargarCSV('work_orders_' + timestampArchivo() + '.csv', headers, rows);
}

// Exporta exactamente lo que se ve en la tabla de componentes (mismo
// filtro de búsqueda, "mostrar completados" y orden por prioridad/cobertura
// que filasComponentesVisibles() usa para pintar).
function exportarComponentes() {
  var headers = [
    'Work Order', 'Componente', 'Cantidad necesaria', 'OH Disponible', 'Estatus Inventario',
    'Prioridad', 'Línea', 'Pendiente desde', 'Estatus', 'User Picking', 'Fecha/Hora Picking',
    'User Release', 'Fecha/Hora Release', 'Tiempo de respuesta'
  ];
  var rows = filasComponentesVisibles().map(function (fila) {
    var c = fila.content;
    var disponible = disponibilidadDe(fila.item);
    var disponibleTexto = disponible === null || disponible === undefined ? '' : disponible;
    var estatusInvTexto = disponible === null || disponible === undefined ? '' : (disponible >= fila.cantidad ? 'OK' : 'CORTO');
    return [
      fila.woNumber,
      fila.item,
      fila.cantidad,
      disponibleTexto,
      estatusInvTexto,
      fila.prioridad,
      fila.linea,
      formatDateTime(c.fechaHoraPendienteDetectada),
      ESTATUS_LABELS[c.estatus] !== undefined ? ESTATUS_LABELS[c.estatus] : c.estatus,
      c.userPicking,
      formatDateTime(c.fechaHoraPicking),
      c.userRelease,
      formatDateTime(c.fechaHoraRelease),
      formatTiempoRespuestaHoras(c)
    ];
  });
  descargarCSV('componentes_' + timestampArchivo() + '.csv', headers, rows);
}

function descargarCSV(filename, headers, rows) {
  var lineas = [headers.map(csvEscape).join(',')];
  rows.forEach(function (row) {
    lineas.push(row.map(csvEscape).join(','));
  });
  // BOM (﻿) al inicio para que Excel detecte UTF-8 y no rompa acentos.
  var blob = new Blob(['﻿' + lineas.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
  var url = URL.createObjectURL(blob);
  var link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

function csvEscape(value) {
  var s = value === undefined || value === null ? '' : String(value);
  if (/[",\n\r]/.test(s)) {
    s = '"' + s.replace(/"/g, '""') + '"';
  }
  return s;
}

function timestampArchivo() {
  var d = new Date();
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  return d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate()) + '_' + pad(d.getHours()) + pad(d.getMinutes());
}

// ---------- Helpers ----------
// Corre fn(item) sobre items en lotes de tamanoLote (en paralelo dentro de
// cada lote, lotes en serie), en vez de lanzar todo con un solo
// Promise.all -- con miles de items eso agota los recursos del navegador.
function ejecutarEnLotes(items, tamanoLote, fn) {
  var resultados = [];
  var index = 0;

  function siguienteLote() {
    if (index >= items.length) return Promise.resolve(resultados);
    var lote = items.slice(index, index + tamanoLote);
    index += tamanoLote;
    return Promise.all(lote.map(fn)).then(function (res) {
      resultados = resultados.concat(res);
      return siguienteLote();
    });
  }

  return siguienteLote();
}

function cell(text, cls) {
  var td = document.createElement('td');
  if (cls) td.className = cls;
  td.textContent = text === undefined || text === null ? '' : text;
  return td;
}

function formatNumber(n) {
  return typeof n === 'number' ? n.toLocaleString('es-MX') : n;
}

function formatCurrency(n) {
  return typeof n === 'number' ? n.toLocaleString('es-MX', { style: 'currency', currency: 'MXN' }) : n;
}

function formatDateTime(iso) {
  if (!iso) return '';
  var d = new Date(iso);
  return d.toLocaleString('es-MX');
}

function formatTiempoRespuesta(c) {
  var segundos = aging(c);
  if (segundos < 0) segundos = 0;
  var minutos = Math.floor(segundos / 60);
  var restoSeg = Math.round(segundos % 60);
  var etiqueta = minutos > 0 ? minutos + 'm ' + restoSeg + 's' : restoSeg + 's';
  return typeof c.tiempoRespuestaSegundos === 'number' ? etiqueta : etiqueta + ' (en curso)';
}

// Igual que formatTiempoRespuesta() pero en horas: se usa en la tabla de
// Componentes a surtir, donde el tiempo puede ser de varias horas (ya no
// hay tope de WO). El Semáforo se deja en minutos/segundos porque sus
// umbrales de color (AGING_AMARILLO_MIN/ROJO_MIN) son en minutos.
function formatTiempoRespuestaHoras(c) {
  var segundos = aging(c);
  if (segundos < 0) segundos = 0;
  var horas = Math.floor(segundos / 3600);
  var minutosResto = Math.floor((segundos % 3600) / 60);
  var etiqueta = horas + 'h ' + minutosResto + 'm';
  return typeof c.tiempoRespuestaSegundos === 'number' ? etiqueta : etiqueta + ' (en curso)';
}

function describeError(err) {
  if (!err) return 'Error desconocido';
  if (typeof err === 'string') return err;
  // domo.js usa XMLHttpRequest internamente (no fetch): el detalle real
  // suele venir en responseText, no en err.message ni al hacer
  // JSON.stringify (por eso antes esto se veía como "{}").
  if (err.status || err.statusText || typeof err.responseText === 'string') {
    var detalle = err.responseText ? ' - ' + err.responseText : '';
    return 'HTTP ' + (err.status || '?') + ' ' + (err.statusText || '') + detalle;
  }
  if (err.message) return err.message;
  try {
    var json = JSON.stringify(err);
    return json === '{}' ? 'Error sin detalle (revisa la consola del navegador)' : json;
  } catch (e) {
    return String(err);
  }
}

// Loguea el error crudo. Si viene de XMLHttpRequest (como domo.js), el
// detalle real suele estar en responseText; si viniera de un fetch
// Response, se intenta leer con .text(). Cualquiera de los dos suele
// traer el motivo real del 400/404/500 de la Data API (ej. field id
// inexistente).
function logFetchError(etiqueta, err) {
  console.error(etiqueta, err);
  if (err && typeof err.responseText === 'string' && err.responseText) {
    console.error(etiqueta + ' - responseText:', err.responseText);
  }
  if (err && typeof err.text === 'function') {
    err.text()
      .then(function (body) {
        console.error(etiqueta + ' - cuerpo de la respuesta:', body);
      })
      .catch(function () {});
  }
}

function showStatus(msg) {
  statusMsg.textContent = msg || '';
}

function setLoading(isLoading) {
  loadingEl.style.display = isLoading ? 'block' : 'none';
}
