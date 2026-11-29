// E&D Global · Operaciones — app web (PWA) sobre Firebase
// Este archivo contiene toda la lógica de la aplicación.
import { initializeApp } from 'https://www.gstatic.com/firebasejs/11.0.2/firebase-app.js';
import { getAuth, GoogleAuthProvider, signInWithPopup, signInWithRedirect, getRedirectResult, onAuthStateChanged, signOut } from 'https://www.gstatic.com/firebasejs/11.0.2/firebase-auth.js';
import { initializeFirestore, persistentLocalCache, persistentMultipleTabManager, collection, doc, setDoc, getDoc, deleteDoc, onSnapshot, writeBatch } from 'https://www.gstatic.com/firebasejs/11.0.2/firebase-firestore.js';
import { firebaseConfig } from './firebase-config.js';

const fbApp = initializeApp(firebaseConfig);
const auth = getAuth(fbApp);
const FS = initializeFirestore(fbApp, { localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }) });
const VERSION = '1.1.0';
let ROLE = null, ME = null;
const ROLES = { admin: 'Administrador', ventas: 'Ventas / oficina', taller: 'Taller', despachos: 'Despachos' };
const can = (...r) => r.includes(ROLE);

// Adaptador: misma interfaz que usaba la versión anterior
const firestoreDb = {
  collection: name => ({
    doc: id => ({
      set: data => setDoc(doc(FS, name, id), data),
      delete: () => deleteDoc(doc(FS, name, id))
    }),
    onSnapshot: (next, err) => onSnapshot(collection(FS, name), { includeMetadataChanges: true },
      snap => next({ docs: snap.docs.map(d => ({ id: d.id, data: () => d.data() })), metadata: snap.metadata }), err)
  })
};


// ---------- Estado ----------
const COLS=['terceros','cuentas','solicitudes','ots','envios'];
const S={terceros:[],cuentas:[],solicitudes:[],ots:[],envios:[]};
let db=null, dl=null, canWrite=true, tab='resumen', cuentasSeg='cobrar', otFiltro='activas', envFiltro='pendientes', solFiltro='abiertas', bannerMsg='';
const SOL_EST=['Nueva','En proceso','Lista','Entregada','Cancelada'];
const ETAPAS=['Recibida','Corte','Soldadura','Pintura','Calidad','Lista','Entregada'];
const RECUR={unica:'Única vez',semanal:'Semanal',quincenal:'Quincenal',mensual:'Mensual'};
// ---------- Utilidades ----------
const $=s=>document.querySelector(s);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fmt=n=>'$'+Math.round(Number(n)||0).toLocaleString('es-CO');
const num=v=>{const n=parseFloat(String(v).replace(/[^0-9.\-]/g,''));return isNaN(n)?0:n};
const uid=()=>Date.now().toString(36)+Math.random().toString(36).slice(2,7);
const hoy=()=>{const d=new Date();d.setMinutes(d.getMinutes()-d.getTimezoneOffset());return d.toISOString().slice(0,10)};
const fdate=s=>{if(!s)return '—';const [y,m,d]=s.slice(0,10).split('-');return `${d}/${m}/${y}`};
const dias=s=>Math.round((new Date(s+'T00:00:00')-new Date(hoy()+'T00:00:00'))/864e5);
const ter=id=>S.terceros.find(t=>t.id===id)||{nombre:'(sin contacto)'};
const sol=id=>S.solicitudes.find(s=>s.id===id);
const lineDesc=l=>l.desc||l.nombre||'Material';
const pad=n=>String(n).padStart(4,'0');
const nextNum=col=>Math.max(0,...S[col].map(x=>x.num||0))+1;
function toast(m){const t=document.createElement('div');t.className='toast';t.textContent=m;document.body.appendChild(t);setTimeout(()=>t.remove(),2600)}
function waLink(text,phone){const p=String(phone||'').replace(/\D/g,'');const full=p?(p.length===10?'57'+p:p):'';return 'https://wa.me/'+full+'?text='+encodeURIComponent(text)}
async function copy(text){try{await navigator.clipboard.writeText(text);toast('Copiado')}catch(e){toast('No se pudo copiar')}}

// ---------- Base de datos ----------
async function save(col,obj){
  if(!db){toast('Sin conexión a la base de datos');return false}
  if(!canWrite){toast('Solo lectura: no puedes guardar');return false}
  const {id,...rest}=obj;
  try{await db.collection(col).doc(id).set(JSON.parse(JSON.stringify(rest)));return true}
  catch(e){
    if(e.code==='unavailable'){try{await new Promise(r=>setTimeout(r,800+Math.random()*700));await db.collection(col).doc(id).set(rest);return true}catch(e2){}}
    if(e.code==='permission-denied'){toast('Tu rol no permite modificar esta información')}
    else if(e.code==='resource-exhausted')toast('Límite de uso alcanzado. Intenta más tarde.');
    else toast('No se guardó. Intenta de nuevo.');
    return false}
}
async function del(col,id){if(!db||!canWrite)return;try{await db.collection(col).doc(id).delete()}catch(e){toast('No se pudo eliminar')}}
function upsertLocal(col,obj){const i=S[col].findIndex(x=>x.id===obj.id);if(i>=0)S[col][i]=obj;else S[col].push(obj)}

// ---------- Lógica de cuentas ----------
const pagado=c=>(c.abonos||[]).reduce((a,b)=>a+num(b.monto),0);
const saldo=c=>Math.max(0,num(c.monto)-pagado(c));
function estadoCuenta(c){if(saldo(c)<=0)return 'pagada';if(c.vence&&c.vence<hoy())return 'vencida';if(c.vence&&dias(c.vence)<=7)return 'proxima';return 'pendiente'}
const badgeCuenta={pagada:'<span class="badge b-ok">Pagada</span>',vencida:'<span class="badge b-bad">Vencida</span>',proxima:'<span class="badge b-warn">Vence pronto</span>',pendiente:'<span class="badge b-blue">Pendiente</span>'};
function sumaFecha(s,rec){const d=new Date((s||hoy())+'T00:00:00');if(rec==='semanal')d.setDate(d.getDate()+7);else if(rec==='quincenal')d.setDate(d.getDate()+15);else if(rec==='mensual')d.setMonth(d.getMonth()+1);return d.toISOString().slice(0,10)}

// ---------- Lógica OT ----------
function costosOT(o){
  const mats=(o.materiales||[]).reduce((a,l)=>a+num(l.cant)*num(l.costoU),0);
  const mo=num(o.horas)*num(o.tarifa);const otros=num(o.otros);const total=mats+mo+otros;
  const precio=num(o.precio);const margen=precio?precio-total:0;
  return {mats,mo,otros,total,precio,margen,pct:precio?margen/precio*100:0}}
const badgeEtapa=e=>{const m={Recibida:'b-mut',Corte:'b-blue',Soldadura:'b-acc',Pintura:'b-blue',Calidad:'b-warn',Lista:'b-ok',Entregada:'b-ok'};return `<span class="badge ${m[e]||'b-mut'}">${esc(e)}</span>`};
const badgePrio=p=>p==='Urgente'?'<span class="badge b-bad">Urgente</span>':p==='Alta'?'<span class="badge b-warn">Alta</span>':'';

// ---------- Navegación ----------
const ICONS={
 resumen:'<svg viewBox="0 0 24 24"><rect x="3" y="3" width="7" height="9" rx="1.5"/><rect x="14" y="3" width="7" height="5" rx="1.5"/><rect x="14" y="12" width="7" height="9" rx="1.5"/><rect x="3" y="16" width="7" height="5" rx="1.5"/></svg>',
 cuentas:'<svg viewBox="0 0 24 24"><rect x="2.5" y="5" width="19" height="14" rx="2"/><path d="M2.5 10h19M6.5 15h4"/></svg>',
 taller:'<svg viewBox="0 0 24 24"><path d="M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18l3 3 6.3-6.3a4 4 0 0 0 5.4-5.4l-2.6 2.6-2.4-.6-.6-2.4z"/></svg>',
 envios:'<svg viewBox="0 0 24 24"><path d="M2 7h11v9H2zM13 10h4l4 3v3h-8z"/><circle cx="6" cy="18" r="2"/><circle cx="17" cy="18" r="2"/></svg>',
 informes:'<svg viewBox="0 0 24 24"><path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/></svg>',
 solicitudes:'<svg viewBox="0 0 24 24"><path d="M9 3h6l1 2h3v16H5V5h3z"/><path d="M9 11h6M9 15h4"/></svg>'};
const TABS=[['resumen','Resumen'],['solicitudes','Solicitudes'],['taller','Taller'],['envios','Envíos'],['cuentas','Cuentas'],['informes','Informes']];
const visibleTabs=()=>TABS.filter(([k])=>(k!=='cuentas'||ROLE==='admin')&&(k!=='informes'||ROLE==='admin'||ROLE==='ventas'));
function renderNav(){$('#nav').innerHTML=visibleTabs().map(([k,l])=>`<button class="${tab===k?'on':''}" data-tab="${k}">${ICONS[k]}${l}</button>`).join('');
 document.querySelectorAll('#nav button').forEach(b=>b.onclick=()=>{tab=b.dataset.tab;if(location.hash)history.replaceState(null,'',location.pathname+location.search);render();window.scrollTo(0,0)})}

function render(){
  renderNav();
  const h=location.hash.slice(1);
  let html=bannerMsg?`<div class="banner">${esc(bannerMsg)}</div>`:'';
  if(h.startsWith('firma-')){const e=S.envios.find(x=>x.id===h.slice(6));if(e){openFirma(e.id);history.replaceState(null,'',location.pathname+location.search)}}
  if(!visibleTabs().some(([k])=>k===tab))tab='resumen';
  html+=({resumen:vResumen,cuentas:vCuentas,taller:vTaller,envios:vEnvios,solicitudes:vSolicitudes,informes:vInformes}[tab]||vResumen)();
  $('#app').innerHTML=html;bind();
}

// ---------- Vista: Resumen ----------
function vResumen(){
  const cob=S.cuentas.filter(c=>c.tipo==='cobrar'&&saldo(c)>0), pag=S.cuentas.filter(c=>c.tipo==='pagar'&&saldo(c)>0);
  const tc=cob.reduce((a,c)=>a+saldo(c),0), tv=cob.filter(c=>estadoCuenta(c)==='vencida').reduce((a,c)=>a+saldo(c),0), tp=pag.reduce((a,c)=>a+saldo(c),0);
  const otsAct=S.ots.filter(o=>o.estado!=='Entregada'), envPend=S.envios.filter(e=>e.estado!=='Entregado');
  const solAb=S.solicitudes.filter(s=>!['Entregada','Cancelada'].includes(s.estado)), sinFac=S.solicitudes.filter(s=>s.estado!=='Cancelada'&&!s.factura);
  const solProx=solAb.slice().sort((a,b)=>(a.requerida||'9').localeCompare(b.requerida||'9')).slice(0,6);
  const prox=[...cob,...pag].filter(c=>c.vence&&dias(c.vence)<=7).sort((a,b)=>a.vence.localeCompare(b.vence)).slice(0,8);
  const urg=otsAct.slice().sort((a,b)=>(a.entrega||'9').localeCompare(b.entrega||'9')).slice(0,6);
  return `<h2>Resumen</h2>
  <div class="kpis">
   ${ROLE==='admin'?`<div class="kpi org"><div class="l">Por cobrar</div><div class="v">${fmt(tc)}</div></div>
   <div class="kpi red"><div class="l">Cartera vencida</div><div class="v">${fmt(tv)}</div></div>
   <div class="kpi"><div class="l">Por pagar</div><div class="v">${fmt(tp)}</div></div>`:''}
   <div class="kpi grn"><div class="l">OTs activas · Envíos sin firma</div><div class="v">${otsAct.length} · ${envPend.length}</div></div>
   <div class="kpi"><div class="l">Solicitudes abiertas</div><div class="v">${solAb.length}</div></div>
   <div class="kpi ${sinFac.length?'red':''}"><div class="l">Solicitudes sin factura</div><div class="v">${sinFac.length}</div></div>
  </div>
  <h3>Solicitudes: próximas fechas</h3>
  ${solProx.length?`<div class="card list-mini">${solProx.map(s=>`<div><span><b>SOL-${pad(s.num)}</b> ${esc(ter(s.cliente).nombre)} ${s.factura?'':'<span class="badge b-warn">Sin factura</span>'}</span><span>${esc(s.estado)} <span class="muted">${fdate(s.requerida)}</span></span></div>`).join('')}</div>`:'<div class="empty">No hay solicitudes abiertas.</div>'}
  ${ROLE!=='admin'?'':`<h3>Vencidos y próximos 7 días</h3>`}
  ${ROLE!=='admin'?'':prox.length?`<div class="card list-mini">${prox.map(c=>`<div><span>${c.tipo==='cobrar'?'↘ Cobrar':'↗ Pagar'} · <b>${esc(ter(c.tercero).nombre)}</b> <span class="muted">${fdate(c.vence)}</span></span><span>${fmt(saldo(c))} ${estadoCuenta(c)==='vencida'?'⚠️':''}</span></div>`).join('')}</div>`:'<div class="empty">Nada vence esta semana.</div>'}
  <h3>Taller: próximas entregas</h3>
  ${urg.length?`<div class="card list-mini">${urg.map(o=>`<div><span><b>OT-${pad(o.num)}</b> ${esc(ter(o.cliente).nombre)} ${badgePrio(o.prioridad)}</span><span>${badgeEtapa(o.estado)} <span class="muted">${fdate(o.entrega)}</span></span></div>`).join('')}</div>`:'<div class="empty">No hay órdenes activas.</div>'}
`;
}

