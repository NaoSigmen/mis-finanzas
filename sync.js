'use strict';
// Sincronización entre dispositivos con Firebase (API web, sin librerías: la app sigue abriendo sin internet).
// El teléfono o el Mac guardan siempre primero en local; cuando hay conexión, se combinan los cambios.

// Estos datos solo identifican el proyecto; quien protege la información son las reglas de la base de datos.
const FB = { clave: 'AIzaSyAhuwdImuzHpjzxsV0HyQ3hp2DhwJLWAV0', proyecto: 'mis-finanzas-7dc35' };
const SESION = 'misFinanzas.sesion';
const LISTAS = ['movimientos', 'cuentas', 'tarjetas', 'deudas', 'fijos', 'ahorros', 'objetivos'];
const AJUSTES = ['moneda', 'inicial', 'metas', 'apartarDeudas', 'presupuestos', 'categorias', 'rapidos', 'tema', 'colorApp', 'lugarAhorro'];

let estadoSync = '';
let sincronizando = false;
let repetir = false;
let reloj;

const sesion = () => JSON.parse(localStorage.getItem(SESION) || 'null');
const igual = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

// Anota la hora de cada cosa que cambió o se borró, para saber cuál versión es la más nueva.
function estampar(antes, ahora, porDefecto, hora = Date.now()) {
  ahora.marcas ??= {};
  ahora.borrados ??= {};
  if (antes.ejemplo || ahora.ejemplo) return ahora;
  for (const l of LISTAS) {
    const viejos = new Map((antes[l] ?? []).map(x => [x.id, x]));
    for (const x of ahora[l] ?? []) {
      if (!igual(viejos.get(x.id), x)) {
        ahora.marcas[`${l}/${x.id}`] = hora;
        delete ahora.borrados[`${l}/${x.id}`];
      }
      viejos.delete(x.id);
    }
    for (const ref of viejos.keys()) ahora.borrados[`${l}/${ref}`] = hora;
  }
  for (const k of AJUSTES) {
    const previo = k in antes ? antes[k] : porDefecto[k];
    if (!igual(previo, ahora[k])) ahora.marcas[`ajuste/${k}`] = hora;
  }
  return ahora;
}

// Combina lo de este equipo con lo de la nube: gana lo último que se cambió en cada cosa.
function combinar(local, remoto) {
  const lm = local.marcas ?? {}, rm = remoto.marcas ?? {};
  const borrados = { ...(local.borrados ?? {}) };
  for (const [k, h] of Object.entries(remoto.borrados ?? {})) borrados[k] = Math.max(h, borrados[k] ?? 0);
  const marcas = { ...lm };
  for (const [k, h] of Object.entries(rm)) marcas[k] = Math.max(h, marcas[k] ?? 0);
  const res = { ...local, marcas, borrados };
  for (const l of LISTAS) {
    const porId = new Map((local[l] ?? []).map(x => [x.id, x]));
    for (const x of remoto[l] ?? []) {
      if (!porId.has(x.id) || (rm[`${l}/${x.id}`] ?? 0) > (lm[`${l}/${x.id}`] ?? 0)) porId.set(x.id, x);
    }
    res[l] = [...porId.values()].filter(x => {
      const borrado = borrados[`${l}/${x.id}`];
      return !borrado || borrado < (marcas[`${l}/${x.id}`] ?? 0);
    });
  }
  for (const k of AJUSTES) {
    if ((rm[`ajuste/${k}`] ?? 0) > (lm[`ajuste/${k}`] ?? 0)) res[k] = remoto[k];
  }
  return res;
}

// ---------- cuenta ----------
async function pedir(url, opciones) {
  const r = await fetch(url, { ...opciones, cache: 'no-store' });
  const cuerpo = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(cuerpo.error?.message ?? `Error ${r.status}`), { codigo: r.status });
  return cuerpo;
}
const cuentaApi = (accion, datosPeticion) => pedir(`https://identitytoolkit.googleapis.com/v1/accounts:${accion}?key=${FB.clave}`,
  { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(datosPeticion) });

const MENSAJES = {
  EMAIL_EXISTS: 'Ese correo ya tiene cuenta: toca Entrar.',
  INVALID_LOGIN_CREDENTIALS: 'Correo o contraseña incorrectos.',
  INVALID_EMAIL: 'Ese correo no es válido.',
  MISSING_PASSWORD: 'Falta la contraseña.',
  ADMIN_ONLY_OPERATION: 'Ya no se pueden crear cuentas nuevas. Toca Entrar.',
  TOO_MANY_ATTEMPTS_TRY_LATER: 'Demasiados intentos. Espera un momento.',
};
const explicar = e => MENSAJES[e.message.split(' ')[0]] ?? (e.message.startsWith('WEAK_PASSWORD') ? 'La contraseña necesita al menos 6 caracteres.'
  : navigator.onLine ? e.message : 'No hay internet.');

async function token() {
  const s = sesion();
  if (s.vence > Date.now() + 60000) return s.token;
  const r = await pedir(`https://securetoken.googleapis.com/v1/token?key=${FB.clave}`,
    { method: 'POST', body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: s.renovar }) });
  localStorage.setItem(SESION, JSON.stringify({ ...s, token: r.id_token, renovar: r.refresh_token, vence: Date.now() + r.expires_in * 1000 }));
  return r.id_token;
}

// ---------- sincronizar ----------
function avisar(texto) {
  estadoSync = texto;
  const el = document.getElementById('estadoSync');
  if (el) el.textContent = texto;
}

function programarSync(espera = 1500) {
  clearTimeout(reloj);
  reloj = setTimeout(sincronizar, espera);
}

