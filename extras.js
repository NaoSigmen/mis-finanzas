'use strict';
// Botones rápidos, presupuesto, boletas, comparación de meses, metas, buscador y apariencia.
// Se carga antes que app.js y usa sus funciones cuando la app ya está en marcha.

let busqueda = '';

// ---------- 1. Anotar rápido ----------
const RAPIDOS = () => datos.rapidos ?? [
  { nombre: 'Comida', categoria: 'Comida' }, { nombre: 'Pasaje', categoria: 'Transporte', emoji: '🚌' },
  { nombre: 'Café', categoria: 'Comida', emoji: '☕' }, { nombre: 'Súper', categoria: 'Súper' },
];

const seccionRapidos = () => `<div class="rapidos"><button data-accion="ingreso"><em>💰</em>Ingreso</button>${RAPIDOS().map((r, i) =>
  `<button data-accion="rapido" data-id="${i}"><em>${r.emoji ?? ICONOS[r.categoria] ?? '✨'}</em>${esc(r.nombre)}</button>`).join('')}
  <button data-accion="nuevoRapido"><em>➕</em>Botón</button></div>`;

function formRapido(r) {
  const medios = [...opcionesCuenta(), ...datos.tarjetas.map(t => [t.id, `${t.nombre} (crédito)`])];
  abrir(`${ICONOS[r.categoria] ?? '✨'} ${r.nombre}`, [
    ['monto', '¿Cuánto?', 'dinero', ''],
    ['medio', '¿Con qué pagaste?', 'select', datos.cuentas[0]?.id ?? '', medios],
    ['foto', 'Foto de la boleta (opcional)', 'foto'],
  ], v => {
    const tarjeta = datos.tarjetas.some(t => t.id === v.medio) ? v.medio : '';
    const m = { id: id(), tipo: 'gasto', monto: montoValido(v.monto), categoria: r.categoria, nota: r.nombre,
      tarjeta, cuenta: tarjeta ? '' : v.medio, meses: 1, fecha: hoy() };
    ponerFoto(m, v.foto);
    reemplazar('movimientos', m);
  });
  $('formulario').elements.monto.focus();
}

function formNuevoRapido() {
  abrir('Nuevo botón rápido', [
    ['nombre', 'Nombre del botón', 'text', ''],
    ['categoria', 'Categoría', 'select', 'Comida', CATEGORIAS.gasto.map(c => [c, c])],
  ], v => {
    exigir(v.nombre.trim(), 'Ponle un nombre.');
    datos.rapidos = [...RAPIDOS(), { nombre: v.nombre.trim(), categoria: v.categoria }];
  });
}

// ---------- 2. Presupuesto ----------
function seccionPresupuesto() {
  const mesHoy = hoy().slice(0, 7);
  const filas = Object.entries(datos.presupuestos).map(([cat, tope]) => {
    const va = suma(datos.movimientos.filter(m => m.tipo === 'gasto' && m.categoria === cat && m.fecha.startsWith(mesHoy)), m => m.monto);
    const pasado = va > tope;
    return `<button class="fila presu ${pasado ? 'pasado' : ''}" data-accion="presupuesto" data-id="${esc(cat)}">
      <em style="--tono:${color(cat)}">${ICONOS[cat] ?? '✨'}</em>
      <span>${esc(cat)}<small>${dinero(va)} de ${dinero(tope)}</small>${barra(porcentaje(va, tope))}</span>
      <b class="${pasado ? 'mal' : 'bien'}">${pasado ? 'Te pasaste ' + dinero(va - tope) : 'Quedan ' + dinero(tope - va)}</b></button>`;
  });
  return `<h3>Presupuesto del mes</h3>${filas.length ? `<div class="lista">${filas.join('')}</div>` : ''}
    <button class="suave ancho" data-accion="presupuesto">+ Poner un presupuesto</button>`;
}

function formPresupuesto(cat) {
  abrir('Presupuesto mensual', [
    ['categoria', 'Categoría', 'select', cat || 'Comida', CATEGORIAS.gasto.map(c => [c, c])],
    ['tope', 'Máximo al mes', 'dinero', enPesos(datos.presupuestos[cat])],
  ], v => { datos.presupuestos[v.categoria] = montoValido(v.tope); },
  cat && (() => delete datos.presupuestos[cat]));
}

