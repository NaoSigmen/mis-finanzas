'use strict';

// Todo el dinero se guarda en centavos (enteros) para que las sumas sean exactas.
const CLAVE = 'misFinanzas.v1';
// Siempre devuelve listas nuevas, para que borrar los datos los borre de verdad.
const vacios = () => ({ version: 2, moneda: 'PEN', inicial: 0, movimientos: [], fijos: [], presupuestos: {}, objetivos: [], categorias: [], rapidos: null, tema: 'auto', colorApp: '#6d4aff', lugarAhorro: '', cuentas: [], tarjetas: [], deudas: [], ahorros: [], metas: { PEN: 0, USD: 0 }, apartarDeudas: false });
// Los datos de la primera versión usaban pesos: ahora la app es en soles.
const migrar = d => ({ ...vacios(), ...d, version: 2, moneda: d.version === 2 ? d.moneda : 'PEN' });
const CATEGORIAS = {
  gasto: ['Comida', 'Súper', 'Transporte', 'Casa', 'Servicios', 'Salud', 'Ropa', 'Diversión', 'Escuela', 'Suscripciones', 'Otro'],
  ingreso: ['Sueldo', 'Venta', 'YouTube', 'Regalo', 'Otro'],
};

let datos = cargar();
let tab = 'resumen';
let mes = hoy().slice(0, 7);

function cargar() {
  try {
    return migrar(JSON.parse(localStorage.getItem(CLAVE) || '{}'));
  } catch {
    return vacios();
  }
}
function guardar() {
  estampar(JSON.parse(localStorage.getItem(CLAVE) || '{}'), datos, vacios());
  localStorage.setItem(CLAVE, JSON.stringify(datos));
  pintar();
  programarSync();
}

// ---------- utilidades ----------
function hoy() {
  const d = new Date();
  return new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}
const id = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const dinero = (c, moneda = datos.moneda) => new Intl.NumberFormat('es-PE', { style: 'currency', currency: moneda }).format(c / 100);
const fecha = f => new Date(f + 'T12:00').toLocaleDateString('es-PE', { day: 'numeric', month: 'short', year: 'numeric' });
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const suma = (lista, f) => lista.reduce((t, x) => t + f(x), 0);
const centavos = texto => Math.round(Number(String(texto).replace(/[$,\s]/g, '')) * 100);

// ---------- cálculos ----------
const pagado = d => suma(d.abonos, a => a.monto);
const pendiente = d => d.total - pagado(d);

function saldoTarjeta(t) {
  return t.inicial + suma(datos.movimientos.filter(m => m.tarjeta === t.id),
    m => m.tipo === 'gasto' ? m.monto : -m.monto); // 'pago' e 'ingreso' (devolución) restan
}

function efectivo() {
  const movs = suma(datos.movimientos, m => {
    if (m.tipo === 'traspaso') return 0; // solo cambia de cuenta
    if (m.tipo === 'pago') return -m.monto;
    if (m.tarjeta) return 0;
    return m.tipo === 'ingreso' ? m.monto : -m.monto;
  });
  const abonos = suma(datos.deudas, d => d.clase === 'debo' ? -pagado(d) : pagado(d));
  const aAhorros = suma(datos.ahorros, a => a.tipo === 'guardar' ? a.soles : -a.soles);
  return datos.inicial + suma(datos.cuentas, x => x.inicial) + movs + abonos - aAhorros;
}

// Saldo de cada cuenta de débito; '' es el efectivo.
function saldoCuenta(ref) {
  const es = x => (x.cuenta || '') === ref;
  const inicial = ref ? datos.cuentas.find(x => x.id === ref)?.inicial ?? 0 : datos.inicial;
  return inicial
    + suma(datos.movimientos, m => {
      if (m.tipo === 'traspaso') return (m.destino === ref ? m.monto : 0) - (es(m) ? m.monto : 0);
      if (!es(m) || (m.tarjeta && m.tipo !== 'pago')) return 0;
      return m.tipo === 'ingreso' ? m.monto : -m.monto;
    })
    + suma(datos.deudas, d => suma(d.abonos.filter(es), a => d.clase === 'debo' ? -a.monto : a.monto))
    - suma(datos.ahorros.filter(es), a => a.tipo === 'guardar' ? a.soles : -a.soles);
}
const nombreCuenta = ref => datos.cuentas.find(x => x.id === ref)?.nombre ?? 'Efectivo';
const opcionesCuenta = () => [['', 'Efectivo'], ...datos.cuentas.map(x => [x.id, x.nombre])];

const ahorrado = moneda => suma(datos.ahorros.filter(a => a.moneda === moneda), a => a.tipo === 'guardar' ? a.monto : -a.monto);

// Lo que toca pagar ahora en tarjetas: las cuotas de meses futuros todavía no cuentan.
const porPagarTarjetas = () => suma(datos.tarjetas, t =>
  Math.max(0, saldoTarjeta(t) - suma(mensualidades(t), x => x.cuota * (x.quedan - 1))));

// Próxima vez que cae cierto día del mes (si el mes es corto, se usa el último día).
function proximoDia(dia) {
  const ahora = new Date(hoy() + 'T12:00');
  const en = n => {
    const ultimo = new Date(ahora.getFullYear(), ahora.getMonth() + n + 1, 0).getDate();
    return new Date(ahora.getFullYear(), ahora.getMonth() + n, Math.min(dia, ultimo), 12);
  };
  const f = en(0) >= ahora ? en(0) : en(1);
  return { dias: Math.round((f - ahora) / 86400000), texto: f.toLocaleDateString('es-PE', { day: 'numeric', month: 'long' }) };
}

// Compras a meses que todavía tienen mensualidades por cargar.
function mensualidades(t) {
  const [a, m] = hoy().split('-').map(Number);
  return datos.movimientos
    .filter(x => x.tarjeta === t.id && x.meses > 1)
    .map(x => {
      const [ax, mx] = x.fecha.split('-').map(Number);
      const van = (a - ax) * 12 + (m - mx);
      return { ...x, cuota: Math.round(x.monto / x.meses), quedan: x.meses - van };
    })
    .filter(x => x.quedan > 0);
}

// ---------- gastos fijos ----------
const mesActual = () => hoy().slice(0, 7);
const pagoDelMes = f => datos.movimientos.find(m => m.fijo === f.id && m.periodo === mesActual());
const fijosPendientes = () => datos.fijos.filter(f => f.desde <= mesActual() && !pagoDelMes(f));