async function sincronizar() {
  if (!sesion() || datos.ejemplo) return;
  if (!navigator.onLine) return avisar('Sin internet: tus cambios se subirán después.');
  if (sincronizando) { repetir = true; return; }
  // Con un formulario abierto no se tocan los datos; se intenta después.
  if (document.getElementById('dialogo').open) return programarSync(5000);
  sincronizando = true;
  try {
    const s = sesion();
    const url = `https://firestore.googleapis.com/v1/projects/${FB.proyecto}/databases/(default)/documents/usuarios/${s.uid}/datos/estado`;
    const cabeceras = { Authorization: `Bearer ${await token()}`, 'Content-Type': 'application/json' };
    let doc = null;
    try {
      doc = await pedir(url, { headers: cabeceras });
    } catch (e) {
      if (e.codigo !== 404) throw e;
    }
    if (document.getElementById('dialogo').open) { programarSync(5000); return; }
    const remoto = doc ? JSON.parse(doc.fields.json.stringValue) : {};
    const unido = combinar(datos, remoto);
    if (!igual(unido, datos)) {
      datos = unido;
      localStorage.setItem(CLAVE, JSON.stringify(datos));
      pintar();
    }
    if (!doc || !igual(unido, remoto)) {
      // Solo se escribe si nadie cambió la nube mientras tanto; si no, se vuelve a combinar.
      const condicion = doc ? `currentDocument.updateTime=${encodeURIComponent(doc.updateTime)}` : 'currentDocument.exists=false';
      try {
        await pedir(`${url}?${condicion}`, { method: 'PATCH', headers: cabeceras, body: JSON.stringify({ fields: { json: { stringValue: JSON.stringify(unido) } } }) });
      } catch (e) {
        if (!/FAILED_PRECONDITION|ALREADY_EXISTS|does not match|already exists/i.test(e.message) && e.codigo !== 409) throw e;
        repetir = true;
      }
    }
    avisar(`Sincronizado a las ${new Date().toLocaleTimeString('es-PE', { hour: '2-digit', minute: '2-digit' })}`);
  } catch (e) {
    avisar(`No se pudo sincronizar: ${explicar(e)}`);
  } finally {
    sincronizando = false;
    if (repetir) { repetir = false; programarSync(); }
  }
}

// ---------- pantalla de la cuenta ----------
function abrirCuenta() {
  let d = document.getElementById('dCuenta');
  if (!d) {
    d = document.body.appendChild(document.createElement('dialog'));
    d.id = 'dCuenta';
  }
  const s = sesion();
  d.innerHTML = s
    ? `<h2>Tu cuenta</h2><p>${esc(s.correo)}</p><p class="etiqueta" id="estadoSync">${esc(estadoSync)}</p>
       <div class="botones"><button id="cAhora">Sincronizar ahora</button><button class="suave" id="cSalir">Cerrar sesión</button><button class="suave" id="cCerrar">Listo</button></div>`
    : `<h2>Sincronizar mis dispositivos</h2>
       <form id="cForm"><label>Correo<input name="correo" type="email" autocomplete="username" required></label>
       <label>Contraseña (mínimo 6 caracteres)<input name="clave" type="password" autocomplete="current-password" required minlength="6"></label>
       <p id="cError" class="mal" role="alert"></p>
       <div class="botones"><button value="signInWithPassword">Entrar</button><button value="signUp" class="suave">Crear cuenta</button>
       <button type="button" class="suave" id="cOlvide">Olvidé mi contraseña</button><button type="button" class="suave" id="cCerrar">Cancelar</button></div></form>`;
  d.querySelector('#cCerrar').onclick = () => d.close();
  if (s) {
    d.querySelector('#cAhora').onclick = () => { d.close(); sincronizar().then(abrirCuenta); };
    d.querySelector('#cSalir').onclick = () => {
      if (!confirm('Tus datos se quedan en este equipo, pero dejarán de sincronizarse. ¿Cerrar sesión?')) return;
      localStorage.removeItem(SESION);
      d.close();
      pintar();
    };
  } else {
    const f = d.querySelector('#cForm');
    const error = d.querySelector('#cError');
    f.onsubmit = async e => {
      e.preventDefault();
      error.textContent = 'Un momento…';
      try {
        const r = await cuentaApi(e.submitter?.value ?? 'signInWithPassword',
          { email: f.elements.correo.value.trim(), password: f.elements.clave.value, returnSecureToken: true });
        localStorage.setItem(SESION, JSON.stringify({ uid: r.localId, correo: r.email, token: r.idToken, renovar: r.refreshToken, vence: Date.now() + r.expiresIn * 1000 }));
        d.close();
        pintar();
        sincronizar();
      } catch (err) {
        error.textContent = explicar(err);
      }
    };
    d.querySelector('#cOlvide').onclick = async () => {
      try {
        await cuentaApi('sendOobCode', { requestType: 'PASSWORD_RESET', email: f.elements.correo.value.trim() });
        error.textContent = 'Te mandé un correo para cambiar la contraseña.';
      } catch (err) {
        error.textContent = explicar(err);
      }
    };
  }
  if (!d.open) d.showModal();
}

const avisoCuenta = () => sesion() || datos.ejemplo ? ''
  : '<button class="suave ancho" data-accion="cuentaNube">☁️ Sincronizar mi iPhone y mi Mac</button>';

addEventListener('online', () => programarSync(500));
document.addEventListener('visibilitychange', () => { if (!document.hidden) programarSync(300); });
setInterval(() => { if (!document.hidden) sincronizar(); }, 30000);