// ---------- 3. Boletas ----------
const fotos = new Map(); // id del movimiento -> imagen; en memoria para poder compartirla al instante
const baseFotos = new Promise((ok, mal) => {
  const r = indexedDB.open('misFinanzasFotos', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('fotos');
  r.onsuccess = () => ok(r.result);
  r.onerror = () => mal(r.error);
});
baseFotos.then(db => {
  db.transaction('fotos').objectStore('fotos').openCursor().onsuccess = e => {
    const c = e.target.result;
    if (c) { fotos.set(c.key, c.value); c.continue(); }
  };
});

async function guardarFoto(ref, archivo) {
  const imagen = await createImageBitmap(archivo);
  const escala = Math.min(1, 1280 / Math.max(imagen.width, imagen.height));
  const lienzo = document.createElement('canvas');
  lienzo.width = imagen.width * escala;
  lienzo.height = imagen.height * escala;
  lienzo.getContext('2d').drawImage(imagen, 0, 0, lienzo.width, lienzo.height);
  const blob = await new Promise(ok => lienzo.toBlob(ok, 'image/jpeg', 0.75));
  fotos.set(ref, blob);
  (await baseFotos).transaction('fotos', 'readwrite').objectStore('fotos').put(blob, ref);
}

function ponerFoto(movimiento, archivo) {
  if (!archivo?.size) return;
  movimiento.foto = true;
  guardarFoto(movimiento.id, archivo).catch(() => alert('No se pudo guardar la foto. El gasto sí quedó anotado.'));
}

async function quitarFoto(ref) {
  fotos.delete(ref);
  (await baseFotos).transaction('fotos', 'readwrite').objectStore('fotos').delete(ref);
}

// Abre el menú de compartir del teléfono (ahí se elige WhatsApp y el contacto).
async function compartir(texto, movimientos) {
  const archivos = movimientos.filter(m => fotos.has(m.id))
    .map((m, i) => new File([fotos.get(m.id)], `boleta-${i + 1}.jpg`, { type: 'image/jpeg' }));
  const contenido = archivos.length ? { text: texto, files: archivos } : { text: texto };
  if (navigator.canShare?.(contenido)) {
    try { await navigator.share(contenido); } catch (e) { if (e.name !== 'AbortError') alert('No se pudo compartir.'); }
  } else {
    window.open('https://wa.me/?text=' + encodeURIComponent(texto), '_blank');
  }
}

function enviarGasto(ref) {
  const m = datos.movimientos.find(x => x.id === ref);
  const t = datos.tarjetas.find(x => x.id === m.tarjeta);
  compartir(`Gasté ${dinero(m.monto)} en ${m.nota || m.categoria} con la ${t?.nombre ?? 'tarjeta'} el ${fecha(m.fecha)}.`, [m]);
}

function enviarResumen(ref) {
  const t = datos.tarjetas.find(x => x.id === ref);
  const { desde } = ciclo(t);
  const movs = datos.movimientos.filter(m => m.tarjeta === t.id && m.tipo === 'gasto' && (!desde || m.fecha > desde)).sort(porFecha);
  compartir([`Consumos de la ${t.nombre}:`, ...movs.map(m => `• ${fecha(m.fecha)} – ${m.nota || m.categoria}: ${dinero(m.monto)}`),
    `Total por pagar: ${dinero(saldoTarjeta(t))}`].join('\n'), movs);
}

// Separa lo ya facturado (después del último cierre) de lo que va en el ciclo abierto.
function ciclo(t) {
  if (!t.corte) return { desde: '', nuevo: 0, facturado: saldoTarjeta(t) };
  const [a, m, d] = hoy().split('-').map(Number);
  const mesCorte = d > t.corte ? m - 1 : m - 2;
  const ultimo = new Date(a, mesCorte + 1, 0).getDate();
  const c = new Date(a, mesCorte, Math.min(t.corte, ultimo), 12);
  const desde = c.toISOString().slice(0, 10);
  const nuevo = suma(datos.movimientos.filter(x => x.tarjeta === t.id && x.tipo === 'gasto' && x.fecha > desde && !(x.meses > 1)), x => x.monto);
  const porPagar = Math.max(0, saldoTarjeta(t) - suma(mensualidades(t), x => x.cuota * (x.quedan - 1)));
  return { desde, nuevo: Math.min(nuevo, porPagar), facturado: Math.max(0, porPagar - nuevo) };
}

// ---------- 5. Comparar meses ----------
function graficaMeses() {
  const [a, m] = hoy().split('-').map(Number);
  const meses = [...Array(6)].map((_, i) => new Date(a, m - 6 + i, 15));
  const datosMes = meses.map(d => {
    const clave = d.toISOString().slice(0, 7);
    const de = l => l.filter(x => x.fecha.startsWith(clave));
    return {
      nombre: d.toLocaleDateString('es-PE', { month: 'short' }),
      ingreso: suma(de(datos.movimientos).filter(x => x.tipo === 'ingreso'), x => x.monto),
      gasto: suma(de(datos.movimientos).filter(x => x.tipo === 'gasto'), x => x.monto),
      // solo soles y sin los ajustes de saldo, que no son ahorro del mes
      ahorro: suma(de(datos.ahorros).filter(x => x.moneda === 'PEN' && x.nota !== 'Ajuste de saldo'), x => x.tipo === 'guardar' ? x.monto : -x.monto),
    };
  });
  const tope = Math.max(1, ...datosMes.flatMap(x => [x.ingreso, x.gasto, x.ahorro]));
  const col = (v, clase, nombre) => `<i class="${clase}" style="height:${Math.max(0, v) / tope * 100}%" title="${nombre}: ${dinero(v)}"></i>`;
  return `<div class="grafica">${datosMes.map(x => `<div><span>${col(x.ingreso, 'g1', 'Ingresos')}${col(x.gasto, 'g2', 'Gastos')}${col(x.ahorro, 'g3', 'Ahorro')}</span><small>${x.nombre}</small></div>`).join('')}</div>
    <div class="leyenda"><span class="g1">Ingresos</span><span class="g2">Gastos</span><span class="g3">Ahorro</span></div>
    ${datosMes.filter(x => x.ingreso || x.gasto || x.ahorro).reverse().map(x =>
      `<div class="renglon"><span><b>${x.nombre}</b> · entró ${dinero(x.ingreso)}, gastaste ${dinero(x.gasto)}</span><b>ahorro ${dinero(x.ahorro)}</b></div>`).join('')}`;
}

// ---------- 6. Metas con nombre ----------
function mesesHasta(f) {
  const [a, m] = hoy().split('-').map(Number), [af, mf] = f.split('-').map(Number);
  return Math.max(1, (af - a) * 12 + (mf - m));
}

function seccionMetas() {
  const cajas = datos.objetivos.map(o => {
    const falta = Math.max(0, o.meta - o.juntado);
    return `<article class="caja">
      <div class="renglon sin"><span><b>🎯 ${esc(o.nombre)}</b><small>${dinero(o.juntado, o.moneda)} de ${dinero(o.meta, o.moneda)}</small></span><b>${porcentaje(o.juntado, o.meta)}%</b></div>
      ${barra(porcentaje(o.juntado, o.meta))}
      <small>${!falta ? '¡Meta cumplida! 🎉' : o.limite ? `Guarda ${dinero(Math.ceil(falta / mesesHasta(o.limite)), o.moneda)} al mes para llegar el ${fecha(o.limite)}` : `Te faltan ${dinero(falta, o.moneda)}`}</small>
      <div class="botones"><button class="suave" data-accion="objetivo" data-id="${o.id}">Actualizar</button></div>
    </article>`;
  });
  return `<h3>Metas</h3>${cajas.join('')}<button class="suave ancho" data-accion="objetivo">+ Nueva meta</button>`;
}

function formObjetivo(o) {
  abrir(o ? 'Editar meta' : 'Nueva meta', [
    ['nombre', '¿Para qué juntas?', 'text', o?.nombre ?? ''],
    ['moneda', 'Moneda', 'select', o?.moneda ?? 'PEN', [['PEN', 'Soles'], ['USD', 'Dólares']]],
    ['meta', 'Cuánto necesitas', 'dinero', enPesos(o?.meta)],
    ['juntado', 'Cuánto de tus ahorros ya es para esto', 'dinero', enPesos(o?.juntado)],
    ['limite', '¿Para cuándo? (opcional)', 'date', o?.limite ?? ''],
  ], v => {
    exigir(v.nombre.trim(), 'Ponle un nombre.');
    const juntado = montoValido(v.juntado, true);
    const enOtras = suma(datos.objetivos.filter(x => x.moneda === v.moneda && x.id !== o?.id), x => x.juntado);
    exigir(juntado + enOtras <= ahorrado(v.moneda), `Solo te quedan ${dinero(Math.max(0, ahorrado(v.moneda) - enOtras), v.moneda)} ahorrados sin meta.`);
    reemplazar('objetivos', { id: o?.id ?? id(), nombre: v.nombre.trim(), moneda: v.moneda, meta: montoValido(v.meta), juntado, limite: v.limite });
  }, o && (() => borrar('objetivos', o.id)));
}

// ---------- 7. Buscar ----------
function resultados() {
  const limpio = t => String(t).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const q = limpio(busqueda.trim());
  const hallados = datos.movimientos.filter(m => limpio([m.nota, m.categoria, (m.monto / 100).toFixed(2),
    datos.tarjetas.find(t => t.id === m.tarjeta)?.nombre ?? nombreCuenta(m.cuenta)].join(' ')).includes(q));
  return hallados.length ? porDia(hallados) : vacio('🔍', 'No encontré nada con eso.');
}

// ---------- 8. Apariencia ----------
const COLORES_APP = ['#6d4aff', '#2563eb', '#0d9488', '#16a34a', '#db2777', '#ea580c'];

function aplicarApariencia() {
  const raiz = document.documentElement;
  raiz.dataset.tema = datos.tema;
  raiz.style.setProperty('--marca', datos.colorApp);
  datos.categorias.forEach(c => {
    ICONOS[c.nombre] = c.emoji;
    if (!CATEGORIAS.gasto.includes(c.nombre)) CATEGORIAS.gasto.push(c.nombre);
  });
}

function extrasAjustes() {
  const quitar = (accion, lista) => lista.map((x, i) =>
    `<button type="button" class="suave" data-quitar="${accion}" data-n="${i}">${esc(x.nombre)} ✕</button>`).join('');
  $('dCampos').insertAdjacentHTML('beforeend', `
    <label>Color de la app</label>
    <div class="colores">${COLORES_APP.map(c => `<button type="button" style="background:${c}" data-color="${c}" class="${c === datos.colorApp ? 'activo' : ''}" aria-label="Color ${c}"></button>`).join('')}</div>
    <label>Tema<select name="tema">${[['auto', 'Como el teléfono'], ['claro', 'Claro'], ['oscuro', 'Oscuro']].map(([v, t]) => `<option value="${v}" ${v === datos.tema ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
    <label>Nueva categoría de gasto (opcional)<input name="catNombre" placeholder="Ej. Mascota"></label>
    <label>Su emoji<input name="catEmoji" placeholder="🐶" maxlength="4"></label>
    <div class="botones">${quitar('categorias', datos.categorias)}${datos.rapidos ? quitar('rapidos', datos.rapidos) : ''}</div>`);
  $('dCampos').querySelectorAll('[data-color]').forEach(b => b.onclick = () => {
    datos.colorApp = b.dataset.color;
    $('dCampos').querySelectorAll('[data-color]').forEach(x => x.classList.toggle('activo', x === b));
    aplicarApariencia();
  });
  $('dCampos').querySelectorAll('[data-quitar]').forEach(b => b.onclick = () => {
    const [quitado] = datos[b.dataset.quitar].splice(b.dataset.n, 1);
    if (b.dataset.quitar === 'categorias') {
      CATEGORIAS.gasto = CATEGORIAS.gasto.filter(c => c !== quitado.nombre);
      delete datos.presupuestos[quitado.nombre];
    }
    $('dialogo').close();
    guardar();
  });
}

function guardarAjustes(v) {
  datos.tema = v.tema;
  const nombre = v.catNombre.trim();
  if (nombre) {
    exigir(!CATEGORIAS.gasto.includes(nombre), 'Esa categoría ya existe.');
    datos.categorias.push({ nombre, emoji: v.catEmoji.trim() || '✨' });
  }
}

const EXTRAS = {
  cuentaNube: () => abrirCuenta(),
  ingreso: () => formMovimiento(null, 'ingreso'),
  rapido: ref => formRapido(RAPIDOS()[ref]),
  nuevoRapido: () => formNuevoRapido(),
  presupuesto: ref => formPresupuesto(ref),
  objetivo: ref => formObjetivo(datos.objetivos.find(o => o.id === ref)),
  enviarGasto: ref => enviarGasto(ref),
  enviarResumen: ref => enviarResumen(ref),
};