function seccionFijos() {
  const dia = Number(hoy().slice(8));
  const filas = [...datos.fijos].sort((a, b) => a.dia - b.dia).map(f => {
    const pagado = pagoDelMes(f), luego = f.desde > mesActual();
    const estado = pagado ? 'Pagado este mes ✓' : luego ? 'Empieza el próximo mes'
      : f.dia < dia ? `Atrasado: era el día ${f.dia}` : f.dia === dia ? 'Toca hoy' : `Toca el día ${f.dia}`;
    return `<div class="fijo ${pagado ? 'hecho' : ''}">
      <button class="fila" data-accion="fijo" data-id="${f.id}"><em style="--tono:${color(f.categoria)}">${ICONOS[f.categoria] ?? '✨'}</em>
      <span>${esc(f.nombre)}<small class="${!pagado && !luego && f.dia < dia ? 'mal' : ''}">${estado}</small></span><b>${dinero(f.monto)}</b></button>
      ${!pagado && !luego ? `<button class="suave" data-accion="pagarFijo" data-id="${f.id}">Pagar</button>` : ''}
    </div>`;
  });
  return `<h3>Gastos fijos del mes</h3>${filas.length ? `<div class="lista">${filas.join('')}</div>` : ''}
    <button class="suave ancho" data-accion="nuevoFijo">+ Agregar gasto fijo</button>`;
}

// ---------- vistas ----------
const ICONOS = {
  Comida: '🍔', 'Súper': '🛒', Transporte: '🚗', Casa: '🏠', Servicios: '💡', Salud: '💊', Ropa: '👕',
  'Diversión': '🎉', Escuela: '📚', Suscripciones: '📺', Sueldo: '💼', Venta: '🏷️', YouTube: '▶️', Regalo: '🎁', Pago: '💳', Otro: '✨',
};
const COLORES = ['#6366f1', '#ec4899', '#f59e0b', '#10b981', '#06b6d4', '#8b5cf6', '#ef4444', '#84cc16', '#f97316', '#3b82f6', '#14b8a6', '#d946ef'];
// Cada categoría tiene su propio color; los nombres de personas y tarjetas reciben uno según sus letras.
const color = texto => {
  const i = Object.keys(ICONOS).indexOf(texto);
  return COLORES[(i >= 0 ? i : [...texto].reduce((t, c) => t + c.codePointAt(0), 0)) % COLORES.length];
};
const abiertos = new Set();
let filtro = 'todos';

const numero = c => `<span data-cuenta="${c}">${dinero(c)}</span>`;
const vacio = (emoji, texto) => `<div class="vacio"><div>${emoji}</div><p>${texto}</p></div>`;
const porFecha = (a, b) => b.fecha.localeCompare(a.fecha) || b.id.localeCompare(a.id);
const porcentaje = (parte, total) => total ? Math.min(100, Math.max(0, Math.round(parte / total * 100))) : 0;
const barra = p => `<div class="barra"><i style="--p:${p}%"></i></div>`;
const anillo = (p, texto, tono) => `<span class="anillo" style="--p:${p};--tono:${tono}"><span>${esc(texto)}</span></span>`;

// Bloque que se abre y se cierra al tocarlo.
function plegable(clave, cabeza, cuerpo, extra = '') {
  return `<section class="plegable ${abiertos.has(clave) ? 'abierto' : ''} ${extra}">
    <button class="cabeza" data-accion="abrir" data-id="${esc(clave)}" aria-expanded="${abiertos.has(clave)}">${cabeza}<i class="flecha">⌄</i></button>
    <div class="pliegue"><div><div class="dentro">${cuerpo}</div></div></div>
  </section>`;
}

function filaMovimiento(m) {
  const t = datos.tarjetas.find(x => x.id === m.tarjeta);
  if (m.tipo === 'traspaso') {
    return `<button class="fila" data-accion="movimiento" data-id="${m.id}"><em style="--tono:#3b82f6">🔄</em>
      <span>${esc(nombreCuenta(m.cuenta))} → ${esc(nombreCuenta(m.destino))}<small>Entre tus cuentas</small></span><b>${dinero(m.monto)}</b></button>`;
  }
  const pago = m.tipo === 'pago';
  const titulo = pago ? `Pago a ${t?.nombre ?? 'tarjeta'}` : m.nota || m.categoria;
  const sub = [pago ? `desde ${nombreCuenta(m.cuenta)}` : m.categoria, pago ? '' : t?.nombre ?? nombreCuenta(m.cuenta), m.meses > 1 ? `${m.meses} meses` : ''].filter(Boolean).join(' · ') || fecha(m.fecha);
  return `<button class="fila" data-accion="movimiento" data-id="${m.id}">
    <em style="--tono:${color(m.categoria)}">${ICONOS[m.categoria] ?? '✨'}</em>
    <span>${esc(titulo)}<small>${esc(sub)}</small></span>
    <b class="${m.tipo === 'ingreso' ? 'bien' : ''}">${m.tipo === 'ingreso' ? '+' : '−'}${dinero(m.monto)}${m.foto ? ' 📎' : ''}</b>
  </button>`;
}

function porDia(movs) {
  const dias = {};
  [...movs].sort(porFecha).forEach(m => (dias[m.fecha] ??= []).push(m));
  return Object.entries(dias).map(([d, l]) => `<h3>${fecha(d)}</h3><div class="lista">${l.map(filaMovimiento).join('')}</div>`).join('');
}

function personas(clase) {
  const grupos = new Map();
  datos.deudas.filter(d => d.clase === clase).forEach(d => {
    const clave = d.quien.trim().toLowerCase();
    if (!grupos.has(clave)) grupos.set(clave, { clave, nombre: d.quien.trim(), deudas: [] });
    grupos.get(clave).deudas.push(d);
  });
  if (clase === 'debo') {
    datos.tarjetas.filter(t => t.debeA && saldoTarjeta(t) > 0).forEach(t => {
      const clave = t.debeA.toLowerCase();
      if (!grupos.has(clave)) grupos.set(clave, { clave, nombre: t.debeA, deudas: [] });
      (grupos.get(clave).tarjetas ??= []).push(t);
    });
  }
  return [...grupos.values()].map(g => {
    const tarjetas = g.tarjetas ?? [];
    const enTarjetas = suma(tarjetas, saldoTarjeta);
    return {
      ...g, tarjetas, total: suma(g.deudas, d => d.total) + enTarjetas,
      pagado: suma(g.deudas, pagado), pendiente: suma(g.deudas, pendiente) + enTarjetas,
    };
  }).sort((a, b) => b.pendiente - a.pendiente);
}