// ---------- Vista: Cuentas ----------
function vCuentas(){
  let h=`<h2>Cuentas <button class="btn pri" data-act="${cuentasSeg==='contactos'?'nuevoTercero':'nuevaCuenta'}">+ ${cuentasSeg==='contactos'?'Contacto':'Nueva'}</button></h2>
  <div class="seg">${[['cobrar','Por cobrar'],['pagar','Por pagar'],['contactos','Contactos']].map(([k,l])=>`<button class="${cuentasSeg===k?'on':''}" data-seg="${k}">${l}</button>`).join('')}</div>`;
  if(cuentasSeg==='contactos'){
    const list=S.terceros.slice().sort((a,b)=>a.nombre.localeCompare(b.nombre));
    if(!list.length)return h+'<div class="empty">Registra tus clientes y proveedores.</div>';
    return h+list.map(t=>{const dc=S.cuentas.filter(c=>c.tercero===t.id&&c.tipo==='cobrar').reduce((a,c)=>a+saldo(c),0),dp=S.cuentas.filter(c=>c.tercero===t.id&&c.tipo==='pagar').reduce((a,c)=>a+saldo(c),0);
      return `<div class="card"><div class="top"><div><div class="t">${esc(t.nombre)}</div><div class="s">${t.tipo==='proveedor'?'Proveedor':t.tipo==='ambos'?'Cliente y proveedor':'Cliente'}${t.nit?' · NIT '+esc(t.nit):''}${t.tel?' · '+esc(t.tel):''}</div>${t.grande?'<span class="badge b-acc" style="margin-top:6px">Gran cliente</span>':''}</div>
      <div class="amt">${dc?`<div style="color:var(--acc)">${fmt(dc)}</div>`:''}${dp?`<div style="font-size:15px;color:var(--mut)">debe: ${fmt(dp)}</div>`:''}</div></div>
      <div class="acts"><button class="btn" data-act="editTercero" data-id="${t.id}">Editar</button><button class="btn" data-act="estadoCuenta" data-id="${t.id}">Estado de cuenta</button></div></div>`}).join('');
  }
  const list=S.cuentas.filter(c=>c.tipo===cuentasSeg).sort((a,b)=>{const pa=saldo(a)<=0,pb=saldo(b)<=0;if(pa!==pb)return pa?1:-1;return (a.vence||'9').localeCompare(b.vence||'9')});
  const pend=list.filter(c=>saldo(c)>0), pag=list.filter(c=>saldo(c)<=0).slice(-15).reverse();
  if(!list.length)return h+`<div class="empty">${cuentasSeg==='cobrar'?'Sin cuentas por cobrar. Registra lo que te deben tus clientes.':'Sin cuentas por pagar. Registra lo que debes a proveedores.'}</div>`;
  return h+pend.map(cardCuenta).join('')+(pag.length?`<h3>Pagadas recientemente</h3>`+pag.map(cardCuenta).join(''):'');
}
function cardCuenta(c){
  const t=ter(c.tercero),st=estadoCuenta(c),pct=Math.min(100,pagado(c)/Math.max(1,num(c.monto))*100);
  const d=c.vence?dias(c.vence):null;const when=c.vence?(d<0?`Venció hace ${-d} d`:d===0?'Vence hoy':`Vence en ${d} d`):'Sin fecha';
  return `<div class="card"><div class="top"><div><div class="t">${esc(t.nombre)}</div><div class="s">${esc(c.concepto||'')}${c.doc?' · '+esc(c.doc):''}</div>
  <div class="s">${fdate(c.vence)} · ${when}${c.recur&&c.recur!=='unica'?' · 🔁 '+RECUR[c.recur]:''}</div></div>
  <div class="amt">${fmt(saldo(c))}<div style="margin-top:3px">${badgeCuenta[st]}</div></div></div>
  ${pagado(c)>0?`<div class="prog"><i style="width:${pct}%"></i></div><div class="muted" style="margin-top:4px">Abonado ${fmt(pagado(c))} de ${fmt(c.monto)}</div>`:''}
  <div class="acts">${st!=='pagada'?`<button class="btn pri" data-act="abonar" data-id="${c.id}">${c.tipo==='cobrar'?'Registrar abono':'Registrar pago'}</button>`:''}
  ${c.tipo==='cobrar'&&st!=='pagada'?`<a class="btn wa" target="_blank" rel="noopener" href="${waLink(recordatorio(c),t.tel)}">Recordar</a>`:''}
  <button class="btn" data-act="editCuenta" data-id="${c.id}">Editar</button></div></div>`}
function recordatorio(c){const t=ter(c.tercero);return `Hola ${t.nombre}, le saludamos de E&D Global. Le recordamos el saldo pendiente de ${fmt(saldo(c))} por concepto de ${c.concepto||'su compra'}${c.doc?' ('+c.doc+')':''}, con vencimiento ${fdate(c.vence)}. Quedamos atentos a su pago. ¡Gracias!`}

// ---------- Vista: Taller ----------
function vTaller(){
  const filtros=[['activas','Activas'],...ETAPAS.map(e=>[e,e])];
  let list=S.ots.filter(o=>otFiltro==='activas'?o.estado!=='Entregada':o.estado===otFiltro);
  const prioN={Urgente:0,Alta:1,Normal:2};
  list.sort((a,b)=>(prioN[a.prioridad]??2)-(prioN[b.prioridad]??2)||(a.entrega||'9').localeCompare(b.entrega||'9'));
  if(otFiltro==='Entregada')list.reverse();
  return `<h2>Órdenes de trabajo <button class="btn pri" data-act="nuevaOT">+ Nueva OT</button></h2>
  <div class="chips">${filtros.map(([k,l])=>`<button class="${otFiltro===k?'on':''}" data-otf="${k}">${l} ${k==='activas'?S.ots.filter(o=>o.estado!=='Entregada').length:S.ots.filter(o=>o.estado===k).length}</button>`).join('')}</div>
  ${list.length?list.map(o=>{const c=costosOT(o);const d=o.entrega?dias(o.entrega):null;
   return `<div class="card"><div class="top"><div><div class="t">OT-${pad(o.num)} · ${esc(ter(o.cliente).nombre)}</div><div class="s">${esc(o.trabajo||'')}</div>
   <div class="s">Entrega ${fdate(o.entrega)}${d!==null&&o.estado!=='Entregada'?(d<0?` · <b style="color:var(--bad)">atrasada ${-d} d</b>`:d<=2?` · <b style="color:var(--warn)">en ${d} d</b>`:''):''}${o.resp?' · 👷 '+esc(o.resp):''}</div></div>
   <div style="text-align:right">${badgeEtapa(o.estado)}<div style="margin-top:4px">${badgePrio(o.prioridad)}</div></div></div>
   <div class="row" style="margin-top:8px;justify-content:space-between"><span class="muted">Costo prod. <b style="color:var(--ink)">${fmt(c.total)}</b>${c.precio?` · Margen <b style="color:${c.margen>=0?'var(--ok)':'var(--bad)'}">${c.pct.toFixed(0)}%</b>`:''}</span>${o.sol&&sol(o.sol)?`<span class="badge b-blue">SOL-${pad(sol(o.sol).num)}</span>`:''}</div>
   <div class="acts"><select data-etapa="${o.id}" style="width:auto;padding:6px 8px;font-size:13px">${ETAPAS.map(e=>`<option ${o.estado===e?'selected':''}>${e}</option>`).join('')}</select>
   <a class="btn wa" target="_blank" rel="noopener" href="${waLink(textoOT(o))}">Enviar al grupo</a>
   <button class="btn" data-act="comanda" data-id="${o.id}">Comanda</button>
   <button class="btn" data-act="editOT" data-id="${o.id}">Abrir</button></div></div>`}).join(''):'<div class="empty">No hay órdenes en este estado.</div>'}`;
}
function textoOT(o){
  const mats=(o.materiales||[]).map(l=>`• ${lineDesc(l)}: ${l.cant} ${l.und||''}`).join('\n');const so=o.sol?sol(o.sol):null;
  return `*ORDEN DE TRABAJO OT-${pad(o.num)}*\n${so?'Solicitud: SOL-'+pad(so.num)+(so.factura?' · Factura '+so.factura:'')+'\n':''}${o.prioridad&&o.prioridad!=='Normal'?'⚠️ PRIORIDAD: '+o.prioridad.toUpperCase()+'\n':''}Cliente: ${ter(o.cliente).nombre}\nEntrega: ${fdate(o.entrega)}\nResponsable: ${o.resp||'Por asignar'}\nEstado: ${o.estado}\n\n*Trabajo:* ${o.trabajo||''}\n${o.specs?'*Especificaciones:* '+o.specs+'\n':''}${mats?'\n*Materiales:*\n'+mats+'\n':''}`}

// ---------- Vista: Envíos ----------
function vEnvios(){
  let list=S.envios.filter(e=>envFiltro==='pendientes'?e.estado!=='Entregado':e.estado==='Entregado').sort((a,b)=>(b.num||0)-(a.num||0));
  return `<h2>Órdenes de envío <button class="btn pri" data-act="nuevoEnvio">+ Nuevo envío</button></h2>
  <div class="seg">${[['pendientes','Por entregar'],['entregados','Entregados']].map(([k,l])=>`<button class="${envFiltro===k?'on':''}" data-envf="${k}">${l}</button>`).join('')}</div>
  ${list.length?list.map(e=>{const t=ter(e.cliente);return `<div class="card"><div class="top"><div><div class="t">ENV-${pad(e.num)} · ${esc(t.nombre)}</div>
  <div class="s">${esc(e.dir||'')}</div><div class="s">Despacho ${fdate(e.fecha)}${e.conductor?' · 🚚 '+esc(e.conductor):''}${e.placa?' ('+esc(e.placa)+')':''}${e.ot?' · OT-'+pad((S.ots.find(o=>o.id===e.ot)||{}).num||0):''}</div>
  <div class="s">${(e.items||[]).length} ítem(s): ${esc((e.items||[]).slice(0,3).map(i=>i.desc).join(', '))}${(e.items||[]).length>3?'…':''}</div></div>
  <div style="text-align:right">${e.estado==='Entregado'?'<span class="badge b-ok">Firmado</span>':e.estado==='En ruta'?'<span class="badge b-acc">En ruta</span>':'<span class="badge b-mut">Preparando</span>'}</div></div>
  ${e.estado==='Entregado'?`${e.sol&&sol(e.sol)?`<div style="margin-top:6px"><span class="badge b-blue">SOL-${pad(sol(e.sol).num)}${sol(e.sol).factura?' · Fac. '+esc(sol(e.sol).factura):''}</span></div>`:''}<div class="muted" style="margin-top:6px">Recibió <b style="color:var(--ink)">${esc(e.recibe)}</b>${e.cc?' · CC '+esc(e.cc):''} · ${new Date(e.fechaRecibido).toLocaleString('es-CO',{dateStyle:'short',timeStyle:'short'})}</div>`:''}
  <div class="acts">${e.estado!=='Entregado'?`<button class="btn pri" data-act="firmar" data-id="${e.id}">Firmar aquí</button><button class="btn" data-act="linkFirma" data-id="${e.id}">Enlace para el cliente</button>${e.estado==='Preparando'?`<button class="btn" data-act="enRuta" data-id="${e.id}">Marcar en ruta</button>`:''}<a class="btn wa" target="_blank" rel="noopener" href="${waLink(textoDespacho(e),t.tel)}">Avisar al cliente</a>`
   :`<button class="btn dark" data-act="verComp" data-id="${e.id}">Ver comprobante</button><a class="btn wa" target="_blank" rel="noopener" href="${waLink(textoRecibido(e),t.tel)}">Enviar confirmación</a>`}
  <button class="btn" data-act="editEnvio" data-id="${e.id}">${e.estado==='Entregado'?'Detalles':'Editar'}</button></div></div>`}).join(''):`<div class="empty">${envFiltro==='pendientes'?'No hay despachos pendientes.':'Aún no hay entregas firmadas.'}</div>`}`;
}
function textoDespacho(e){return `Hola ${ter(e.cliente).nombre}, E&D Global le informa que su pedido *ENV-${pad(e.num)}* sale a despacho el ${fdate(e.fecha)}.\n\n${(e.items||[]).map(i=>`• ${i.cant} ${i.und||''} ${i.desc}`).join('\n')}\n\nDestino: ${e.dir||''}\n${e.conductor?'Conductor: '+e.conductor+(e.placa?' · Placa '+e.placa:'')+'\n':''}Al recibir, por favor firme el comprobante digital con nuestro conductor.`}
function textoRecibido(e){return `E&D Global · Comprobante de entrega *ENV-${pad(e.num)}*\n\nRecibido por: ${e.recibe}${e.cc?' (CC '+e.cc+')':''}\nFecha: ${new Date(e.fechaRecibido).toLocaleString('es-CO',{dateStyle:'medium',timeStyle:'short'})}\n\n${(e.items||[]).map(i=>`• ${i.cant} ${i.und||''} ${i.desc}`).join('\n')}${e.obsRecibo?'\n\nObservaciones: '+e.obsRecibo:''}\n\nGracias por confiar en nosotros.`}