function vistaDeudas(clase) {
  const debo = clase === 'debo';
  const lista = personas(clase);
  if (!lista.length) return vacio(debo ? '🎈' : '🤝', debo ? 'No debes nada.<br>Toca + si quieres anotar una deuda.' : 'Nadie te debe.<br>Toca + para anotar un préstamo.');
  const total = suma(lista, g => g.pendiente);
  const todo = suma(lista, g => g.total);
  const activos = lista.filter(g => g.pendiente > 0);
  const concepto = d => d.nota || 'Sin concepto';
  const deTarjeta = t => `
    <article class="concepto">
      <header><span><b>💳 ${esc(t.nombre)}</b><small>${t.pago ? `pagar antes del ${proximoDia(t.pago).texto}` : 'consumos por pagar'}</small></span><strong>${dinero(saldoTarjeta(t))}</strong></header>
      ${datos.movimientos.filter(m => m.tarjeta === t.id).sort(porFecha).map(m => m.tipo === 'gasto'
        ? `<div class="conEnvio">${filaMovimiento(m)}<button class="suave" data-accion="enviarGasto" data-id="${m.id}" aria-label="Enviar">📲</button></div>` : filaMovimiento(m)).join('')}
      <div class="botones"><button data-accion="pagar" data-id="${t.id}">Pagar</button><button class="suave" data-accion="enviarResumen" data-id="${t.id}">📲 Enviar resumen</button></div>
    </article>`;

  const detalle = d => `
    <article class="concepto">
      <header><span><b>${esc(concepto(d))}</b><small>desde ${fecha(d.fecha)}</small></span><strong>${dinero(pendiente(d))}</strong></header>
      ${barra(porcentaje(pagado(d), d.total))}
      <small>${debo ? 'Has pagado' : 'Te han pagado'} ${dinero(pagado(d))} de ${dinero(d.total)}</small>
      ${d.abonos.map((a, i) => `<div class="abono"><span>✓ ${fecha(a.fecha)}</span><span>${dinero(a.monto)}</span><button class="quitar" data-accion="quitarAbono" data-id="${d.id}" data-n="${i}" aria-label="Quitar abono">✕</button></div>`).join('')}
      <div class="botones">
        ${pendiente(d) > 0 ? `<button data-accion="abonar" data-id="${d.id}">Abonar</button>` : '<span class="sello">Liquidada 🎉</span>'}
        <button class="suave" data-accion="deuda" data-id="${d.id}">Editar</button>
      </div>
    </article>`;

  return `
    <section class="heroe ${debo ? 'rojo' : 'verde'}">
      <span>${debo ? 'En total debes' : 'En total te deben'}</span>
      <strong>${numero(total)}</strong>
      <span>${activos.length} ${activos.length === 1 ? 'persona' : 'personas'} · ${porcentaje(todo - total, todo)}% ${debo ? 'ya pagado' : 'ya cobrado'}</span>
      ${barra(porcentaje(todo - total, todo))}
    </section>
    ${lista.map(g => plegable(`${clase}:${g.clave}`,
      `${anillo(porcentaje(g.pagado, g.total), g.nombre.slice(0, 1).toUpperCase(), color(g.clave))}
       <span class="nombre"><b>${esc(g.nombre)}</b><small>${esc([...g.tarjetas.map(t => t.nombre), ...g.deudas.map(concepto)].join(', '))}</small></span>
       <strong class="${g.pendiente ? (debo ? 'mal' : 'bien') : ''}">${g.pendiente ? dinero(g.pendiente) : '✓'}</strong>`,
      g.tarjetas.map(deTarjeta).join('') +
      g.deudas.sort((a, b) => (pendiente(b) > 0) - (pendiente(a) > 0) || porFecha(a, b)).map(detalle).join('') +
      `<button class="suave ancho" data-accion="otraDeuda" data-id="${esc(g.nombre)}">+ Agregar otro concepto</button>`)).join('')}`;
}

const VISTAS = {
  resumen() {
    const enTarjetas = suma(datos.tarjetas, saldoTarjeta);
    const debo = suma(datos.deudas.filter(d => d.clase === 'debo'), pendiente);
    const meDeben = suma(datos.deudas.filter(d => d.clase === 'medeben'), pendiente);
    const real = efectivo() + ahorrado('PEN') - enTarjetas - debo;
    
    const cuotas = porPagarTarjetas();
    const fijos = suma(fijosPendientes(), f => f.monto);
    const paraGastar = efectivo() - cuotas - fijos - (datos.apartarDeudas ? debo : 0);
    const ahora = new Date(hoy() + 'T12:00');
    const quedanDias = new Date(ahora.getFullYear(), ahora.getMonth() + 1, 0).getDate() - ahora.getDate() + 1;
    const renglon = (titulo, monto) => `<div class="renglon"><span>${titulo}</span><b>${monto}</b></div>`;
    const delMes = datos.movimientos.filter(m => m.fecha.startsWith(hoy().slice(0, 7)));
    const ingresos = suma(delMes.filter(m => m.tipo === 'ingreso'), m => m.monto);
    const gastos = delMes.filter(m => m.tipo === 'gasto');
    const gastado = suma(gastos, m => m.monto);
    const porCat = {};
    gastos.forEach(m => (porCat[m.categoria] ??= []).push(m));
    const cats = Object.entries(porCat).map(([c, l]) => ({ c, l, v: suma(l, m => m.monto) })).sort((a, b) => b.v - a.v);
    let desde = 0;
    const dona = cats.map(x => `${color(x.c)} ${desde}% ${desde += x.v / gastado * 100}%`).join(',');
    const pagos = datos.tarjetas.filter(t => t.pago && saldoTarjeta(t) > 0).map(t => ({ t, ...proximoDia(t.pago) })).sort((a, b) => a.dias - b.dias);
    const nuevo = !datos.movimientos.length && !datos.deudas.length && !datos.tarjetas.length && !datos.cuentas.length && !datos.ahorros.length && !datos.fijos.length;
    const acceso = (destino, emoji, titulo, monto, clase) =>
      `<button class="mosaico" data-accion="ir" data-id="${destino}"><em>${emoji}</em><span>${titulo}</span><strong class="${clase}">${numero(monto)}</strong></button>`;

    return `
      ${datos.ejemplo ? '<div class="aviso">Estás viendo datos de ejemplo <button class="suave" data-accion="borrarEjemplo">Borrarlos</button></div>' : ''}
      <section class="heroe">
        <span>Tienes para gastar</span>
        <strong>${numero(paraGastar)}</strong>
        <span>${paraGastar > 0 ? `Unos ${dinero(Math.floor(paraGastar / quedanDias))} por día hasta fin de mes` : 'No te queda margen este mes'}</span>
        <div class="par"><div><span>↑ Ingresos del mes</span><b>${dinero(ingresos)}</b></div><div><span>↓ Gastos del mes</span><b>${dinero(gastado)}</b></div></div>
      </section>
      ${nuevo ? '<button class="suave ancho" data-accion="ejemplo">✨ Ver cómo se ve con un ejemplo</button>' : ''}
      ${avisoCuenta()}
      ${seccionRapidos()}
      ${plegable('cuenta',
        `<em style="--tono:#6d4aff">🧮</em><span class="nombre"><b>¿Cómo sale esa cuenta?</b><small>Tus ahorros no se tocan</small></span>`,
        renglon(`${datos.cuentas.map(x => esc(x.nombre)).join(' + ') || 'Tus cuentas'} + efectivo`, dinero(efectivo())) +
        renglon('− Tarjetas (lo que toca ahora)', dinero(cuotas)) +
        renglon('− Gastos fijos que faltan este mes', dinero(fijos)) +
        (datos.apartarDeudas ? renglon('− Deudas con personas', dinero(debo)) : '') +
        renglon('= Para gastar', dinero(paraGastar)) +
        `<button class="suave ancho" data-accion="apartar">${datos.apartarDeudas ? 'No apartar' : 'Apartar también'} mis deudas con personas</button>` +
        renglon('Patrimonio en soles (con ahorros, menos todo lo que debes)', dinero(real)))}
      <div class="rejilla">
        <button class="mosaico doble" data-accion="ir" data-id="ahorros"><em>🐷</em><span>Mis ahorros</span><strong class="bien">${dinero(ahorrado('PEN'), 'PEN')} · ${dinero(ahorrado('USD'), 'USD')}</strong></button>
        ${acceso('tarjetas', '💳', 'Tarjetas', enTarjetas, 'mal')}
        ${acceso('debo', '📤', 'Debo', debo + suma(datos.tarjetas.filter(t => t.debeA), t => Math.max(0, saldoTarjeta(t))), 'mal')}
        ${acceso('medeben', '📥', 'Me deben', meDeben, 'bien')}
      </div>
      ${seccionPresupuesto()}
      ${seccionFijos()}
      ${pagos.length ? '<h3>Próximos pagos</h3><div class="lista">' + pagos.map(p => `
        <button class="fila" data-accion="ir" data-id="tarjetas"><em style="--tono:${color(p.t.nombre)}">📅</em>
        <span>${esc(p.t.nombre)}<small>${p.texto} · ${p.dias === 0 ? 'hoy' : `en ${p.dias} días`}</small></span>
        <b class="${p.dias <= 5 ? 'mal' : ''}">${dinero(saldoTarjeta(p.t))}</b></button>`).join('') + '</div>' : ''}
      <h3>En qué gastas este mes</h3>
      ${cats.length ? `<div class="dona" style="--dona:${dona}"><div><small>Gastado</small><b>${dinero(gastado)}</b></div></div>` +
        cats.map(x => plegable(`cat:${x.c}`,
          `<em style="--tono:${color(x.c)}">${ICONOS[x.c] ?? '✨'}</em>
           <span class="nombre"><b>${esc(x.c)}</b><small>${porcentaje(x.v, gastado)}% · ${x.l.length} ${x.l.length === 1 ? 'gasto' : 'gastos'}</small></span>
           <strong>${dinero(x.v)}</strong>`,
          x.l.sort(porFecha).map(filaMovimiento).join(''))).join('')
        : vacio('🧾', 'Toca + para anotar tu primer gasto.')}`;
  },

  ahorros() {
    const bloque = (moneda, titulo, clase) => {
      const total = ahorrado(moneda);
      return `<section class="heroe ${clase}">
        <span>${titulo}${datos.lugarAhorro ? ' · ' + esc(datos.lugarAhorro) : ''}</span><strong>${dinero(total, moneda)}</strong>
        <button class="claro" data-accion="saldoAhorro" data-id="${moneda}">✏️ Poner saldo actual</button>
      </section>`;
    };
    const filas = [...datos.ahorros].sort(porFecha).map(a => `
      <button class="fila" data-accion="ahorro" data-id="${a.id}">
        <em style="--tono:${a.moneda === 'USD' ? '#10b981' : '#f59e0b'}">${a.tipo === 'guardar' ? '🐷' : '💸'}</em>
        <span>${esc(a.nota || (a.tipo === 'guardar' ? 'Guardado' : 'Retirado'))}<small>${fecha(a.fecha)}${a.moneda === 'USD' && a.soles ? ` · ${dinero(a.soles, 'PEN')}` : ''}</small></span>
        <b class="${a.tipo === 'guardar' ? 'bien' : 'mal'}">${a.tipo === 'guardar' ? '+' : '−'}${dinero(a.monto, a.moneda)}</b>
      </button>`);
    return bloque('PEN', 'Ahorrado en soles', 'verde') + bloque('USD', 'Ahorrado en dólares', 'azul') + seccionMetas() +
      (filas.length ? `<h3>Historial</h3><div class="lista">${filas.join('')}</div>` : vacio('🐷', 'Toca + para guardar tu primer ahorro.'));
  },

  movimientos() {
    const nombre = new Date(mes + '-15T12:00').toLocaleDateString('es-PE', { month: 'long', year: 'numeric' });
    const delMes = datos.movimientos.filter(m => m.fecha.startsWith(mes));
    const visibles = delMes.filter(m => filtro === 'todos' || m.tipo === filtro);
    return `
      <input id="buscador" type="search" placeholder="🔍 Buscar gasto o monto" value="${esc(busqueda)}" autocomplete="off">
      <div id="hallados">${busqueda.trim() ? resultados() : ''}</div>
      <div id="delMes" ${busqueda.trim() ? 'hidden' : ''}>
      ${plegable('grafica', '<em style="--tono:#2563eb">📊</em><span class="nombre"><b>Comparar meses</b><small>Ingresos, gastos y ahorro</small></span>', graficaMeses())}
      <div class="mes">
        <button class="suave" data-accion="mes" data-id="-1" aria-label="Mes anterior">‹</button>
        <strong>${nombre}</strong>
        <button class="suave" data-accion="mes" data-id="1" aria-label="Mes siguiente">›</button>
      </div>
      <div class="chips">${[['todos', 'Todo'], ['gasto', 'Gastos'], ['ingreso', 'Ingresos'], ['pago', 'Pagos']].map(([v, t]) =>
        `<button class="${filtro === v ? 'activo' : ''}" data-accion="filtro" data-id="${v}">${t}</button>`).join('')}</div>
      ${visibles.length ? porDia(visibles) : vacio('🗓️', 'Nada por aquí en este mes.')}
      </div>`;
  },

  tarjetas() {
    const cuenta = (ref, nombre, emoji) => `
      <button class="fila" data-accion="cuenta" data-id="${ref}"><em style="--tono:${color(nombre)}">${emoji}</em>
      <span>${esc(nombre)}<small>${ref ? 'Débito' : 'En tu bolsillo'}</small></span><b>${dinero(saldoCuenta(ref))}</b></button>`;
    const cuentas = `<h3>Tu dinero</h3><div class="lista">${datos.cuentas.map(x => cuenta(x.id, x.nombre, '🏦')).join('')}${cuenta('', 'Efectivo', '💵')}</div>
      <div class="botones"><button class="suave" data-accion="nuevaCuenta">+ Cuenta de débito</button><button class="suave" data-accion="traspaso">🔄 Pasar entre cuentas</button></div>
      <h3>Tarjetas de crédito</h3>`;
    if (!datos.tarjetas.length) return cuentas + vacio('💳', 'Toca + para agregar tu primera tarjeta.');
    return cuentas + datos.tarjetas.map(t => {
      const saldo = saldoTarjeta(t);
      const corte = t.corte && proximoDia(t.corte), pago = t.pago && proximoDia(t.pago);
      const msi = mensualidades(t);
      const movs = datos.movimientos.filter(m => m.tarjeta === t.id).sort(porFecha);
      const cic = ciclo(t);
      return plegable(`tarjeta:${t.id}`,
        `<div class="plastico" style="--tono:${color(t.nombre)}">
           <div class="arriba"><b>${esc(t.nombre)}</b><span class="chip"></span></div>
           <span>Debes</span><strong>${numero(saldo)}</strong>
           ${t.limite ? `${barra(porcentaje(saldo, t.limite))}<div class="arriba"><span>Disponible ${dinero(t.limite - saldo)}</span><span>Límite ${dinero(t.limite)}</span></div>` : ''}
           ${t.debeA ? `<span>Se la debes a ${esc(t.debeA)}</span>` : ''}
         </div>`,
        `<div class="fechas"><div><small>✂️ Corte</small><b>${corte ? corte.texto : 'Sin fecha'}</b><small>${corte ? `en ${corte.dias} días` : 'ponla en Editar'}</small></div>
           <div><small>⏰ Pagar antes del</small><b>${pago ? pago.texto : 'Sin fecha'}</b><small>${pago ? `en ${pago.dias} días` : 'ponla en Editar'}</small></div></div>
         ${t.corte ? `<div class="renglon"><span>Ya facturado${t.pago ? `, paga antes del ${pago.texto}` : ''}</span><b>${dinero(cic.facturado)}</b></div>
         <div class="renglon"><span>Ciclo abierto (cierra el ${t.corte})</span><b>${dinero(cic.nuevo)}</b></div>` : ''}
         ${msi.map(x => `<article class="concepto"><header><span><b>${esc(x.nota || x.categoria)}</b><small>quedan ${x.quedan} de ${x.meses} meses</small></span><strong>${dinero(x.cuota)}/mes</strong></header>${barra(porcentaje(x.meses - x.quedan, x.meses))}</article>`).join('')}
         <div class="botones"><button data-accion="pagar" data-id="${t.id}">Registrar pago</button><button class="suave" data-accion="tarjeta" data-id="${t.id}">Editar</button>${t.debeA ? `<button class="suave" data-accion="enviarResumen" data-id="${t.id}">📲 Enviar a ${esc(t.debeA)}</button>` : ''}</div>
         ${movs.map(filaMovimiento).join('')}`, 'de-tarjeta');
    }).join('');
  },

  debo: () => vistaDeudas('debo'),
  medeben: () => vistaDeudas('medeben'),
};