// ---------- Vista: Solicitudes ----------
const badgeSol=e=>{const m={'Nueva':'b-mut','En proceso':'b-acc','Lista':'b-blue','Entregada':'b-ok','Cancelada':'b-bad'};return `<span class="badge ${m[e]||'b-mut'}">${esc(e)}</span>`};
const totalSol=s=>(s.items||[]).reduce((a,i)=>a+num(i.cant)*num(i.valor),0);
const SOLF={abiertas:s=>!['Entregada','Cancelada'].includes(s.estado),sinfac:s=>s.estado!=='Cancelada'&&!s.factura,cerradas:s=>['Entregada','Cancelada'].includes(s.estado),todas:()=>true};
function vSolicitudes(){
  const F=[['abiertas','Abiertas'],['sinfac','Sin factura'],['cerradas','Cerradas'],['todas','Todas']];
  const list=S.solicitudes.filter(SOLF[solFiltro]).sort((a,b)=>solFiltro==='cerradas'||solFiltro==='todas'?(b.num||0)-(a.num||0):(a.requerida||'9').localeCompare(b.requerida||'9'));
  return `<h2>Solicitudes <button class="btn pri" data-act="nuevaSol">+ Nueva</button></h2>
  <div class="chips">${F.map(([k,l])=>`<button class="${solFiltro===k?'on':''}" data-solf="${k}">${l} ${S.solicitudes.filter(SOLF[k]).length}</button>`).join('')}</div>
  ${list.length?list.map(s=>{const t=ter(s.cliente);const d=s.requerida?dias(s.requerida):null;const ots=S.ots.filter(o=>o.sol===s.id),envs=S.envios.filter(e=>e.sol===s.id);const abierta=!['Entregada','Cancelada'].includes(s.estado);
   return `<div class="card"><div class="top"><div><div class="t">SOL-${pad(s.num)} · ${esc(t.nombre)}</div><div class="s">${s.tipo==='Fabricación'?'🔧 Fabricación':'🛒 Compra'} · ${esc(s.desc||'')}</div>
   <div class="s">Requerida ${fdate(s.requerida)}${d!==null&&abierta?(d<0?` · <b style="color:var(--bad)">atrasada ${-d} d</b>`:d<=3?` · <b style="color:var(--warn)">en ${d} d</b>`:''):''}${s.oc?' · OC '+esc(s.oc):''}</div></div>
   <div style="text-align:right">${badgeSol(s.estado)}${totalSol(s)?`<div class="amt" style="font-size:17px;margin-top:4px">${fmt(totalSol(s))}</div>`:''}</div></div>
   <div style="margin-top:8px;display:flex;flex-wrap:wrap;gap:4px">${s.factura?`<span class="badge b-ok">Factura ${esc(s.factura)}${s.valorFac?' · '+fmt(s.valorFac):''}</span>`:'<span class="badge b-warn">Sin factura asociada</span>'}${ots.map(o=>`<span class="badge b-acc">OT-${pad(o.num)} · ${esc(o.estado)}</span>`).join('')}${envs.map(e=>`<span class="badge ${e.estado==='Entregado'?'b-ok':'b-blue'}">ENV-${pad(e.num)}${e.estado==='Entregado'?' ✓':''}</span>`).join('')}</div>
   <div class="acts">${!s.factura&&s.estado!=='Cancelada'?`<button class="btn pri" data-act="facturaSol" data-id="${s.id}">Asociar factura</button>`:''}
   ${s.tipo==='Fabricación'&&!ots.length&&abierta?`<button class="btn dark" data-act="otDesdeSol" data-id="${s.id}">Crear OT</button>`:''}
   ${abierta?`<button class="btn" data-act="envDesdeSol" data-id="${s.id}">Crear envío</button>`:''}
   <button class="btn" data-act="editSol" data-id="${s.id}">Abrir</button></div></div>`}).join(''):'<div class="empty">No hay solicitudes en este filtro.</div>'}`;
}
function formSol(id){const s=id?JSON.parse(JSON.stringify(sol(id))):{tipo:'Compra',estado:'Nueva',fecha:hoy(),requerida:'',items:[{desc:'',cant:1,und:'und',valor:''}]};
  sheet(id?`SOL-${pad(s.num)}`:'Nueva solicitud',`
  <div class="seg" id="s_tipo">${[['Compra','Compra / suministro'],['Fabricación','Fabricación']].map(([k,l])=>`<button class="${s.tipo===k?'on':''}" data-v="${k}">${l}</button>`).join('')}</div>
  <label>Cliente</label>${terceroPicker(s.cliente)}
  <label>Descripción general</label><input id="s_d" value="${esc(s.desc)}" placeholder="Ej: Suministro lámina para proyecto planta 2">
  <div class="g2"><div><label>Fecha solicitud</label><input type="date" id="s_f" value="${s.fecha||''}"></div><div><label>Fecha requerida</label><input type="date" id="s_r" value="${s.requerida||''}"></div></div>
  <div class="g2"><div><label>OC / ref. cliente</label><input id="s_oc" value="${esc(s.oc)}"></div><div><label>Estado</label><select id="s_e">${opts(SOL_EST.map(e=>[e,e]),s.estado)}</select></div></div>
  <h3>Ítems</h3><div class="muted" style="margin-bottom:6px">Descripción · cant. · und · valor unit.</div><div id="s_items"></div><button class="btn" id="s_add" type="button">+ Agregar ítem</button>
  <div class="calc" id="s_tot"></div>
  <h3>Factura en Simple Invoice</h3>
  <div class="g2"><div><label>N° factura</label><input id="s_fac" value="${esc(s.factura)}" placeholder="Ej: FE-1234"></div><div><label>Valor facturado</label><input id="s_vf" inputmode="numeric" value="${s.valorFac||''}"></div></div>
  <label>Notas</label><textarea id="s_n">${esc(s.notas)}</textarea>`,
  `<button class="btn pri big" id="s_ok">Guardar solicitud</button>${id?'<button class="btn danger big" id="s_del">Eliminar</button>':''}`);
  let tipo=s.tipo;document.querySelectorAll('#s_tipo button').forEach(b=>b.onclick=()=>{tipo=b.dataset.v;document.querySelectorAll('#s_tipo button').forEach(x=>x.classList.toggle('on',x===b))});bindPicker();
  const tot=()=>{$('#s_tot').innerHTML=`<div class="tot"><span>Total estimado</span><span>${fmt(totalSol(s))}</span></div>`};
  const draw=()=>{$('#s_items').innerHTML=s.items.map((it,i)=>`<div class="line4"><input data-i="${i}" data-k="desc" value="${esc(it.desc)}" placeholder="Descripción"><input data-i="${i}" data-k="cant" inputmode="decimal" value="${it.cant??''}" placeholder="Cant."><input data-i="${i}" data-k="und" value="${esc(it.und)}" placeholder="und"><input data-i="${i}" data-k="valor" inputmode="numeric" value="${it.valor??''}" placeholder="$ unit."><button class="mini" data-rm="${i}" type="button">×</button></div>`).join('');
    document.querySelectorAll('#s_items [data-i]').forEach(el=>el.oninput=()=>{const k=el.dataset.k;s.items[+el.dataset.i][k]=(k==='cant'||k==='valor')?num(el.value):el.value;tot()});
    document.querySelectorAll('#s_items [data-rm]').forEach(b=>b.onclick=()=>{s.items.splice(+b.dataset.rm,1);draw();tot()})};draw();tot();
  $('#s_add').onclick=()=>{s.items.push({desc:'',cant:1,und:'und',valor:''});draw()};
  $('#s_ok').onclick=async()=>{const tid=await resolveTercero('cliente');if(!tid)return toast('Elige el cliente');const items=s.items.filter(i=>String(i.desc).trim());if(!items.length&&!$('#s_d').value.trim())return toast('Describe la solicitud');
    const n={...s,id:s.id||uid(),num:s.num||nextNum('solicitudes'),tipo,cliente:tid,desc:$('#s_d').value.trim(),fecha:$('#s_f').value,requerida:$('#s_r').value,oc:$('#s_oc').value.trim(),estado:$('#s_e').value,items,factura:$('#s_fac').value.trim(),valorFac:num($('#s_vf').value),notas:$('#s_n').value.trim()};
    upsertLocal('solicitudes',n);close();tab='solicitudes';render();if(await save('solicitudes',n))toast(`SOL-${pad(n.num)} guardada`)};
  if(id)$('#s_del').onclick=async()=>{if(S.ots.some(o=>o.sol===id)||S.envios.some(e=>e.sol===id))return toast('Tiene OT o envíos asociados: cámbiala a Cancelada');S.solicitudes=S.solicitudes.filter(x=>x.id!==id);close();render();await del('solicitudes',id)};
}
function formFacturaSol(id){const s=sol(id);const t=ter(s.cliente);
  sheet(`Factura · SOL-${pad(s.num)}`,`<div class="muted">${esc(t.nombre)} · ${esc(s.desc||'')}</div>
  <div class="g2"><div><label>N° factura (Simple Invoice)</label><input id="f_n" placeholder="Ej: FE-1234"></div><div><label>Fecha factura</label><input type="date" id="f_f" value="${hoy()}"></div></div>
  <label>Valor facturado</label><input id="f_v" inputmode="numeric" value="${totalSol(s)||''}">
  ${ROLE==='admin'?`<label class="check" style="text-transform:none;font-weight:500;color:var(--ink)"><input type="checkbox" id="f_cxc" checked> Crear cuenta por cobrar con esta factura</label>
  <div id="f_pz"><label>Plazo de pago (días)</label><input id="f_d" inputmode="numeric" value="30"></div>`:''}`,
  `<button class="btn pri big" id="f_ok">Asociar factura</button>`);
  if($('#f_cxc'))$('#f_cxc').onchange=()=>{$('#f_pz').style.display=$('#f_cxc').checked?'block':'none'};
  $('#f_ok').onclick=async()=>{const nf=$('#f_n').value.trim();if(!nf)return toast('Escribe el número de factura');const v=num($('#f_v').value);const ff=$('#f_f').value||hoy();
    const n={...s,factura:nf,valorFac:v,fechaFac:ff};
    if($('#f_cxc')&&$('#f_cxc').checked&&v>0){const d=new Date(ff+'T00:00:00');d.setDate(d.getDate()+num($('#f_d').value));
      const c={id:uid(),tipo:'cobrar',tercero:s.cliente,concepto:`SOL-${pad(s.num)} ${s.desc||''}`.trim(),monto:v,doc:nf,vence:d.toISOString().slice(0,10),recur:'unica',notas:'',abonos:[],creada:hoy(),sol:s.id};
      upsertLocal('cuentas',c);n.cuenta=c.id;await save('cuentas',c)}
    upsertLocal('solicitudes',n);close();render();if(await save('solicitudes',n))toast('Factura asociada')};
}
function otDesdeSol(id){const s=sol(id);formOT(null,{cliente:s.cliente,sol:s.id,trabajo:s.desc||'',specs:(s.items||[]).map(i=>`${i.cant} ${i.und||''} ${i.desc}`).join('\n'),precio:s.valorFac||totalSol(s)||0,entrega:s.requerida||''})}
function envDesdeSol(id){const s=sol(id);formEnvio(null,{cliente:s.cliente,sol:s.id,dir:ter(s.cliente).dir||'',items:(s.items||[]).length?s.items.map(i=>({desc:i.desc,cant:i.cant,und:i.und})):[{desc:s.desc||'',cant:1,und:'und'}],ot:(S.ots.find(o=>o.sol===s.id)||{}).id||''})}
async function avanzarSol(id,estado){const s=id&&sol(id);if(!s||s.estado===estado||['Entregada','Cancelada'].includes(s.estado))return;if(estado==='En proceso'&&s.estado!=='Nueva')return;const n={...s,estado};upsertLocal('solicitudes',n);await save('solicitudes',n)}

// ---------- Vista: Informes ----------
const INF={rango:'mes',desde:'',hasta:'',cliente:'',sec:'ventas'};
const RANGOS=[['mes','Este mes'],['mesant','Mes anterior'],['90d','Últimos 90 días'],['anio','Este año'],['todo','Todo'],['custom','Personalizado']];
const ymd=(y,m,d)=>{const x=new Date(y,m,d);return `${x.getFullYear()}-${String(x.getMonth()+1).padStart(2,'0')}-${String(x.getDate()).padStart(2,'0')}`};
function rango(){const h=hoy(),[y,m,d]=h.split('-').map(Number);
  switch(INF.rango){
    case 'mes':return [ymd(y,m-1,1),h];
    case 'mesant':return [ymd(y,m-2,1),ymd(y,m-1,0)];
    case '90d':return [ymd(y,m-1,d-89),h];
    case 'anio':return [ymd(y,0,1),h];
    case 'custom':return [INF.desde||'0000-01-01',INF.hasta||'9999-12-31'];
    default:return ['0000-01-01','9999-12-31']}}
const enRango=(s,[a,b])=>!!s&&s.slice(0,10)>=a&&s.slice(0,10)<=b;
const delCliente=id=>!INF.cliente||id===INF.cliente;
const fmtCorto=n=>{n=Number(n)||0;const a=Math.abs(n);return a>=1e9?'$'+(n/1e9).toFixed(1).replace('.0','')+' mil M':a>=1e6?'$'+(n/1e6).toFixed(1).replace('.0','')+' M':a>=1e3?'$'+Math.round(n/1e3)+' mil':'$'+Math.round(n)};
const MESES=['ene','feb','mar','abr','may','jun','jul','ago','sep','oct','nov','dic'];
function porMes(rows,fecha,valor,r){
  const keys=[];let [a,b]=r;if(a<'1900'){const fs=rows.map(fecha).filter(Boolean).sort();a=fs[0]||hoy()}if(b>'9000')b=hoy();
  let [y,m]=a.split('-').map(Number);const [yb,mb]=b.split('-').map(Number);
  while((y<yb||(y===yb&&m<=mb))&&keys.length<24){keys.push(`${y}-${String(m).padStart(2,'0')}`);m++;if(m>12){m=1;y++}}
  const tail=keys.slice(-12);const map=Object.fromEntries(tail.map(k=>[k,0]));
  rows.forEach(x=>{const f=fecha(x);if(f&&map[f.slice(0,7)]!==undefined)map[f.slice(0,7)]+=valor(x)});
  return tail.map(k=>({l:MESES[+k.slice(5)-1]+(tail.length>1&&k.slice(0,4)!==tail[tail.length-1].slice(0,4)?" '"+k.slice(2,4):''),v:map[k],k}))}