const TITULOS = { resumen: 'Inicio', movimientos: 'Historial', ahorros: 'Ahorros', tarjetas: 'Cuentas', debo: 'Debo', medeben: 'Me deben' };
let tabPintada;

function contar(el) {
  const fin = Number(el.dataset.cuenta), inicio = performance.now();
  const paso = ahora => {
    const t = Math.min(1, (ahora - inicio) / 700);
    el.textContent = dinero(Math.round(fin * (1 - (1 - t) ** 3)));
    if (t < 1) requestAnimationFrame(paso);
  };
  requestAnimationFrame(paso);
}

function pintar() {
  aplicarApariencia();
  const vista = document.getElementById('vista');
  const cambio = tab !== tabPintada; // solo se anima al cambiar de sección
  tabPintada = tab;
  document.getElementById('titulo').textContent = TITULOS[tab];
  vista.classList.remove('entrar');
  vista.innerHTML = VISTAS[tab]();
  if (cambio && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    void vista.offsetWidth;
    vista.classList.add('entrar');
    vista.querySelectorAll('[data-cuenta]').forEach(contar);
  }
  document.querySelectorAll('nav button').forEach(b => b.classList.toggle('activo', b.dataset.tab === tab));
}

function cargarEjemplo() {
  const f = hoy(), t = id();
  const mov = (tipo, monto, categoria, nota, tarjeta = '', meses = 1) => ({ id: id(), tipo, monto, categoria, nota, tarjeta, meses, fecha: f });
  const deuda = (clase, quien, total, nota, abonado = 0) => ({ id: id(), clase, quien, total, nota, fecha: f, abonos: abonado ? [{ monto: abonado, fecha: f }] : [] });
  datos = {
    ...vacios(), ejemplo: true, inicial: 250000, metas: { PEN: 500000, USD: 100000 },
    ahorros: [
      { id: id(), moneda: 'PEN', tipo: 'guardar', monto: 120000, soles: 0, fecha: f, nota: 'Lo que ya tenía' },
      { id: id(), moneda: 'PEN', tipo: 'guardar', monto: 50000, soles: 50000, fecha: f, nota: 'Ahorro del mes' },
      { id: id(), moneda: 'USD', tipo: 'guardar', monto: 20000, soles: 0, fecha: f, nota: 'Ahorro en dólares' },
    ],
    tarjetas: [{ id: t, nombre: 'Mi tarjeta azul', limite: 2000000, inicial: 120000, corte: 12, pago: 2 }],
    movimientos: [
      mov('ingreso', 1500000, 'Sueldo', 'Quincena'), mov('gasto', 185000, 'Súper', 'Despensa'),
      mov('gasto', 32000, 'Comida', 'Tacos'), mov('gasto', 60000, 'Transporte', 'Gasolina'),
      mov('gasto', 360000, 'Ropa', 'Chamarra y tenis', t, 6), mov('gasto', 21900, 'Suscripciones', 'Streaming', t),
    ],
    deudas: [
      deuda('debo', 'Mamá', 300000, 'Préstamo para la compu', 100000), deuda('debo', 'Mamá', 45000, 'Recibo de luz'),
      deuda('debo', 'Carlos', 80000, 'Boletos del concierto', 20000), deuda('medeben', 'Sofía', 120000, 'Viaje', 40000),
      deuda('medeben', 'Luis', 35000, 'Cena'),
    ],
  };
  guardar();
}

// ---------- formularios ----------
const $ = s => document.getElementById(s);
let alGuardar, alBorrar;