// Gráfico de columnas (una sola serie): etiqueta solo el máximo y el último valor; el resto por tooltip
function colChart(data,fv){if(!data.length)return '<div class="empty">Sin datos en el periodo.</div>';
  const max=Math.max(...data.map(d=>d.v)),top=Math.max(1,max),iMax=data.findIndex(d=>d.v===max),iLast=data.length-1;
  return `<div class="cchart">${data.map((d,i)=>`<div class="ccol" data-tip="${esc(d.l)}: ${esc(fv(d.v))}"><span class="cval">${(i===iMax||i===iLast)&&d.v?esc(fmtCorto(d.v)):''}</span><div class="cbar"><i style="height:${d.v?Math.max(2,d.v/top*100):0}%"></i></div><span class="clab">${esc(d.l)}</span></div>`).join('')}</div>`}
// Barras horizontales ordenadas (ranking)
function barList(data,fv){if(!data.length)return '<div class="empty">Sin datos en el periodo.</div>';const top=Math.max(1,...data.map(d=>d.v));
  return `<div class="hbars">${data.map(d=>`<div class="hb" data-tip="${esc(d.l)}: ${esc(fv(d.v))}"><div class="hb-l">${esc(d.l)}</div><div class="hb-t"><i style="width:${d.v?Math.max(1.5,d.v/top*100):0}%"></i></div><div class="hb-v">${esc(fv(d.v))}</div></div>`).join('')}</div>`}
function tabla(head,rows){if(!rows.length)return '';
  return `<details class="tdet"><summary>Ver detalle (${rows.length})</summary><div class="tscroll"><table class="tbl"><thead><tr>${head.map(h=>`<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows.map(r=>`<tr>${r.map(c=>`<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table></div></details>`}
const kpi=(l,v,cls='',sub='')=>`<div class="kpi ${cls}"><div class="l">${l}</div><div class="v">${v}</div>${sub?`<div class="l" style="margin-top:2px">${sub}</div>`:''}</div>`;

function datosInforme(){const r=rango();
  const sols=S.solicitudes.filter(s=>delCliente(s.cliente)&&enRango(s.fecha||s.creada,r));
  const facts=S.solicitudes.filter(s=>delCliente(s.cliente)&&s.factura&&enRango(s.fechaFac||s.fecha||s.creada,r));
  const ots=S.ots.filter(o=>delCliente(o.cliente)&&enRango(o.creada,r));
  const envs=S.envios.filter(e=>delCliente(e.cliente)&&enRango(e.fecha,r));
  const cts=S.cuentas.filter(c=>delCliente(c.tercero));
  const abonos=cts.flatMap(c=>(c.abonos||[]).map(a=>({...a,c}))).filter(a=>enRango(a.fecha,r));
  return {r,sols,facts,ots,envs,cts,abonos}}

function vInformes(){
  const D=datosInforme(),admin=ROLE==='admin';if(!admin&&INF.sec==='cartera')INF.sec='ventas';
  const clientes=S.terceros.filter(t=>t.tipo!=='proveedor').sort((a,b)=>a.nombre.localeCompare(b.nombre));
  const secs=[['ventas','Ventas'],['taller','Taller'],['envios','Envíos'],...(admin?[['cartera','Cartera']]:[])];
  let h=`<h2>Informes <button class="btn pri" data-act="excel">⬇ Excel</button></h2>
  <div class="chips">${RANGOS.map(([k,l])=>`<button class="${INF.rango===k?'on':''}" data-rng="${k}">${l}</button>`).join('')}</div>
  ${INF.rango==='custom'?`<div class="g2" style="margin-bottom:8px"><div><label>Desde</label><input type="date" id="inf_d" value="${INF.desde}"></div><div><label>Hasta</label><input type="date" id="inf_h" value="${INF.hasta}"></div></div>`:''}
  <select id="inf_c" style="margin-bottom:12px"><option value="">Todos los clientes</option>${opts(clientes.map(t=>[t.id,t.nombre]),INF.cliente)}</select>
  <div class="seg">${secs.map(([k,l])=>`<button class="${INF.sec===k?'on':''}" data-isec="${k}">${l}</button>`).join('')}</div>
  <div class="muted" style="margin:-4px 0 10px">${D.r[0]<'1900'?'Todo el historial':`${fdate(D.r[0])} – ${fdate(D.r[1]>'9000'?hoy():D.r[1])}`}${INF.cliente?' · '+esc(ter(INF.cliente).nombre):''}</div>`;
  if(INF.sec==='ventas'){
    const vSol=D.sols.reduce((a,s)=>a+totalSol(s),0),vFac=D.facts.reduce((a,s)=>a+num(s.valorFac),0),sinF=D.sols.filter(s=>!s.factura&&s.estado!=='Cancelada');
    const porCli={};D.facts.forEach(s=>{const n=ter(s.cliente).nombre;porCli[n]=(porCli[n]||0)+num(s.valorFac)});
    const topCli=Object.entries(porCli).map(([l,v])=>({l,v})).sort((a,b)=>b.v-a.v).slice(0,6);
    h+=`<div class="kpis">${kpi('Facturado',fmt(vFac),'org',`${D.facts.length} factura(s)`)}${kpi('Solicitudes',D.sols.length,'',fmt(vSol)+' cotizado')}${kpi('Sin factura',sinF.length,sinF.length?'red':'',fmt(sinF.reduce((a,s)=>a+totalSol(s),0)))}${kpi('Ticket promedio',fmt(D.facts.length?vFac/D.facts.length:0))}</div>
    <div class="card chartcard"><div class="ct">Facturado por mes</div>${colChart(porMes(D.facts,s=>s.fechaFac||s.fecha||s.creada,s=>num(s.valorFac),D.r),fmt)}</div>
    <div class="card chartcard"><div class="ct">Clientes con mayor facturación</div>${barList(topCli,fmtCorto)}</div>
    ${tabla(['Solicitud','Fecha','Cliente','Tipo','Estado','Factura','Valor'],D.sols.slice().sort((a,b)=>(b.num||0)-(a.num||0)).map(s=>[`SOL-${pad(s.num)}`,fdate(s.fecha),esc(ter(s.cliente).nombre),esc(s.tipo),esc(s.estado),s.factura?esc(s.factura):'<span class="badge b-warn">Sin factura</span>',fmt(s.valorFac||totalSol(s))]))}`;
  }
  if(INF.sec==='taller'){
    const ent=D.ots.filter(o=>o.estado==='Entregada'),atr=S.ots.filter(o=>delCliente(o.cliente)&&o.estado!=='Entregada'&&o.entrega&&o.entrega<hoy());
    const cs=D.ots.map(costosOT),pv=cs.reduce((a,c)=>a+c.precio,0),mg=cs.filter(c=>c.precio).reduce((a,c)=>a+c.margen,0);
    const etapas=ETAPAS.map(e=>({l:e,v:D.ots.filter(o=>o.estado===e).length}));
    h+=`<div class="kpis">${kpi('Órdenes creadas',D.ots.length)}${kpi('Entregadas',ent.length,'grn')}${kpi('Atrasadas hoy',atr.length,atr.length?'red':'')}${kpi('Margen promedio',pv?(mg/pv*100).toFixed(1)+'%':'—','',fmt(cs.reduce((a,c)=>a+c.total,0))+' costo')}</div>
    <div class="card chartcard"><div class="ct">Órdenes por etapa</div>${barList(etapas,v=>String(v))}</div>
    <div class="card chartcard"><div class="ct">Costo de producción por mes</div>${colChart(porMes(D.ots,o=>o.creada,o=>costosOT(o).total,D.r),fmt)}</div>
    ${tabla(['OT','Creada','Cliente','Trabajo','Estado','Costo','Precio','Margen'],D.ots.slice().sort((a,b)=>(b.num||0)-(a.num||0)).map(o=>{const c=costosOT(o);return [`OT-${pad(o.num)}`,fdate(o.creada),esc(ter(o.cliente).nombre),esc(o.trabajo||''),esc(o.estado),fmt(c.total),c.precio?fmt(c.precio):'—',c.precio?`<b style="color:${c.margen>=0?'var(--ok)':'var(--bad)'}">${c.pct.toFixed(0)}%</b>`:'—']}))}`;
  }
  if(INF.sec==='envios'){
    const fir=D.envs.filter(e=>e.estado==='Entregado'),link=fir.filter(e=>e.firmadoPorEnlace);
    h+=`<div class="kpis">${kpi('Despachos',D.envs.length)}${kpi('Firmados',fir.length,'grn')}${kpi('Pendientes',D.envs.length-fir.length,D.envs.length-fir.length?'org':'')}${kpi('Firmados por enlace',link.length)}</div>
    <div class="card chartcard"><div class="ct">Despachos por mes</div>${colChart(porMes(D.envs,e=>e.fecha,()=>1,D.r),v=>v+' despacho(s)')}</div>
    ${tabla(['Envío','Fecha','Cliente','Estado','Recibió','Fecha recibido','Solicitud'],D.envs.slice().sort((a,b)=>(b.num||0)-(a.num||0)).map(e=>[`ENV-${pad(e.num)}`,fdate(e.fecha),esc(ter(e.cliente).nombre),esc(e.estado),esc(e.recibe||''),e.fechaRecibido?fdate(e.fechaRecibido):'',e.sol&&sol(e.sol)?`SOL-${pad(sol(e.sol).num)}`:'']))}`;
  }
  if(INF.sec==='cartera'&&admin){
    const cob=D.abonos.filter(a=>a.c.tipo==='cobrar').reduce((s,a)=>s+num(a.monto),0),pag=D.abonos.filter(a=>a.c.tipo==='pagar').reduce((s,a)=>s+num(a.monto),0);
    const pend=D.cts.filter(c=>c.tipo==='cobrar'&&saldo(c)>0),porC=pend.reduce((s,c)=>s+saldo(c),0),venc=pend.filter(c=>estadoCuenta(c)==='vencida');
    const tramos=[['Por vencer',c=>!c.vence||c.vence>=hoy()],['1–30 días',c=>c.vence&&dias(c.vence)<0&&dias(c.vence)>=-30],['31–60 días',c=>c.vence&&dias(c.vence)<-30&&dias(c.vence)>=-60],['61–90 días',c=>c.vence&&dias(c.vence)<-60&&dias(c.vence)>=-90],['Más de 90 días',c=>c.vence&&dias(c.vence)<-90]].map(([l,f])=>({l,v:pend.filter(f).reduce((s,c)=>s+saldo(c),0)}));
    h+=`<div class="kpis">${kpi('Cobrado en el periodo',fmt(cob),'grn')}${kpi('Pagado a proveedores',fmt(pag))}${kpi('Por cobrar hoy',fmt(porC),'org')}${kpi('Vencido hoy',fmt(venc.reduce((s,c)=>s+saldo(c),0)),venc.length?'red':'')}</div>
    <div class="card chartcard"><div class="ct">Antigüedad de la cartera (hoy)</div>${barList(tramos,fmtCorto)}</div>
    <div class="card chartcard"><div class="ct">Recaudo por mes</div>${colChart(porMes(D.abonos.filter(a=>a.c.tipo==='cobrar'),a=>a.fecha,a=>num(a.monto),D.r),fmt)}</div>
    ${tabla(['Tipo','Contacto','Concepto','Doc.','Vence','Monto','Saldo','Estado'],D.cts.filter(c=>saldo(c)>0).sort((a,b)=>(a.vence||'9').localeCompare(b.vence||'9')).map(c=>[c.tipo==='cobrar'?'Cobrar':'Pagar',esc(ter(c.tercero).nombre),esc(c.concepto||''),esc(c.doc||''),fdate(c.vence),fmt(c.monto),fmt(saldo(c)),badgeCuenta[estadoCuenta(c)]]))}`;
  }
  return h;
}
function bindInformes(){
  document.querySelectorAll('[data-rng]').forEach(b=>b.onclick=()=>{INF.rango=b.dataset.rng;if(INF.rango==='custom'&&!INF.desde){INF.desde=hoy().slice(0,8)+'01';INF.hasta=hoy()}render()});
  document.querySelectorAll('[data-isec]').forEach(b=>b.onclick=()=>{INF.sec=b.dataset.isec;render()});
  if($('#inf_c'))$('#inf_c').onchange=e=>{INF.cliente=e.target.value;render()};
  if($('#inf_d'))$('#inf_d').onchange=e=>{INF.desde=e.target.value;render()};
  if($('#inf_h'))$('#inf_h').onchange=e=>{INF.hasta=e.target.value;render()};
}
// Tooltip para los gráficos (toque o mouse)
(()=>{const tip=document.createElement('div');tip.className='ctip';document.body.appendChild(tip);
  document.addEventListener('pointerover',e=>{const t=e.target.closest('[data-tip]');if(!t){tip.style.display='none';return}tip.textContent=t.dataset.tip;tip.style.display='block';const b=t.getBoundingClientRect();tip.style.left=Math.min(window.innerWidth-tip.offsetWidth-8,Math.max(8,b.left+b.width/2-tip.offsetWidth/2))+'px';tip.style.top=Math.max(8,b.top-tip.offsetHeight-6)+'px'});
  document.addEventListener('scroll',()=>tip.style.display='none',true)})();

// ---------- Exportar a Excel ----------
function cargarXLSX(){return window.XLSX?Promise.resolve(window.XLSX):new Promise((ok,ko)=>{const s=document.createElement('script');s.src='https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js';s.onload=()=>ok(window.XLSX);s.onerror=()=>ko(new Error('xlsx'));document.head.appendChild(s)})}
const aFecha=s=>s?new Date(s.slice(0,10)+'T12:00:00'):null;
async function exportarExcel(){
  toast('Preparando Excel…');let X;try{X=await cargarXLSX()}catch(e){return toast('Se necesita internet para generar el Excel')}
  const D=datosInforme(),admin=ROLE==='admin',wb=X.utils.book_new();
  const hoja=(nombre,head,rows,money=[],dates=[],widths=[])=>{
    const ws=X.utils.aoa_to_sheet([head,...rows],{cellDates:true});
    const rg=X.utils.decode_range(ws['!ref']);
    for(let R=1;R<=rg.e.r;R++){money.forEach(C=>{const c=ws[X.utils.encode_cell({r:R,c:C})];if(c&&c.t==='n')c.z='"$"#,##0'});dates.forEach(C=>{const c=ws[X.utils.encode_cell({r:R,c:C})];if(c&&c.t==='d')c.z='dd/mm/yyyy'})}
    ws['!cols']=head.map((h,i)=>({wch:widths[i]||Math.max(10,h.length+2)}));
    if(rows.length)ws['!autofilter']={ref:X.utils.encode_range({s:{r:0,c:0},e:{r:rows.length,c:head.length-1}})};
    X.utils.book_append_sheet(wb,ws,nombre);return ws};
  const [a,b]=D.r;const periodo=a<'1900'?'Todo el historial':`${fdate(a)} a ${fdate(b>'9000'?hoy():b)}`;
  const vFac=D.facts.reduce((s,x)=>s+num(x.valorFac),0),cs=D.ots.map(costosOT);
  const wsR=hoja('Resumen',['Indicador','Valor'],[
    ['Empresa','E&D Global'],['Periodo',periodo],['Cliente',INF.cliente?ter(INF.cliente).nombre:'Todos'],['Generado',new Date().toLocaleString('es-CO')],['',''],
    ['Solicitudes',D.sols.length],['Valor cotizado',D.sols.reduce((s,x)=>s+totalSol(x),0)],['Facturas',D.facts.length],['Valor facturado',vFac],['Solicitudes sin factura',D.sols.filter(s=>!s.factura&&s.estado!=='Cancelada').length],
    ['Órdenes de trabajo',D.ots.length],['Costo de producción',cs.reduce((s,c)=>s+c.total,0)],['Precio de venta OTs',cs.reduce((s,c)=>s+c.precio,0)],
    ['Despachos',D.envs.length],['Despachos firmados',D.envs.filter(e=>e.estado==='Entregado').length],
    ...(admin?[['Cobrado en el periodo',D.abonos.filter(x=>x.c.tipo==='cobrar').reduce((s,x)=>s+num(x.monto),0)],['Pagado en el periodo',D.abonos.filter(x=>x.c.tipo==='pagar').reduce((s,x)=>s+num(x.monto),0)],['Por cobrar hoy',D.cts.filter(c=>c.tipo==='cobrar').reduce((s,c)=>s+saldo(c),0)],['Por pagar hoy',D.cts.filter(c=>c.tipo==='pagar').reduce((s,c)=>s+saldo(c),0)]]:[])
  ],[],[],[28,22]);
  for(let R=1;R<40;R++){const l=wsR[X.utils.encode_cell({r:R,c:0})],v=wsR[X.utils.encode_cell({r:R,c:1})];if(l&&v&&v.t==='n'&&/Valor|Costo|Precio|Cobrado|Pagado|Por cobrar|Por pagar/.test(l.v))v.z='"$"#,##0'}
  hoja('Solicitudes',['Solicitud','Fecha','Requerida','Cliente','Tipo','Descripción','Estado','OC cliente','Valor cotizado','Factura','Fecha factura','Valor facturado'],
    D.sols.map(s=>[`SOL-${pad(s.num)}`,aFecha(s.fecha),aFecha(s.requerida),ter(s.cliente).nombre,s.tipo,s.desc||'',s.estado,s.oc||'',totalSol(s),s.factura||'',aFecha(s.fechaFac),num(s.valorFac)||null]),[8,11],[1,2,10],[11,11,11,26,13,34,12,12,15,12,13,15]);
  hoja('Ítems solicitudes',['Solicitud','Cliente','Ítem','Cantidad','Unidad','Valor unitario','Total'],
    D.sols.flatMap(s=>(s.items||[]).map(i=>[`SOL-${pad(s.num)}`,ter(s.cliente).nombre,i.desc,num(i.cant),i.und||'',num(i.valor),num(i.cant)*num(i.valor)])),[5,6],[],[11,26,36,10,8,14,14]);
  hoja('Órdenes de trabajo',['OT','Creada','Entrega','Cliente','Trabajo','Responsable','Prioridad','Estado','Solicitud','Materiales','Mano de obra','Otros','Costo total','Precio venta','Margen','Margen %'],
    D.ots.map(o=>{const c=costosOT(o);return [`OT-${pad(o.num)}`,aFecha(o.creada),aFecha(o.entrega),ter(o.cliente).nombre,o.trabajo||'',o.resp||'',o.prioridad||'',o.estado,o.sol&&sol(o.sol)?`SOL-${pad(sol(o.sol).num)}`:'',c.mats,c.mo,c.otros,c.total,c.precio||null,c.precio?c.margen:null,c.precio?Math.round(c.pct*10)/10:null]}),[9,10,11,12,13,14],[1,2],[10,11,11,26,34,16,10,11,11,13,13,11,13,13,13,10]);
  hoja('Envíos',['Envío','Fecha','Cliente','Dirección','Conductor','Placa','Estado','Recibió','Cédula','Fecha recibido','Observaciones','Solicitud','Firmado por enlace'],
    D.envs.map(e=>[`ENV-${pad(e.num)}`,aFecha(e.fecha),ter(e.cliente).nombre,e.dir||'',e.conductor||'',e.placa||'',e.estado,e.recibe||'',e.cc||'',aFecha(e.fechaRecibido),e.obsRecibo||'',e.sol&&sol(e.sol)?`SOL-${pad(sol(e.sol).num)}`:'',e.firmadoPorEnlace?'Sí':'']),[],[1,9],[11,11,26,28,16,9,11,22,12,13,28,11,10]);
  if(admin){
    hoja('Cuentas',['Tipo','Contacto','Concepto','Documento','Registrada','Vence','Monto','Abonado','Saldo','Estado','Recurrencia'],
      D.cts.map(c=>[c.tipo==='cobrar'?'Por cobrar':'Por pagar',ter(c.tercero).nombre,c.concepto||'',c.doc||'',aFecha(c.creada),aFecha(c.vence),num(c.monto),pagado(c),saldo(c),{pagada:'Pagada',vencida:'Vencida',proxima:'Vence pronto',pendiente:'Pendiente'}[estadoCuenta(c)],RECUR[c.recur||'unica']]),[6,7,8],[4,5],[11,26,30,12,11,11,14,14,14,13,11]);
    hoja('Abonos y pagos',['Fecha','Tipo','Contacto','Concepto','Documento','Medio','Valor'],
      D.abonos.map(x=>[aFecha(x.fecha),x.c.tipo==='cobrar'?'Cobro':'Pago',ter(x.c.tercero).nombre,x.c.concepto||'',x.c.doc||'',x.medio||'',num(x.monto)]),[6],[0],[11,8,26,30,12,16,14]);
  }
  const nom=`Informe-EDGlobal-${a<'1900'?'historial':a}${b>'9000'?'':'_'+b}.xlsx`;
  try{X.writeFile(wb,nom,{compression:true});toast('Excel descargado')}catch(e){toast('No se pudo generar el Excel')}
}

// ---------- Eventos ----------
function bind(){
  bindInformes();
  document.querySelectorAll('[data-seg]').forEach(b=>b.onclick=()=>{cuentasSeg=b.dataset.seg;render()});
  document.querySelectorAll('[data-otf]').forEach(b=>b.onclick=()=>{otFiltro=b.dataset.otf;render()});
  document.querySelectorAll('[data-envf]').forEach(b=>b.onclick=()=>{envFiltro=b.dataset.envf;render()});
  document.querySelectorAll('[data-solf]').forEach(b=>b.onclick=()=>{solFiltro=b.dataset.solf;render()});
  document.querySelectorAll('[data-etapa]').forEach(s=>s.onchange=async()=>{const o=S.ots.find(x=>x.id===s.dataset.etapa);const n={...o,estado:s.value};upsertLocal('ots',n);render();await save('ots',n)});
  document.querySelectorAll('[data-act]').forEach(b=>b.onclick=()=>{const id=b.dataset.id;({
    nuevaCuenta:()=>formCuenta(),editCuenta:()=>formCuenta(id),abonar:()=>formAbono(id),
    nuevoTercero:()=>formTercero(),editTercero:()=>formTercero(id),estadoCuenta:()=>verEstadoCuenta(id),
    nuevaOT:()=>formOT(),editOT:()=>formOT(id),comanda:()=>descargarComanda(id),
    nuevoEnvio:()=>formEnvio(),editEnvio:()=>formEnvio(id),firmar:()=>openFirma(id),verComp:()=>verComprobante(id),
    enRuta:async()=>{const e=S.envios.find(x=>x.id===id);const n={...e,estado:'En ruta'};upsertLocal('envios',n);render();await save('envios',n)},
    excel:()=>exportarExcel(),linkFirma:()=>linkFirma(id),nuevaSol:()=>formSol(),editSol:()=>formSol(id),facturaSol:()=>formFacturaSol(id),otDesdeSol:()=>otDesdeSol(id),envDesdeSol:()=>envDesdeSol(id)
  }[b.dataset.act]||(()=>{}))()});
}

// ---------- Modal ----------
function sheet(title,body,foot){
  $('#modal').innerHTML=`<div class="overlay"><div class="sheet"><div class="hd"><b>${title}</b><button class="x" id="mx">×</button></div><div class="bd">${body}${foot?'<div style="margin-top:16px;display:grid;gap:8px">'+foot+'</div>':''}</div></div></div>`;
  $('#mx').onclick=close;$('.overlay').onclick=e=>{if(e.target.classList.contains('overlay'))close()};
}
function close(){$('#modal').innerHTML=''}
const opts=(arr,sel)=>arr.map(([v,l])=>`<option value="${esc(v)}" ${v===sel?'selected':''}>${esc(l)}</option>`).join('');
function terceroPicker(sel,tipo){
  const list=S.terceros.filter(t=>!tipo||t.tipo===tipo||t.tipo==='ambos').sort((a,b)=>a.nombre.localeCompare(b.nombre));
  return `<select id="f_ter"><option value="">— Selecciona —</option>${opts(list.map(t=>[t.id,t.nombre]),sel)}<option value="__new">+ Nuevo contacto…</option></select>
  <div id="newTer" style="display:none" class="g2"><div><label>Nombre</label><input id="f_tn"></div><div><label>WhatsApp</label><input id="f_tt" inputmode="tel" placeholder="3001234567"></div></div>`}
function bindPicker(){const s=$('#f_ter');if(s)s.onchange=()=>{$('#newTer').style.display=s.value==='__new'?'grid':'none'}}
async function resolveTercero(tipo){const v=$('#f_ter').value;if(v!=='__new')return v;const n=$('#f_tn').value.trim();if(!n){toast('Escribe el nombre del contacto');return null}
  const t={id:uid(),nombre:n,tel:$('#f_tt').value.trim(),tipo};upsertLocal('terceros',t);await save('terceros',t);return t.id}

// ---------- Formularios: Contactos ----------
function formTercero(id){const t=id?S.terceros.find(x=>x.id===id):{tipo:'cliente'};
  sheet(id?'Editar contacto':'Nuevo contacto',`<label>Nombre / Razón social</label><input id="t_n" value="${esc(t.nombre)}">
  <div class="g2"><div><label>Tipo</label><select id="t_tipo">${opts([['cliente','Cliente'],['proveedor','Proveedor'],['ambos','Ambos']],t.tipo)}</select></div><div><label>NIT / CC</label><input id="t_nit" value="${esc(t.nit)}"></div></div>
  <div class="g2"><div><label>WhatsApp</label><input id="t_tel" inputmode="tel" value="${esc(t.tel)}" placeholder="3001234567"></div><div><label>Ciudad</label><input id="t_city" value="${esc(t.ciudad)}"></div></div>
  <label>Dirección de entrega</label><input id="t_dir" value="${esc(t.dir)}">
  <label class="check" style="text-transform:none;font-weight:500;color:var(--ink)"><input type="checkbox" id="t_gr" ${t.grande?'checked':''}> Gran cliente (despachos con firma de recibido)</label>`,
  `<button class="btn pri big" id="t_ok">Guardar</button>${id?'<button class="btn danger big" id="t_del">Eliminar contacto</button>':''}`);
  $('#t_ok').onclick=async()=>{const n=$('#t_n').value.trim();if(!n)return toast('Falta el nombre');const o={...t,id:t.id||uid(),nombre:n,tipo:$('#t_tipo').value,nit:$('#t_nit').value.trim(),tel:$('#t_tel').value.trim(),ciudad:$('#t_city').value.trim(),dir:$('#t_dir').value.trim(),grande:$('#t_gr').checked};upsertLocal('terceros',o);close();render();await save('terceros',o)};
  if(id)$('#t_del').onclick=async()=>{if(S.cuentas.some(c=>c.tercero===id)||S.ots.some(o=>o.cliente===id))return toast('Tiene cuentas u órdenes asociadas');S.terceros=S.terceros.filter(x=>x.id!==id);close();render();await del('terceros',id)};
}
function verEstadoCuenta(id){const t=ter(id);const cs=S.cuentas.filter(c=>c.tercero===id&&saldo(c)>0).sort((a,b)=>(a.vence||'').localeCompare(b.vence||''));
  const tot=cs.filter(c=>c.tipo==='cobrar').reduce((a,c)=>a+saldo(c),0);
  const txt=`*Estado de cuenta · E&D Global*\nCliente: ${t.nombre}\nFecha: ${fdate(hoy())}\n\n${cs.filter(c=>c.tipo==='cobrar').map(c=>`• ${c.concepto||''}${c.doc?' ('+c.doc+')':''} · vence ${fdate(c.vence)} · saldo ${fmt(saldo(c))}`).join('\n')||'Sin saldos pendientes.'}\n\n*Total pendiente: ${fmt(tot)}*`;
  sheet('Estado de cuenta',`<div class="t" style="font-weight:700;font-size:17px">${esc(t.nombre)}</div><div class="card list-mini" style="margin-top:10px">${cs.map(c=>`<div><span>${c.tipo==='cobrar'?'Cobrar':'Pagar'} · ${esc(c.concepto||'')}<br><span class="muted">${fdate(c.vence)}</span></span><span>${fmt(saldo(c))}</span></div>`).join('')||'<div>Sin saldos pendientes</div>'}</div><div class="calc"><div class="tot"><span>Total por cobrar</span><span>${fmt(tot)}</span></div></div>`,
  `<a class="btn wa big" target="_blank" rel="noopener" href="${waLink(txt,t.tel)}">Enviar por WhatsApp</a><button class="btn big" id="ec_cp">Copiar texto</button>`);$('#ec_cp').onclick=()=>copy(txt)}

// ---------- Formularios: Cuentas ----------
function formCuenta(id){const c=id?S.cuentas.find(x=>x.id===id):{tipo:cuentasSeg==='pagar'?'pagar':'cobrar',vence:hoy(),recur:'unica'};
  sheet(id?'Editar cuenta':'Nueva cuenta',`<div class="seg" id="c_tipo">${[['cobrar','Me deben (cobrar)'],['pagar','Debo (pagar)']].map(([k,l])=>`<button class="${c.tipo===k?'on':''}" data-v="${k}">${l}</button>`).join('')}</div>
  <label>Cliente / Proveedor</label>${terceroPicker(c.tercero)}
  <label>Concepto</label><input id="c_con" value="${esc(c.concepto)}" placeholder="Ej: Venta chatarra cobre, arriendo bodega, préstamo…">
  <div class="g2"><div><label>Monto total</label><input id="c_mon" inputmode="numeric" value="${c.monto||''}"></div><div><label>Factura / Doc.</label><input id="c_doc" value="${esc(c.doc)}"></div></div>
  <div class="g2"><div><label>Vence</label><input type="date" id="c_ven" value="${c.vence||''}"></div><div><label>Se repite</label><select id="c_rec">${opts(Object.entries(RECUR),c.recur||'unica')}</select></div></div>
  <label>Notas</label><textarea id="c_not">${esc(c.notas)}</textarea>
  <p class="muted">Si se repite, al quedar pagada se crea automáticamente la del siguiente período.</p>`,
  `<button class="btn pri big" id="c_ok">Guardar</button>${id?'<button class="btn danger big" id="c_del">Eliminar</button>':''}`);
  let tipo=c.tipo;document.querySelectorAll('#c_tipo button').forEach(b=>b.onclick=()=>{tipo=b.dataset.v;document.querySelectorAll('#c_tipo button').forEach(x=>x.classList.toggle('on',x===b))});bindPicker();
  $('#c_ok').onclick=async()=>{const tid=await resolveTercero(tipo==='cobrar'?'cliente':'proveedor');if(!tid)return toast('Elige el cliente o proveedor');const m=num($('#c_mon').value);if(m<=0)return toast('Escribe el monto');
    const o={...c,id:c.id||uid(),tipo,tercero:tid,concepto:$('#c_con').value.trim(),monto:m,doc:$('#c_doc').value.trim(),vence:$('#c_ven').value,recur:$('#c_rec').value,notas:$('#c_not').value.trim(),abonos:c.abonos||[],creada:c.creada||hoy()};
    upsertLocal('cuentas',o);cuentasSeg=tipo;close();render();await save('cuentas',o)};
  if(id)$('#c_del').onclick=async()=>{S.cuentas=S.cuentas.filter(x=>x.id!==id);close();render();await del('cuentas',id)};
}
function formAbono(id){const c=S.cuentas.find(x=>x.id===id);
  sheet(c.tipo==='cobrar'?'Registrar abono':'Registrar pago',`<div class="muted">${esc(ter(c.tercero).nombre)} · ${esc(c.concepto||'')}</div><div class="calc"><div><span>Total</span><span>${fmt(c.monto)}</span></div><div><span>Abonado</span><span>${fmt(pagado(c))}</span></div><div class="tot"><span>Saldo</span><span>${fmt(saldo(c))}</span></div></div>
  <div class="g2"><div><label>Valor</label><input id="a_m" inputmode="numeric" value="${saldo(c)}"></div><div><label>Fecha</label><input type="date" id="a_f" value="${hoy()}"></div></div>
  <label>Medio de pago</label><select id="a_med">${opts([['Transferencia','Transferencia'],['Efectivo','Efectivo'],['Nequi/Daviplata','Nequi / Daviplata'],['Cheque','Cheque'],['Cruce de cuentas','Cruce de cuentas']],'Transferencia')}</select>
  ${(c.abonos||[]).length?`<h3>Historial</h3><div class="card list-mini">${c.abonos.map(a=>`<div><span>${fdate(a.fecha)} · ${esc(a.medio||'')}</span><span>${fmt(a.monto)}</span></div>`).join('')}</div>`:''}`,
  `<button class="btn pri big" id="a_ok">Guardar</button>`);
  $('#a_ok').onclick=async()=>{const m=num($('#a_m').value);if(m<=0)return toast('Valor inválido');
    const o={...c,abonos:[...(c.abonos||[]),{monto:m,fecha:$('#a_f').value||hoy(),medio:$('#a_med').value}]};upsertLocal('cuentas',o);close();render();
    const ok=await save('cuentas',o);
    if(ok&&saldo(o)<=0&&o.recur&&o.recur!=='unica'&&!o.siguiente){const nx={id:uid(),tipo:o.tipo,tercero:o.tercero,concepto:o.concepto,monto:o.monto,doc:'',vence:sumaFecha(o.vence,o.recur),recur:o.recur,notas:o.notas||'',abonos:[],creada:hoy()};
      upsertLocal('cuentas',nx);const o2={...o,siguiente:nx.id};upsertLocal('cuentas',o2);render();await save('cuentas',nx);await save('cuentas',o2);toast('Creada la cuenta del siguiente período')}};
}

// ---------- Formularios: OT ----------
function formOT(id,pre){const o=id?JSON.parse(JSON.stringify(S.ots.find(x=>x.id===id))):{estado:'Recibida',prioridad:'Normal',entrega:'',materiales:[],tarifa:20000,horas:0,otros:0,...(pre||{})};
  o.materiales=(o.materiales||[]).map(l=>({desc:lineDesc(l),cant:l.cant,und:l.und||'',costoU:l.costoU}));
  const solOpts=S.solicitudes.filter(s=>s.estado!=='Cancelada'&&(!['Entregada'].includes(s.estado)||s.id===o.sol)).map(s=>[s.id,`SOL-${pad(s.num)} · ${ter(s.cliente).nombre}${s.factura?' · Fac. '+s.factura:''}`]);
  sheet(id?`OT-${pad(o.num)}`:'Nueva orden de trabajo',`
  <label>Cliente</label>${terceroPicker(o.cliente)}
  <label>Solicitud vinculada</label><select id="o_sol"><option value="">— Ninguna —</option>${opts(solOpts,o.sol)}</select>
  <label>Trabajo a realizar</label><input id="o_tr" value="${esc(o.trabajo)}" placeholder="Ej: Estructura metálica para tolva 2x1.5 m">
  <label>Especificaciones (medidas, material, acabado, planos)</label><textarea id="o_sp">${esc(o.specs)}</textarea>
  <div class="g2"><div><label>Prioridad</label><select id="o_pr">${opts([['Normal','Normal'],['Alta','Alta'],['Urgente','Urgente']],o.prioridad)}</select></div><div><label>Fecha entrega</label><input type="date" id="o_en" value="${o.entrega||''}"></div></div>
  <div class="g2"><div><label>Responsable</label><input id="o_re" value="${esc(o.resp)}" placeholder="Soldador / líder"></div><div><label>Estado</label><select id="o_es">${opts(ETAPAS.map(e=>[e,e]),o.estado)}</select></div></div>
  <h3>Materiales</h3><div class="muted" style="margin-bottom:6px">Descripción · cant. · und · costo unit.</div>
  <div id="o_lines"></div><button class="btn" id="o_add" type="button">+ Agregar material</button>
  <p class="muted">Recuerda descontar estos materiales del inventario en Simple Invoice.</p>
  <h3>Mano de obra y otros</h3>
  <div class="g3" style="grid-template-columns:1fr 1fr 1fr"><div><label>Horas</label><input id="o_h" inputmode="decimal" value="${o.horas||''}"></div><div><label>Valor hora</label><input id="o_t" inputmode="numeric" value="${o.tarifa||''}"></div><div><label>Otros costos</label><input id="o_ot" inputmode="numeric" value="${o.otros||''}" placeholder="gas, discos…"></div></div>
  <label>Precio de venta acordado</label><input id="o_pv" inputmode="numeric" value="${o.precio||''}">
  <div class="calc" id="o_calc"></div>`,
  `<button class="btn pri big" id="o_ok">Guardar orden</button>
   ${id?`<a class="btn wa big" target="_blank" rel="noopener" href="${waLink(textoOT(o))}">Enviar al grupo de WhatsApp</a><button class="btn big" id="o_com">Imprimir comanda</button><button class="btn danger big" id="o_del">Eliminar orden</button>`:''}`);
  bindPicker();
  const drawLines=()=>{$('#o_lines').innerHTML=o.materiales.map((l,i)=>`<div class="line4"><input data-li="${i}" data-k="desc" value="${esc(l.desc)}" placeholder="Ej: Lámina HR 1/4"><input data-li="${i}" data-k="cant" inputmode="decimal" value="${l.cant??''}" placeholder="Cant."><input data-li="${i}" data-k="und" value="${esc(l.und)}" placeholder="und"><input data-li="${i}" data-k="costoU" inputmode="numeric" value="${l.costoU??''}" placeholder="$ unit."><button class="mini" data-rm="${i}" type="button">×</button></div>`).join('');
    document.querySelectorAll('#o_lines [data-li]').forEach(el=>el.oninput=()=>{const k=el.dataset.k;o.materiales[+el.dataset.li][k]=(k==='cant'||k==='costoU')?num(el.value):el.value;calc()});
    document.querySelectorAll('#o_lines [data-rm]').forEach(b=>b.onclick=()=>{o.materiales.splice(+b.dataset.rm,1);drawLines();calc()})};
  const read=()=>{o.horas=num($('#o_h').value);o.tarifa=num($('#o_t').value);o.otros=num($('#o_ot').value);o.precio=num($('#o_pv').value)};
  const calc=()=>{read();const c=costosOT(o);$('#o_calc').innerHTML=`<div><span>Materiales</span><span>${fmt(c.mats)}</span></div><div><span>Mano de obra</span><span>${fmt(c.mo)}</span></div><div><span>Otros</span><span>${fmt(c.otros)}</span></div><div class="tot"><span>Costo de producción</span><span>${fmt(c.total)}</span></div>${c.precio?`<div><span>Precio venta</span><span>${fmt(c.precio)}</span></div><div style="font-weight:700;color:${c.margen>=0?'var(--ok)':'var(--bad)'}"><span>Margen</span><span>${fmt(c.margen)} (${c.pct.toFixed(1)}%)</span></div>`:''}`};
  drawLines();calc();['#o_h','#o_t','#o_ot','#o_pv'].forEach(s=>$(s).oninput=calc);
  $('#o_add').onclick=()=>{o.materiales.push({desc:'',cant:1,und:'und',costoU:''});drawLines();calc()};
  $('#o_ok').onclick=async()=>{const tid=await resolveTercero('cliente');if(!tid)return toast('Elige el cliente');const tr=$('#o_tr').value.trim();if(!tr)return toast('Describe el trabajo');read();
    const n={...o,id:o.id||uid(),num:o.num||nextNum('ots'),cliente:tid,sol:$('#o_sol').value,trabajo:tr,specs:$('#o_sp').value.trim(),prioridad:$('#o_pr').value,entrega:$('#o_en').value,resp:$('#o_re').value.trim(),estado:$('#o_es').value,materiales:o.materiales.filter(l=>String(l.desc).trim()),creada:o.creada||hoy()};
    upsertLocal('ots',n);close();tab='taller';render();if(await save('ots',n)){toast(`OT-${pad(n.num)} guardada`);await avanzarSol(n.sol,'En proceso');if(n.estado==='Lista')await avanzarSol(n.sol,'Lista');render()}};
  if($('#o_com'))$('#o_com').onclick=()=>descargarComanda(o.id);
  if($('#o_del'))$('#o_del').onclick=async()=>{S.ots=S.ots.filter(x=>x.id!==o.id);close();render();await del('ots',o.id)};
}

// ---------- Documentos descargables ----------
const docCSS=`body{font-family:Arial,sans-serif;color:#111;max-width:760px;margin:24px auto;padding:0 18px}h1{font-size:22px;margin:0}.hd{display:flex;justify-content:space-between;border-bottom:3px solid #e8641c;padding-bottom:10px;margin-bottom:14px}.big{font-size:28px;font-weight:bold}table{width:100%;border-collapse:collapse;margin:10px 0}td,th{border:1px solid #999;padding:7px;text-align:left;font-size:14px}th{background:#eee}.box{border:1px solid #999;padding:10px;min-height:50px;margin:6px 0;white-space:pre-wrap}.chk td{height:34px}.f{display:flex;gap:30px;margin-top:40px}.f div{flex:1;border-top:1px solid #000;padding-top:4px;font-size:12px;text-align:center}@media print{body{margin:0}}`;
function descargarComanda(id){const o=S.ots.find(x=>x.id===id);const t=ter(o.cliente);
  const mats=(o.materiales||[]).map(l=>`<tr><td>${esc(lineDesc(l))}</td><td>${l.cant} ${esc(l.und||'')}</td><td></td></tr>`).join('')||'<tr><td colspan="3">—</td></tr>';const so=o.sol?sol(o.sol):null;
  const html=`<!DOCTYPE html><html><head><meta charset="utf-8"><title>OT-${pad(o.num)}</title><style>${docCSS}</style></head><body>
  <div class="hd"><div><h1>E&amp;D GLOBAL</h1><div>Orden de trabajo · Taller</div></div><div style="text-align:right"><div class="big">OT-${pad(o.num)}</div><div>${o.prioridad&&o.prioridad!=='Normal'?'<b style="color:#c0392b">PRIORIDAD '+esc(o.prioridad.toUpperCase())+'</b>':''}</div></div></div>
  <table><tr><th>Cliente</th><td>${esc(t.nombre)}</td><th>Fecha</th><td>${fdate(o.creada||hoy())}</td></tr><tr><th>Responsable</th><td>${esc(o.resp||'')}</td><th>Entrega</th><td><b>${fdate(o.entrega)}</b></td></tr>${so?`<tr><th>Solicitud</th><td>SOL-${pad(so.num)}</td><th>Factura</th><td>${esc(so.factura||'—')}</td></tr>`:''}</table>
  <b>Trabajo a realizar</b><div class="box">${esc(o.trabajo||'')}</div><b>Especificaciones</b><div class="box">${esc(o.specs||'')}</div>
  <b>Materiales</b><table><tr><th>Material</th><th>Cantidad</th><th>Entregado ✓</th></tr>${mats}</table>
  <b>Avance</b><table class="chk"><tr><th>Etapa</th><th>Fecha</th><th>Responsable</th><th>Firma</th></tr>${['Corte','Armado / soldadura','Pulido','Pintura','Control de calidad'].map(e=>`<tr><td>${e}</td><td></td><td></td><td></td></tr>`).join('')}</table>
  <b>Horas trabajadas / observaciones</b><div class="box" style="min-height:70px"></div>
  <div class="f"><div>Jefe de taller</div><div>Control de calidad</div></div></body></html>`;
  guardarArchivo(`OT-${pad(o.num)}.html`,html)}

// ---------- Formularios: Envíos ----------
function formEnvio(id,pre){const e=id?JSON.parse(JSON.stringify(S.envios.find(x=>x.id===id))):{estado:'Preparando',fecha:hoy(),items:[{desc:'',cant:1,und:'und'}],...(pre||{})};
  const ro=e.estado==='Entregado';
  sheet(id?`ENV-${pad(e.num)}`:'Nueva orden de envío',`
  <label>Cliente</label>${ro?`<div><b>${esc(ter(e.cliente).nombre)}</b></div>`:terceroPicker(e.cliente)}
  <label>Solicitud (opcional)</label><select id="e_sol" ${ro?'disabled':''}><option value="">— Ninguna —</option>${opts(S.solicitudes.filter(s=>!['Entregada','Cancelada'].includes(s.estado)||s.id===e.sol).map(s=>[s.id,`SOL-${pad(s.num)} · ${ter(s.cliente).nombre}${s.factura?' · Fac. '+s.factura:''}`]),e.sol)}</select>
  <label>Orden de trabajo (opcional)</label><select id="e_ot" ${ro?'disabled':''}><option value="">— Ninguna —</option>${opts(S.ots.filter(o=>o.estado!=='Entregada'||o.id===e.ot).map(o=>[o.id,`OT-${pad(o.num)} · ${ter(o.cliente).nombre} · ${o.trabajo||''}`]),e.ot)}</select>
  <label>Dirección de entrega</label><input id="e_dir" value="${esc(e.dir)}" ${ro?'disabled':''}>
  <div class="g2"><div><label>Fecha despacho</label><input type="date" id="e_f" value="${e.fecha||''}" ${ro?'disabled':''}></div><div><label>Contacto que recibe</label><input id="e_ct" value="${esc(e.contacto)}" ${ro?'disabled':''}></div></div>
  <div class="g2"><div><label>Conductor</label><input id="e_co" value="${esc(e.conductor)}" ${ro?'disabled':''}></div><div><label>Placa</label><input id="e_pl" value="${esc(e.placa)}" ${ro?'disabled':''}></div></div>
  <h3>Mercancía</h3><div id="e_items"></div>${ro?'':'<button class="btn" id="e_add" type="button">+ Agregar ítem</button>'}
  <label>Observaciones</label><textarea id="e_obs" ${ro?'disabled':''}>${esc(e.obs)}</textarea>`,
  ro?`<button class="btn dark big" id="e_comp">Ver comprobante firmado</button>`:`<button class="btn pri big" id="e_ok">Guardar envío</button>${id?'<button class="btn danger big" id="e_del">Eliminar</button>':''}`);
  if(!ro){bindPicker();const ts=$('#f_ter');ts.addEventListener('change',()=>{const t=S.terceros.find(x=>x.id===ts.value);if(t&&t.dir&&!$('#e_dir').value)$('#e_dir').value=t.dir})}
  const draw=()=>{$('#e_items').innerHTML=e.items.map((it,i)=>ro?`<div class="line3"><span>${esc(it.desc)}</span><span>${it.cant}</span><span>${esc(it.und)}</span><span></span></div>`:
    `<div class="line3"><input data-i="${i}" data-k="desc" value="${esc(it.desc)}" placeholder="Descripción"><input data-i="${i}" data-k="cant" inputmode="decimal" value="${it.cant??''}" placeholder="Cant."><input data-i="${i}" data-k="und" value="${esc(it.und)}" placeholder="und/kg"><button class="mini" data-rm="${i}" type="button">×</button></div>`).join('');
    document.querySelectorAll('#e_items [data-i]').forEach(el=>el.oninput=()=>{e.items[+el.dataset.i][el.dataset.k]=el.dataset.k==='cant'?num(el.value):el.value});
    document.querySelectorAll('#e_items [data-rm]').forEach(b=>b.onclick=()=>{e.items.splice(+b.dataset.rm,1);draw()})};draw();
  if(ro){$('#e_comp').onclick=()=>verComprobante(e.id);return}
  $('#e_add').onclick=()=>{e.items.push({desc:'',cant:1,und:'und'});draw()};
  $('#e_ok').onclick=async()=>{const tid=await resolveTercero('cliente');if(!tid)return toast('Elige el cliente');const items=e.items.filter(i=>i.desc.trim());if(!items.length)return toast('Agrega al menos un ítem');
    const n={...e,id:e.id||uid(),num:e.num||nextNum('envios'),cliente:tid,sol:$('#e_sol').value,ot:$('#e_ot').value,dir:$('#e_dir').value.trim(),fecha:$('#e_f').value,contacto:$('#e_ct').value.trim(),conductor:$('#e_co').value.trim(),placa:$('#e_pl').value.trim().toUpperCase(),items,obs:$('#e_obs').value.trim()};
    upsertLocal('envios',n);close();tab='envios';render();if(await save('envios',n))toast(`ENV-${pad(n.num)} guardado`)};
  if(id)$('#e_del').onclick=async()=>{S.envios=S.envios.filter(x=>x.id!==id);close();render();await del('envios',id)};
}

// ---------- Firma de recibido ----------
function openFirma(id){const e=S.envios.find(x=>x.id===id);const t=ter(e.cliente);
  sheet(`Recibido · ENV-${pad(e.num)}`,`<div class="muted">Entregue el celular a la persona que recibe.</div>
  <div class="card" style="margin-top:10px"><div class="t">${esc(t.nombre)}</div><div class="s">${esc(e.dir||'')}</div>
  <div class="list-mini" style="margin-top:8px">${e.items.map(i=>`<div><span>${esc(i.desc)}</span><span><b>${i.cant} ${esc(i.und||'')}</b></span></div>`).join('')}</div></div>
  <div class="g2"><div><label>Nombre de quien recibe</label><input id="r_n" value="${esc(e.contacto)}"></div><div><label>Cédula</label><input id="r_cc" inputmode="numeric"></div></div>
  <label>Observaciones / novedades</label><input id="r_obs" placeholder="Ej: Recibido conforme / falta 1 ítem">
  <label>Firma</label><canvas class="sig" id="r_sig"></canvas><div class="row" style="justify-content:space-between;margin-top:4px"><span class="muted">Firme con el dedo dentro del recuadro</span><button class="btn" id="r_clr" type="button">Borrar</button></div>
  <label class="check" style="text-transform:none;font-weight:500;color:var(--ink)"><input type="checkbox" id="r_ok1"> Confirmo que recibí la mercancía descrita en las cantidades indicadas.</label>`,
  `<button class="btn pri big" id="r_ok">Confirmar recibido</button>`);
  const cv=$('#r_sig'),r=window.devicePixelRatio||1;cv.width=cv.clientWidth*r;cv.height=cv.clientHeight*r;const ctx=cv.getContext('2d');ctx.scale(r,r);ctx.lineWidth=2.4;ctx.lineCap='round';ctx.lineJoin='round';ctx.strokeStyle='#111';
  let drawing=false,signed=false,last=null;const pos=ev=>{const b=cv.getBoundingClientRect();return {x:ev.clientX-b.left,y:ev.clientY-b.top}};
  cv.onpointerdown=ev=>{drawing=true;last=pos(ev);cv.setPointerCapture(ev.pointerId)};
  cv.onpointermove=ev=>{if(!drawing)return;const p=pos(ev);ctx.beginPath();ctx.moveTo(last.x,last.y);ctx.lineTo(p.x,p.y);ctx.stroke();last=p;signed=true};
  cv.onpointerup=cv.onpointercancel=()=>{drawing=false};
  $('#r_clr').onclick=()=>{ctx.clearRect(0,0,cv.width,cv.height);signed=false};
  $('#r_ok').onclick=async()=>{const n=$('#r_n').value.trim();if(!n)return toast('Escriba el nombre de quien recibe');if(!signed)return toast('Falta la firma');if(!$('#r_ok1').checked)return toast('Marque la confirmación');
    const out=document.createElement('canvas');out.width=500;out.height=Math.round(500*cv.height/cv.width);const o2=out.getContext('2d');o2.fillStyle='#fff';o2.fillRect(0,0,out.width,out.height);o2.drawImage(cv,0,0,out.width,out.height);
    const ne={...e,estado:'Entregado',recibe:n,cc:$('#r_cc').value.trim(),obsRecibo:$('#r_obs').value.trim(),firma:out.toDataURL('image/jpeg',0.7),fechaRecibido:new Date().toISOString()};
    upsertLocal('envios',ne);close();envFiltro='entregados';tab='envios';render();
    if(await save('envios',ne)){toast('Entrega confirmada');if(ne.ot){const o=S.ots.find(x=>x.id===ne.ot);if(o&&o.estado!=='Entregada'){const no={...o,estado:'Entregada'};upsertLocal('ots',no);await save('ots',no)}}await avanzarSol(ne.sol,'Entregada');verComprobante(ne.id)}};
}
function htmlComprobante(e,forFile){const t=ter(e.cliente);
  return `${forFile?`<!DOCTYPE html><html><head><meta charset="utf-8"><title>Comprobante ENV-${pad(e.num)}</title><style>${docCSS}</style></head><body>`:''}
  <div class="hd" ${forFile?'':'style="display:flex;justify-content:space-between;border-bottom:3px solid var(--acc);padding-bottom:8px;margin-bottom:10px"'}><div><b style="font-size:18px">E&amp;D GLOBAL</b><div class="muted">Comprobante de entrega</div></div><div style="text-align:right"><b style="font-size:20px">ENV-${pad(e.num)}</b><div class="muted">${new Date(e.fechaRecibido).toLocaleString('es-CO',{dateStyle:'medium',timeStyle:'short'})}</div></div></div>
  <div><b>Cliente:</b> ${esc(t.nombre)}${t.nit?' · NIT '+esc(t.nit):''}</div><div><b>Dirección:</b> ${esc(e.dir||'')}</div>${e.conductor?`<div><b>Conductor:</b> ${esc(e.conductor)} ${e.placa?'· '+esc(e.placa):''}</div>`:''}
  <table style="width:100%;border-collapse:collapse;margin:10px 0">${forFile?'':''}<tr><th style="text-align:left;border-bottom:1px solid #ccc;padding:6px 0">Descripción</th><th style="text-align:right;border-bottom:1px solid #ccc">Cantidad</th></tr>${e.items.map(i=>`<tr><td style="padding:6px 0;border-bottom:1px solid #eee">${esc(i.desc)}</td><td style="text-align:right;border-bottom:1px solid #eee">${i.cant} ${esc(i.und||'')}</td></tr>`).join('')}</table>
  ${e.obsRecibo?`<div><b>Observaciones:</b> ${esc(e.obsRecibo)}</div>`:''}
  <div style="margin-top:12px"><b>Recibido por:</b> ${esc(e.recibe)}${e.cc?' · CC '+esc(e.cc):''}</div><img class="sigimg" src="${e.firma}" alt="Firma" style="max-width:100%;margin-top:6px;border:1px solid #ccc;border-radius:6px">
  ${forFile?'</body></html>':''}`}
function verComprobante(id){const e=S.envios.find(x=>x.id===id);const t=ter(e.cliente);
  sheet('Comprobante de entrega',`<div class="card">${htmlComprobante(e,false)}</div>`,
  `<a class="btn wa big" target="_blank" rel="noopener" href="${waLink(textoRecibido(e),t.tel)}">Enviar confirmación por WhatsApp</a><button class="btn big" id="cp_dl">Imprimir o guardar PDF</button>`);
  $('#cp_dl').onclick=()=>guardarArchivo(`Comprobante-ENV-${pad(e.num)}.html`,htmlComprobante(e,true))}


// ---------- Enlace público de firma ----------
function token(){const a=new Uint8Array(18);crypto.getRandomValues(a);return Array.from(a,b=>b.toString(16).padStart(2,'0')).join('')}
async function linkFirma(id){const e=S.envios.find(x=>x.id===id);const t=ter(e.cliente);
  let tk=e.token;
  if(!tk){tk=token();
    const pub={envioId:e.id,num:e.num,cliente:t.nombre,dir:e.dir||'',fecha:e.fecha||'',conductor:e.conductor||'',placa:e.placa||'',items:(e.items||[]).map(i=>({desc:String(i.desc),cant:num(i.cant),und:String(i.und||'')})),estado:'pendiente',creado:hoy()};
    try{await setDoc(doc(FS,'firmas',tk),pub)}catch(err){return toast('No se pudo crear el enlace')}
    const n={...e,token:tk};upsertLocal('envios',n);await save('envios',n)}
  const url=`${location.origin}/firma.html?t=${tk}`;
  const msg=`Hola ${t.nombre}, E&D Global le comparte el comprobante de su entrega *ENV-${pad(e.num)}*. Al recibir la mercancía, por favor confírmelo y firme aquí:\n${url}`;
  sheet('Enlace de firma para el cliente',`<p class="muted">El cliente abre el enlace, revisa la mercancía y firma desde su celular. No necesita cuenta y solo ve esta entrega.</p>
  <input readonly value="${esc(url)}" onclick="this.select()">`,
  `<a class="btn wa big" target="_blank" rel="noopener" href="${waLink(msg,t.tel)}">Enviar por WhatsApp</a><button class="btn big" id="lf_cp">Copiar enlace</button>`);
  $('#lf_cp').onclick=()=>copy(url)}
// Cuando el cliente firma por el enlace, se pasa la firma al envío
async function syncFirmas(list){
  for(const f of list){if(f.estado!=='firmado')continue;const e=S.envios.find(x=>x.id===f.envioId);if(!e||e.estado==='Entregado')continue;
    const ts=f.fechaRecibido&&f.fechaRecibido.toDate?f.fechaRecibido.toDate().toISOString():new Date().toISOString();
    const ne={...e,estado:'Entregado',recibe:f.recibe,cc:f.cc||'',obsRecibo:f.obs||'',firma:f.firma,fechaRecibido:ts,firmadoPorEnlace:true};
    upsertLocal('envios',ne);if(await save('envios',ne)){toast(`${f.cliente} firmó ENV-${pad(e.num)}`);
      if(ne.ot){const o=S.ots.find(x=>x.id===ne.ot);if(o&&o.estado!=='Entregada'){const no={...o,estado:'Entregada'};upsertLocal('ots',no);await save('ots',no)}}
      await avanzarSol(ne.sol,'Entregada');render()}}}

// ---------- Ajustes: usuarios, exportar, importar ----------
let USERS=[];
function openAjustes(){
  const admin=ROLE==='admin';
  sheet('Ajustes',`<div class="card"><div class="t">${esc(ME.displayName||ME.email)}</div><div class="s">${esc(ME.email)} · ${ROLES[ROLE]||ROLE}</div></div>
  ${admin?`<h3>Usuarios autorizados</h3><div id="u_list" class="card list-mini">${USERS.map(u=>`<div><span>${esc(u.nombre||u.id)}<br><span class="muted">${esc(u.id)}</span></span><span><select data-urol="${esc(u.id)}" style="width:auto;padding:5px">${opts(Object.entries(ROLES),u.rol)}</select> <button class="btn ${u.activo?'':'danger'}" data-uact="${esc(u.id)}">${u.activo?'Activo':'Inactivo'}</button></span></div>`).join('')||'<div>Sin usuarios</div>'}</div>
  <div class="g2"><div><label>Correo de Google</label><input id="u_em" type="email" placeholder="persona@gmail.com"></div><div><label>Rol</label><select id="u_rol">${opts(Object.entries(ROLES),'taller')}</select></div></div>
  <label>Nombre</label><input id="u_nom"><div style="margin-top:8px"><button class="btn pri" id="u_add">Autorizar usuario</button></div>
  <h3>Datos</h3><div class="acts"><button class="btn" id="x_exp">Exportar copia (JSON)</button><label class="btn" style="margin:0;text-transform:none;font-size:13px;letter-spacing:0;color:var(--ink)">Importar JSON<input type="file" id="x_imp" accept=".json,application/json" style="display:none"></label></div>
  <p class="muted">Importar sirve para traer los datos de la versión anterior. Los registros con el mismo identificador se sobrescriben.</p>`:''}
  <p class="muted">Versión ${VERSION}</p>`,`<button class="btn big danger" id="lo">Cerrar sesión</button>`);
  $('#lo').onclick=()=>signOut(auth);
  if(!admin)return;
  document.querySelectorAll('[data-urol]').forEach(s=>s.onchange=async()=>{const u=USERS.find(x=>x.id===s.dataset.urol);try{await setDoc(doc(FS,'usuarios',u.id),{...strip(u),rol:s.value});toast('Rol actualizado')}catch(e){toast('No se pudo actualizar')}});
  document.querySelectorAll('[data-uact]').forEach(b=>b.onclick=async()=>{const u=USERS.find(x=>x.id===b.dataset.uact);if(u.id===ME.email)return toast('No puedes desactivarte a ti mismo');try{await setDoc(doc(FS,'usuarios',u.id),{...strip(u),activo:!u.activo});openAjustes()}catch(e){toast('No se pudo actualizar')}});
  $('#u_add').onclick=async()=>{const em=$('#u_em').value.trim().toLowerCase();if(!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(em))return toast('Correo inválido');
    try{await setDoc(doc(FS,'usuarios',em),{rol:$('#u_rol').value,nombre:$('#u_nom').value.trim(),activo:true,creado:hoy()});toast('Usuario autorizado');setTimeout(openAjustes,400)}catch(e){toast('No se pudo guardar')}};
  $('#x_exp').onclick=()=>{const data={app:'ed-global-ops',version:VERSION,exportado:new Date().toISOString(),...Object.fromEntries(COLS.map(k=>[k,S[k]]))};descargar(`ed-global-respaldo-${hoy()}.json`,JSON.stringify(data,null,1),'application/json')};
  $('#x_imp').onchange=async ev=>{const f=ev.target.files[0];if(!f)return;let data;try{data=JSON.parse(await f.text())}catch(e){return toast('Archivo inválido')}
    let n=0;try{for(const k of COLS){const rows=Array.isArray(data[k])?data[k]:[];for(let i=0;i<rows.length;i+=400){const b=writeBatch(FS);rows.slice(i,i+400).forEach(r=>{if(!r||!r.id)return;const {id,...rest}=r;b.set(doc(FS,k,String(id)),JSON.parse(JSON.stringify(rest)));n++});await b.commit()}}
      toast(`${n} registros importados`);close()}catch(e){toast('Error al importar: '+(e.code||e.message))}};
}
const strip=u=>{const {id,...r}=u;return r};

// ---------- Archivos e impresión ----------
function descargar(nombre,contenido,tipo){const url=URL.createObjectURL(new Blob([contenido],{type:tipo}));const a=document.createElement('a');a.href=url;a.download=nombre;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),5000)}
async function guardarArchivo(nombre,html){
  const w=window.open('','_blank');
  if(w){w.document.open();w.document.write(html.replace('</body>','<script>window.onload=()=>setTimeout(()=>window.print(),300)<\/script></body>'));w.document.close()}
  else descargar(nombre,html,'text/html')}

// ---------- Inicio de sesión ----------
function pantallaLogin(msg){
  $('#nav').innerHTML='';$('#modal').innerHTML='';
  $('#app').innerHTML=`<div style="max-width:380px;margin:40px auto;text-align:center">
   <img src="icons/icon-192.png" alt="" width="84" height="84" style="border-radius:20px">
   <h2 style="justify-content:center;margin-top:14px">Operaciones E&amp;D Global</h2>
   ${msg?`<div class="banner" style="text-align:left">${msg}</div>`:'<p class="muted">Ingresa con la cuenta de Google que autorizó el administrador.</p>'}
   ${ME?`<button class="btn big" id="lo2">Usar otra cuenta</button>`:`<button class="btn dark big" id="li"><svg width="18" height="18" viewBox="0 0 48 48"><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3 0 5.8 1.1 7.9 3l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"/><path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3 0 5.8 1.1 7.9 3l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-7.9l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"/></svg> Ingresar con Google</button>`}
  </div>`;
  if($('#li'))$('#li').onclick=async()=>{const p=new GoogleAuthProvider();p.setCustomParameters({prompt:'select_account'});
    try{await signInWithPopup(auth,p)}catch(e){if(['auth/popup-blocked','auth/operation-not-supported-in-this-environment','auth/cancelled-popup-request'].includes(e.code))await signInWithRedirect(auth,p);else if(e.code!=='auth/popup-closed-by-user')toast('No se pudo ingresar: '+e.code)}};
  if($('#lo2'))$('#lo2').onclick=()=>signOut(auth);
}
let unsubs=[];
function stopSubs(){unsubs.forEach(u=>u());unsubs=[];COLS.forEach(k=>S[k]=[]);USERS=[]}
function iniciarDatos(){
  db=firestoreDb;canWrite=true;bannerMsg='';
  if(!can('admin','ventas'))tab=can('taller')?'taller':'envios';
  $('#gear').style.display='';
  const cols=COLS.filter(k=>k!=='cuentas'||ROLE==='admin');
  const loaded={};const timer=setTimeout(()=>{if(Object.keys(loaded).length<cols.length){$('#sync').textContent='Sin conexión';bannerMsg='Trabajando sin conexión: los cambios se enviarán al recuperar internet.';render()}},10000);
  cols.forEach(k=>unsubs.push(db.collection(k).onSnapshot(snap=>{
    S[k]=snap.docs.map(d=>({id:d.id,...d.data()}));
    if(!snap.metadata.fromCache){loaded[k]=1;if(Object.keys(loaded).length===cols.length){clearTimeout(timer);$('#sync').textContent='● En línea';if(bannerMsg.startsWith('Trabajando'))bannerMsg=''}}
    if(!$('#modal').innerHTML)render();else renderNav();
  },err=>{clearTimeout(timer);$('#sync').textContent='Error';bannerMsg='No se pudieron cargar los datos ('+err.code+').';render()})));
  if(can('admin','ventas','despachos'))unsubs.push(onSnapshot(collection(FS,'firmas'),snap=>syncFirmas(snap.docs.map(d=>({id:d.id,...d.data()})))));
  if(ROLE==='admin')unsubs.push(onSnapshot(collection(FS,'usuarios'),snap=>{USERS=snap.docs.map(d=>({id:d.id,...d.data()}))}));
  render();
}

// ---------- Arranque ----------
window.addEventListener('hashchange',render);
$('#gear').onclick=()=>ME&&ROLE&&openAjustes();
if('serviceWorker' in navigator)navigator.serviceWorker.register('sw.js').catch(()=>{});
getRedirectResult(auth).catch(()=>{});
onAuthStateChanged(auth,async user=>{
  stopSubs();ME=user;ROLE=null;$('#gear').style.display='none';
  if(!user){$('#sync').textContent='';return pantallaLogin()}
  $('#sync').textContent='Verificando…';
  try{const u=await getDoc(doc(FS,'usuarios',user.email.toLowerCase()));
    if(!u.exists()||!u.data().activo){$('#sync').textContent='';return pantallaLogin(`La cuenta <b>${esc(user.email)}</b> no está autorizada todavía. Pide al administrador que la habilite en Ajustes.`)}
    ROLE=u.data().rol;iniciarDatos()}
  catch(e){$('#sync').textContent='';pantallaLogin(e.code==='permission-denied'?`La cuenta <b>${esc(user.email)}</b> no está autorizada todavía. Pide al administrador que la habilite.`:'No se pudo verificar tu acceso. Revisa tu conexión e intenta de nuevo.')}
});