// campo: [nombre, etiqueta, tipo, valor, opciones]
function abrir(titulo, campos, guardarFn, borrarFn) {
  $('dTitulo').textContent = titulo;
  $('dError').textContent = '';
  $('dCampos').innerHTML = campos.map(([n, etiqueta, tipo, valor, opciones]) => {
    if (tipo === 'select') {
      return `<label>${etiqueta}<select name="${n}">${opciones.map(([v, t]) =>
        `<option value="${esc(v)}" ${v === valor ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select></label>`;
    }
    if (tipo === 'foto') return `<label>${etiqueta}<input name="${n}" type="file" accept="image/*"></label>`;
    const extra = tipo === 'dinero' ? 'type="text" inputmode="decimal"' : `type="${tipo}"`;
    return `<label>${etiqueta}<input name="${n}" ${extra} value="${esc(valor)}"></label>`;
  }).join('');
  alGuardar = guardarFn;
  alBorrar = borrarFn;
  $('dBorrar').style.visibility = borrarFn ? 'visible' : 'hidden';
  $('dialogo').showModal();
}

function exigir(condicion, mensaje) {
  if (!condicion) throw new Error(mensaje);
}
const montoValido = (t, permitirCero = false) => {
  const c = centavos(t || 0);
  exigir(Number.isFinite(c) && (permitirCero ? c >= 0 : c > 0), 'Escribe una cantidad válida.');
  return c;
};
const diaValido = t => {
  const n = Number(t);
  exigir(Number.isInteger(n) && n >= 1 && n <= 31, 'El día debe estar entre 1 y 31.');
  return n;
};
const enPesos = c => c ? (c / 100).toString() : '';

function reemplazar(listaNombre, obj) {
  const l = datos[listaNombre];
  const i = l.findIndex(x => x.id === obj.id);
  i < 0 ? l.push(obj) : l[i] = obj;
}
function borrar(listaNombre, ref) {
  if (listaNombre === 'movimientos') quitarFoto(ref);
  datos[listaNombre] = datos[listaNombre].filter(x => x.id !== ref);
}

function formMovimiento(m, tipo = m?.tipo ?? 'gasto') {
  if (tipo === 'traspaso') return formTraspaso(m);
  if (tipo === 'pago') return formPago(datos.tarjetas.find(t => t.id === m.tarjeta), m);
  const medios = [...opcionesCuenta(), ...datos.tarjetas.map(t => [t.id, `${t.nombre} (crédito)`])];
  abrir(m ? 'Editar movimiento' : 'Nuevo movimiento', [
    ['tipo', 'Tipo', 'select', tipo, [['gasto', 'Gasto'], ['ingreso', 'Ingreso']]],
    ['monto', 'Cantidad', 'dinero', enPesos(m?.monto)],
    ['categoria', 'Categoría', 'select', m?.categoria, CATEGORIAS[tipo].map(c => [c, c])],
    ['nota', 'Descripción (opcional)', 'text', m?.nota ?? ''],
    ['medio', '¿Con qué cuenta o tarjeta?', 'select', m ? m.tarjeta || m.cuenta || '' : datos.cuentas[0]?.id ?? '', medios],
    ['meses', 'Meses sin intereses (1 = de contado)', 'number', m?.meses ?? 1],
    ['fecha', 'Fecha', 'date', m?.fecha ?? hoy()],
    ['foto', m?.foto ? 'Cambiar la foto de la boleta' : 'Foto de la boleta (opcional)', 'foto'],
  ], v => {
    exigir(v.fecha, 'Falta la fecha.');
    const tarjeta = datos.tarjetas.some(t => t.id === v.medio) ? v.medio : '';
    const nuevo = {
      id: m?.id ?? id(), fijo: m?.fijo, periodo: m?.periodo, tipo: v.tipo, monto: montoValido(v.monto), categoria: v.categoria,
      nota: v.nota.trim(), tarjeta, cuenta: tarjeta ? '' : v.medio, fecha: v.fecha,
      meses: v.tipo === 'gasto' && tarjeta ? Math.max(1, Math.round(Number(v.meses) || 1)) : 1,
    };
    nuevo.foto = m?.foto;
    ponerFoto(nuevo, v.foto);
    reemplazar('movimientos', nuevo);
  }, m && (() => borrar('movimientos', m.id)));

  if (m?.foto && fotos.has(m.id)) {
    $('dCampos').insertAdjacentHTML('beforeend', `<img class="boleta" alt="Boleta" src="${URL.createObjectURL(fotos.get(m.id))}">`);
  }

  // Las categorías cambian según sea gasto o ingreso.
  const f = $('formulario');
  f.elements.tipo.onchange = () => {
    f.elements.categoria.innerHTML = CATEGORIAS[f.elements.tipo.value].map(c => `<option>${c}</option>`).join('');
  };
}

function formPago(t, m) {
  if (!t) return;
  abrir(`Pago a ${t.nombre}`, [
    ['monto', 'Cantidad que pagaste', 'dinero', enPesos(m?.monto ?? Math.max(0, saldoTarjeta(t)))],
    ['cuenta', '¿De dónde salió el dinero?', 'select', m ? m.cuenta || '' : datos.cuentas[0]?.id ?? '', opcionesCuenta()],
    ['fecha', 'Fecha', 'date', m?.fecha ?? hoy()],
  ], v => {
    exigir(v.fecha, 'Falta la fecha.');
    reemplazar('movimientos', { id: m?.id ?? id(), tipo: 'pago', monto: montoValido(v.monto), tarjeta: t.id, cuenta: v.cuenta, fecha: v.fecha, categoria: 'Pago', nota: '', meses: 1 });
  }, m && (() => borrar('movimientos', m.id)));
}

function formTarjeta(t) {
  abrir(t ? 'Editar tarjeta' : 'Nueva tarjeta', [
    ['nombre', 'Nombre (no escribas el número)', 'text', t?.nombre ?? ''],
    ['debeA', '¿Mostrarla en Debo? Escribe a quién se le paga (vacío = no)', 'text', t?.debeA ?? ''],
    ['limite', 'Límite de crédito', 'dinero', enPesos(t?.limite)],
    ['inicial', 'Lo que ya debías al empezar', 'dinero', enPesos(t?.inicial)],
    ['corte', 'Día de corte (déjalo vacío si no lo sabes)', 'number', t?.corte || ''],
    ['pago', 'Día límite de pago (vacío si no lo sabes)', 'number', t?.pago || ''],
  ], v => {
    exigir(v.nombre.trim(), 'Ponle un nombre.');
    reemplazar('tarjetas', {
      id: t?.id ?? id(), nombre: v.nombre.trim(), limite: montoValido(v.limite, true),
      inicial: montoValido(v.inicial, true), corte: v.corte ? diaValido(v.corte) : 0, pago: v.pago ? diaValido(v.pago) : 0, debeA: v.debeA.trim(),
    });
  }, t && (() => {
    exigir(!datos.movimientos.some(m => m.tarjeta === t.id) && !datos.fijos.some(f => f.medio === t.id), 'Esta tarjeta tiene movimientos o gastos fijos; cámbialos primero.');
    borrar('tarjetas', t.id);
  }));
}

function formDeuda(d, clase = d?.clase, nombre = '') {
  abrir(d ? 'Editar' : clase === 'debo' ? 'Nueva deuda' : 'Dinero que te deben', [
    ['quien', clase === 'debo' ? '¿A quién le debes?' : '¿Quién te debe?', 'text', d?.quien ?? nombre],
    ['total', 'Cantidad total', 'dinero', enPesos(d?.total)],
    ['nota', clase === 'debo' ? '¿De qué es la deuda?' : '¿De qué te deben?', 'text', d?.nota ?? ''],
    ['fecha', 'Desde cuándo', 'date', d?.fecha ?? hoy()],
  ], v => {
    exigir(v.quien.trim(), 'Falta el nombre.');
    exigir(v.fecha, 'Falta la fecha.');
    const total = montoValido(v.total);
    exigir(!d || total >= pagado(d), 'El total no puede ser menor que lo ya abonado.');
    reemplazar('deudas', { id: d?.id ?? id(), clase, quien: v.quien.trim(), total, nota: v.nota.trim(), fecha: v.fecha, abonos: d?.abonos ?? [] });
  }, d && (() => borrar('deudas', d.id)));
}

function formAbono(d) {
  abrir(`Abono · ${d.quien}`, [
    ['monto', 'Cantidad', 'dinero', ''],
    ['cuenta', d.clase === 'debo' ? '¿De dónde salió?' : '¿A dónde te llegó?', 'select', datos.cuentas[0]?.id ?? '', opcionesCuenta()],
    ['fecha', 'Fecha', 'date', hoy()],
  ], v => {
    const monto = montoValido(v.monto);
    exigir(monto <= pendiente(d), `Solo quedan ${dinero(pendiente(d))}.`);
    d.abonos.push({ monto, cuenta: v.cuenta, fecha: v.fecha || hoy() });
  });
}

function formAjustes() {
  abrir('Ajustes', [
    ['inicial', 'Efectivo que tenías al empezar', 'dinero', enPesos(datos.inicial)],
    ['moneda', 'Moneda', 'select', datos.moneda, [['PEN', 'Sol peruano']]],
  ], v => {
    datos.inicial = montoValido(v.inicial, true);
    datos.moneda = v.moneda;
    guardarAjustes(v);
  });
  extrasAjustes();
  $('dCampos').insertAdjacentHTML('beforeend',
    `<div class="botones"><button type="button" class="secundario" id="exportar">Descargar respaldo</button>
     <label>Restaurar respaldo<input type="file" id="importar" accept=".json"></label></div>`);
  $('exportar').onclick = () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(datos, null, 2)], { type: 'application/json' }));
    a.download = `finanzas-${hoy()}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  };
  $('importar').onchange = async e => {
    try {
      const nuevo = JSON.parse(await e.target.files[0].text());
      exigir(['movimientos', 'tarjetas', 'deudas'].every(k => Array.isArray(nuevo[k])), 'Ese archivo no es un respaldo.');
      if (!confirm('Esto reemplaza todos tus datos actuales. ¿Continuar?')) return;
      datos = migrar(nuevo);
      $('dialogo').close();
      guardar();
    } catch (err) {
      $('dError').textContent = err.message;
    }
  };
}

function formAhorro(a) {
  abrir(a ? 'Editar ahorro' : 'Ahorro', [
    ['tipo', '¿Qué hiciste?', 'select', a?.tipo ?? 'guardar', [['guardar', 'Guardar en ahorros'], ['sacar', 'Sacar de ahorros']]],
    ['moneda', 'Moneda', 'select', a?.moneda ?? 'PEN', [['PEN', 'Soles'], ['USD', 'Dólares']]],
    ['monto', 'Cantidad', 'dinero', enPesos(a?.monto)],
    ['origen', '¿Mueve tus soles disponibles?', 'select', a && !a.soles ? 'aparte' : 'disponible',
      [['disponible', 'Sí, sale de (o vuelve a) mis soles'], ['aparte', 'No, es dinero aparte o que ya tenía']]],
    ['soles', 'Si son dólares: ¿cuántos soles pagaste o recibiste?', 'dinero', a?.moneda === 'USD' ? enPesos(a.soles) : ''],
    ['cuenta', '¿De qué cuenta?', 'select', a ? a.cuenta || '' : datos.cuentas[0]?.id ?? '', opcionesCuenta()],
    ['nota', 'Descripción (opcional)', 'text', a?.nota ?? ''],
    ['fecha', 'Fecha', 'date', a?.fecha ?? hoy()],
  ], v => {
    exigir(v.fecha, 'Falta la fecha.');
    const monto = montoValido(v.monto);
    const soles = v.origen === 'aparte' ? 0 : v.moneda === 'PEN' ? monto : montoValido(v.soles);
    if (v.tipo === 'sacar') {
      const previo = a && a.moneda === v.moneda ? (a.tipo === 'guardar' ? a.monto : -a.monto) : 0;
      exigir(monto <= ahorrado(v.moneda) - previo, 'No tienes tanto ahorrado en esa moneda.');
    }
    reemplazar('ahorros', { id: a?.id ?? id(), tipo: v.tipo, moneda: v.moneda, monto, soles, cuenta: v.cuenta, nota: v.nota.trim(), fecha: v.fecha });
  }, a && (() => borrar('ahorros', a.id)));

  // El campo de soles solo hace falta al mover dólares usando tus soles.
  const f = $('formulario').elements;
  const revisar = () => {
    f.soles.closest('label').hidden = f.moneda.value !== 'USD' || f.origen.value === 'aparte';
    f.cuenta.closest('label').hidden = f.origen.value === 'aparte';
  };
  f.moneda.onchange = f.origen.onchange = revisar;
  revisar();
}

function formMeta(moneda) {
  abrir(moneda === 'PEN' ? 'Meta en soles' : 'Meta en dólares',
    [['meta', '¿Cuánto quieres juntar? (0 = sin meta)', 'dinero', enPesos(datos.metas[moneda])]],
    v => { datos.metas[moneda] = montoValido(v.meta, true); });
}

function formCuenta(x) {
  abrir(x ? 'Editar cuenta' : 'Nueva cuenta de débito', [
    ['nombre', 'Nombre (no escribas el número)', 'text', x?.nombre ?? ''],
    ['saldo', 'Cuánto tiene hoy', 'dinero', x ? (saldoCuenta(x.id) / 100).toString() : ''],
  ], v => {
    exigir(v.nombre.trim(), 'Ponle un nombre.');
    const nuevo = montoValido(v.saldo, true);
    const inicial = x ? x.inicial + nuevo - saldoCuenta(x.id) : nuevo;
    reemplazar('cuentas', { id: x?.id ?? id(), nombre: v.nombre.trim(), inicial });
  }, x && (() => {
    const usada = [...datos.movimientos, ...datos.ahorros, ...datos.deudas.flatMap(d => d.abonos)]
      .some(m => m.cuenta === x.id || m.destino === x.id);
    exigir(!usada && !datos.fijos.some(f => f.medio === x.id), 'Esta cuenta tiene movimientos o gastos fijos; cámbialos primero.');
    borrar('cuentas', x.id);
  }));
}

function formEfectivo() {
  abrir('Efectivo', [['saldo', 'Cuánto efectivo tienes hoy', 'dinero', (saldoCuenta('') / 100).toString()]],
    v => { datos.inicial += montoValido(v.saldo, true) - saldoCuenta(''); });
}

function formTraspaso(m) {
  abrir('Pasar entre cuentas', [
    ['cuenta', 'Desde', 'select', m?.cuenta ?? datos.cuentas[0]?.id ?? '', opcionesCuenta()],
    ['destino', 'Hacia', 'select', m?.destino ?? '', opcionesCuenta()],
    ['monto', 'Cantidad', 'dinero', enPesos(m?.monto)],
    ['fecha', 'Fecha', 'date', m?.fecha ?? hoy()],
  ], v => {
    exigir(v.cuenta !== v.destino, 'Elige dos cuentas distintas.');
    exigir(v.fecha, 'Falta la fecha.');
    reemplazar('movimientos', { id: m?.id ?? id(), tipo: 'traspaso', monto: montoValido(v.monto), cuenta: v.cuenta, destino: v.destino, tarjeta: '', categoria: 'Traspaso', nota: '', meses: 1, fecha: v.fecha });
  }, m && (() => borrar('movimientos', m.id)));
}

function formFijo(f) {
  const medios = [...opcionesCuenta(), ...datos.tarjetas.map(t => [t.id, `${t.nombre} (crédito)`])];
  abrir(f ? 'Editar gasto fijo' : 'Nuevo gasto fijo', [
    ['nombre', '¿Qué pagas?', 'text', f?.nombre ?? ''],
    ['monto', 'Cantidad al mes', 'dinero', enPesos(f?.monto)],
    ['dia', '¿Qué día del mes toca?', 'number', f?.dia ?? ''],
    ['categoria', 'Categoría', 'select', f?.categoria ?? 'Servicios', CATEGORIAS.gasto.map(x => [x, x])],
    ['medio', '¿Con qué lo pagas?', 'select', f ? f.medio : datos.cuentas[0]?.id ?? '', medios],
    ['desde', '¿Desde cuándo lo cuento?', 'select', f && f.desde > mesActual() ? 'luego' : 'ya',
      [['ya', 'Desde este mes (todavía no lo pago)'], ['luego', 'Desde el próximo (este mes ya está pagado)']]],
  ], v => {
    exigir(v.nombre.trim(), 'Ponle un nombre.');
    const [a, m] = mesActual().split('-').map(Number);
    const proximo = m === 12 ? `${a + 1}-01` : `${a}-${String(m + 1).padStart(2, '0')}`;
    const desde = v.desde === 'luego' ? proximo : f && f.desde <= mesActual() ? f.desde : mesActual();
    reemplazar('fijos', { id: f?.id ?? id(), nombre: v.nombre.trim(), monto: montoValido(v.monto), dia: diaValido(v.dia), categoria: v.categoria, medio: v.medio, desde });
  }, f && (() => borrar('fijos', f.id)));
}

function pagarFijo(f) {
  const tarjeta = datos.tarjetas.some(t => t.id === f.medio) ? f.medio : '';
  if (!confirm(`¿Anotar el pago de ${f.nombre} por ${dinero(f.monto)}?`)) return;
  reemplazar('movimientos', { id: id(), fijo: f.id, periodo: mesActual(), tipo: 'gasto', monto: f.monto, categoria: f.categoria,
    nota: f.nombre, tarjeta, cuenta: tarjeta ? '' : f.medio, meses: 1, fecha: hoy() });
  guardar();
}

function formSaldoAhorro(moneda) {
  abrir(moneda === 'PEN' ? 'Ahorro en soles' : 'Ahorro en dólares',
    [['saldo', '¿Cuánto tienes ahorrado hoy?', 'dinero', (ahorrado(moneda) / 100).toString()]],
    v => {
      const cambio = montoValido(v.saldo, true) - ahorrado(moneda);
      if (cambio) reemplazar('ahorros', { id: id(), tipo: cambio > 0 ? 'guardar' : 'sacar', moneda, monto: Math.abs(cambio), soles: 0, cuenta: '', nota: 'Ajuste de saldo', fecha: hoy() });
    });
}

// ---------- eventos ----------
$('vista').addEventListener('input', e => {
  if (e.target.id !== 'buscador') return;
  busqueda = e.target.value;
  $('hallados').innerHTML = busqueda.trim() ? resultados() : '';
  $('delMes').hidden = !!busqueda.trim();
});
$('formulario').addEventListener('submit', e => {
  e.preventDefault();
  try {
    alGuardar(Object.fromEntries(new FormData(e.target)));
    $('dialogo').close();
    guardar();
  } catch (err) {
    $('dError').textContent = err.message;
  }
});
$('dBorrar').onclick = () => {
  if (!confirm('¿Borrar? No se puede deshacer.')) return;
  try {
    alBorrar();
    $('dialogo').close();
    guardar();
  } catch (err) {
    $('dError').textContent = err.message;
  }
};
$('dCancelar').onclick = () => $('dialogo').close();
$('btnAjustes').onclick = () => {
  formAjustes();
  $('dCampos').insertAdjacentHTML('afterbegin', '<button type="button" class="suave ancho" id="irCuenta">☁️ Sincronización y cuenta</button>');
  $('irCuenta').onclick = () => { $('dialogo').close(); abrirCuenta(); };
};
$('btnNuevo').onclick = () => {
  if (tab === 'ahorros') formAhorro();
  else if (tab === 'tarjetas') formTarjeta();
  else if (tab === 'debo' || tab === 'medeben') formDeuda(null, tab);
  else formMovimiento();
};
document.querySelector('nav').onclick = e => {
  const b = e.target.closest('[data-tab]');
  if (b) { tab = b.dataset.tab; pintar(); scrollTo(0, 0); }
};
$('vista').onclick = e => {
  const b = e.target.closest('[data-accion]');
  if (!b) return;
  const { accion, id: ref, n } = b.dataset;
  if (EXTRAS[accion]) return EXTRAS[accion](ref);
  const buscar = l => datos[l].find(x => x.id === ref);
  ({
    abrir: () => {
      const abierto = b.parentElement.classList.toggle('abierto');
      b.setAttribute('aria-expanded', abierto);
      abierto ? abiertos.add(ref) : abiertos.delete(ref);
    },
    movimiento: () => formMovimiento(buscar('movimientos')),
    tarjeta: () => formTarjeta(buscar('tarjetas')),
    pagar: () => formPago(buscar('tarjetas')),
    deuda: () => formDeuda(buscar('deudas')),
    otraDeuda: () => formDeuda(null, tab, ref),
    abonar: () => formAbono(buscar('deudas')),
    quitarAbono: () => { if (confirm('¿Quitar este abono?')) { buscar('deudas').abonos.splice(n, 1); guardar(); } },
    ir: () => { tab = ref; pintar(); scrollTo(0, 0); },
    filtro: () => { filtro = ref; pintar(); },
    ahorro: () => formAhorro(buscar('ahorros')),
    cuenta: () => ref ? formCuenta(buscar('cuentas')) : formEfectivo(),
    nuevaCuenta: () => formCuenta(),
    traspaso: () => formTraspaso(),
    meta: () => formMeta(ref),
    saldoAhorro: () => formSaldoAhorro(ref),
    fijo: () => formFijo(buscar('fijos')),
    nuevoFijo: () => formFijo(),
    pagarFijo: () => pagarFijo(buscar('fijos')),
    apartar: () => { datos.apartarDeudas = !datos.apartarDeudas; guardar(); },
    ejemplo: () => { tabPintada = null; cargarEjemplo(); },
    borrarEjemplo: () => {
      if (!confirm('¿Borrar los datos de ejemplo? También se borrará lo que hayas agregado encima.')) return;
      datos = vacios();
      guardar();
    },
    mes: () => {
      const d = new Date(mes + '-15T12:00');
      d.setMonth(d.getMonth() + Number(ref));
      mes = d.toISOString().slice(0, 7);
      pintar();
    },
  })[accion]();
};

pintar();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');
navigator.storage?.persist?.(); // pide que el sistema no borre los datos
programarSync(500);
