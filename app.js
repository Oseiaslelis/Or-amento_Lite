const DB_NAME="osk-orcamentos-lite",DB_VERSION=1;
const money=new Intl.NumberFormat("pt-BR",{style:"currency",currency:"BRL"});
const dateFmt=new Intl.DateTimeFormat("pt-BR");
const $=id=>document.getElementById(id);
const esc=value=>String(value??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const uid=prefix=>`${prefix}-${crypto.randomUUID?.()||Date.now().toString(36)+Math.random().toString(36).slice(2)}`;
const clone=value=>structuredClone(value);
const today=()=>new Date().toISOString().slice(0,10);
const isoNow=()=>new Date().toISOString();
const cents=value=>Math.round(Number(value||0)*100);
const fromCents=value=>Number(value||0)/100;
const parseMoney=value=>{
  let raw=String(value??"").replace(/[^\d,.-]/g,"").trim();
  if(!raw)return 0;
  if(raw.includes(","))raw=raw.replace(/\./g,"").replace(",",".");
  else if((raw.match(/\./g)||[]).length>1)raw=raw.replace(/\./g,"");
  return Math.max(0,Number(raw)||0);
};
const formatInput=value=>Number(value||0).toLocaleString("pt-BR",{minimumFractionDigits:2,maximumFractionDigits:2});
const statusList=["Rascunho","Finalizado","Enviado","Aprovado","Perdido"];

let db,state={view:"home",step:1,settings:null,quotes:[],quote:null,editingItemId:null,pendingImage:"",imageEditor:null,itemDraft:null,imageZoneHovered:false};
let saveTimer=null,toastTimer=null;

function openDB(){
  return new Promise((resolve,reject)=>{
    const request=indexedDB.open(DB_NAME,DB_VERSION);
    request.onupgradeneeded=()=>{
      const database=request.result;
      if(!database.objectStoreNames.contains("quotes")){
        const store=database.createObjectStore("quotes",{keyPath:"id"});
        store.createIndex("number","number",{unique:true});
        store.createIndex("updatedAt","updatedAt");
      }
      if(!database.objectStoreNames.contains("settings"))database.createObjectStore("settings",{keyPath:"key"});
    };
    request.onsuccess=()=>resolve(request.result);
    request.onerror=()=>reject(request.error);
  });
}
function tx(store,mode="readonly"){return db.transaction(store,mode).objectStore(store)}
function idbGet(store,key){return new Promise((resolve,reject)=>{const req=tx(store).get(key);req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error)})}
function idbAll(store){return new Promise((resolve,reject)=>{const req=tx(store).getAll();req.onsuccess=()=>resolve(req.result||[]);req.onerror=()=>reject(req.error)})}
function idbPut(store,value){return new Promise((resolve,reject)=>{const req=tx(store,"readwrite").put(value);req.onsuccess=()=>resolve(value);req.onerror=()=>reject(req.error)})}
function idbDelete(store,key){return new Promise((resolve,reject)=>{const req=tx(store,"readwrite").delete(key);req.onsuccess=()=>resolve(true);req.onerror=()=>reject(req.error)})}
function idbClear(store){return new Promise((resolve,reject)=>{const req=tx(store,"readwrite").clear();req.onsuccess=()=>resolve(true);req.onerror=()=>reject(req.error)})}

const defaultSettings=()=>({
  key:"main",company:{name:"",document:"",phone:"",email:"",address:"",logo:""},
  responsible:{name:"",role:"Responsável comercial",phone:"",signature:""},
  defaults:{payment:"A combinar",validity:7,delivery:"10 dias",color:"#0b1f3a"},
  createdAt:isoNow(),updatedAt:isoNow()
});
function newQuote(number){
  const settings=state.settings||defaultSettings();
  return {id:uid("Q"),number,status:"Rascunho",createdAt:isoNow(),updatedAt:isoNow(),date:today(),
    client:{name:"",phone:"",address:""},validity:Number(settings.defaults.validity)||7,
    delivery:settings.defaults.delivery||"",payment:settings.defaults.payment||"",paymentOptions:{pix:false,card:false,installments:1,other:true},notes:"",
    items:[],discount:0};
}
function quoteSubtotal(q){return (q.items||[]).reduce((sum,item)=>sum+itemTotalCents(item),0)}
function itemTotalCents(item){
  const base=Math.max(0,Math.round(Number(item.qty||0)*Number(item.unitPriceCents||0)));
  const discount=Math.min(100,Math.max(0,Number(item.discount||0)));
  return Math.max(0,Math.round(base*(1-discount/100)));
}
function quoteTotalCents(q){
  const sub=quoteSubtotal(q),discount=Math.min(100,Math.max(0,Number(q.discount||0)));
  return Math.max(0,Math.round(sub*(1-discount/100)));
}
function paymentOptions(q){
  return {...{pix:false,card:false,installments:1,other:!q?.paymentOptions},...(q?.paymentOptions||{})};
}
function paymentText(q){
  const options=paymentOptions(q),parts=[];
  if(options.pix)parts.push("PIX");
  if(options.card)parts.push(`Cartão de crédito: ${Math.max(1,Math.round(Number(options.installments)||1))}x`);
  if(options.other)parts.push(q.payment?.trim()||"A combinar");
  return parts.length?parts.join(" · "):(q.payment?.trim()||"A combinar");
}
function formatMeasure(value){
  return Number(value||0).toLocaleString("pt-BR",{minimumFractionDigits:2,maximumFractionDigits:2});
}
function toast(message){
  const el=$("toast");if(!el)return;el.textContent=message;el.classList.add("show");
  clearTimeout(toastTimer);toastTimer=setTimeout(()=>el.classList.remove("show"),2800);
}
function setSaveState(kind,text){
  const el=$("saveState");if(!el)return;el.className=`save-state ${kind||""}`;el.innerHTML=`<i class="save-dot"></i><span>${esc(text)}</span>`;
}
function scheduleSave(){
  if(!state.quote)return;
  state.quote.updatedAt=isoNow();setSaveState("saving","Salvando…");clearTimeout(saveTimer);
  saveTimer=setTimeout(()=>void persistQuote(),550);
}
async function persistQuote(){
  if(!state.quote)return true;
  try{
    await idbPut("quotes",clone(state.quote));
    const index=state.quotes.findIndex(q=>q.id===state.quote.id);
    if(index>=0)state.quotes[index]=clone(state.quote);else state.quotes.unshift(clone(state.quote));
    setSaveState("","Salvo neste aparelho");return true;
  }catch(error){console.error(error);setSaveState("error","Falha ao salvar");toast("Não foi possível salvar no navegador.");return false}
}
async function nextNumber(){
  const year=new Date().getFullYear(),prefix=`${year}-`;
  const max=state.quotes.reduce((n,q)=>q.number?.startsWith(prefix)?Math.max(n,Number(q.number.split("-").at(-1))||0):n,0);
  return `${year}-${String(max+1).padStart(6,"0")}`;
}
function registerPWA(){if("serviceWorker"in navigator)navigator.serviceWorker.register("./sw.js").catch(()=>{})}

function shell(content){
  const s=state.settings||defaultSettings(),logo=s.company.logo?`<img src="${s.company.logo}" alt="">`:"OSK";
  return `<header class="shell-header">
    <div class="brand"><div class="brand-mark">${logo}</div><div class="brand-copy"><strong>${esc(s.company.name||"OSK Orçamentos Lite")}</strong><span>Orçamentos locais e profissionais</span></div></div>
    <div class="header-actions"><div id="saveState" class="save-state"><i class="save-dot"></i><span>Dados neste aparelho</span></div>
      <button class="header-btn" data-nav="home" title="Início">⌂ <em>Início</em></button>
      <button class="icon-btn" data-nav="settings" title="Configurações" aria-label="Configurações">⚙</button>
    </div>
  </header>${content}`;
}
function render(){
  const views={home:renderHome,editor:renderEditor,manager:renderManager,settings:renderSettings,backup:renderBackup};
  $("app").innerHTML=shell((views[state.view]||renderHome)());
  bindView();
}
function renderHome(){
  const draft=state.quotes.find(q=>q.status==="Rascunho");
  const lastBackup=localStorage.getItem("osk-lite.lastBackup");
  const overdue=!lastBackup||Date.now()-new Date(lastBackup).getTime()>7*864e5;
  return `<main class="container">
    <div class="page-head"><div><h1>O que você deseja fazer?</h1><p>Crie e gerencie propostas sem servidor, login ou conexão obrigatória.</p></div></div>
    <section class="home-grid">
      <button class="home-card primary" data-action="new"><span class="card-icon">＋</span><h2>Novo orçamento</h2><p>Cliente, itens, imagens e revisão em um fluxo simples.</p><strong>Começar orçamento →</strong></button>
      <button class="home-card" data-nav="manager"><span class="card-icon">▤</span><h2>Gerenciar orçamentos</h2><p>Pesquise, edite, duplique, gere PDF e acompanhe o status.</p><strong>Abrir gerenciamento →</strong></button>
    </section>
    <section class="secondary-grid">
      <button class="secondary-card" data-nav="settings"><span>⚙</span><div>Configurações<small>Empresa, responsável e padrões</small></div></button>
      <button class="secondary-card" data-nav="backup"><span>⇅</span><div>Backup e restauração<small>Proteja os dados deste aparelho</small></div></button>
    </section>
    ${draft?`<div class="backup-reminder"><span><strong>Existe um orçamento em andamento</strong>${esc(draft.number)} · ${esc(draft.client.name||"cliente ainda não informado")}</span><button class="btn btn-primary" data-open="${draft.id}">Continuar →</button></div>`:""}
    ${overdue?`<div class="backup-reminder"><span><strong>Backup recomendado</strong>Os dados existem somente neste navegador. Exporte uma cópia de segurança.</span><button class="btn" data-nav="backup">Fazer backup</button></div>`:""}
  </main>`;
}
function renderEditor(){
  const q=state.quote;if(!q)return renderHome();
  return `<main class="container">
    <div class="editor-top"><button class="btn" data-nav="home">← Início</button><div class="quote-title"><h1>Novo orçamento</h1><span>Nº ${esc(q.number)} · ${esc(q.status)}</span></div><button class="btn" data-action="save-exit">Salvar e sair</button></div>
    <nav class="stepper">${[["Cliente",1],["Itens",2],["Revisar",3]].map(([label,n])=>`<button class="step ${state.step===n?"active":state.step>n?"done":""}" data-step="${n}"><b>${state.step>n?"✓":n}</b><span>${label}</span></button>`).join("")}</nav>
    ${state.step===1?renderClientStep(q):state.step===2?renderItemsStep(q):renderReviewStep(q)}
    <div class="editor-actions">
      <div class="action-group">${state.step>1?`<button class="btn" data-step="${state.step-1}">← Voltar</button>`:`<button class="btn btn-danger" data-action="discard">Descartar</button>`}</div>
      <div class="action-group">${state.step<3?`<button class="btn btn-primary" data-action="next-step">Continuar →</button>`:`<button class="btn" data-action="pdf">Pré-visualizar PDF</button><button class="btn btn-success" data-action="finish">Finalizar</button>`}</div>
    </div>
  </main>`;
}
function renderClientStep(q){
  const pay=paymentOptions(q);
  return `<section class="panel"><div class="panel-head"><div><h2>Dados do cliente</h2><p>Somente as informações necessárias para identificar a proposta.</p></div></div>
    <div class="panel-body form-grid">
      <div class="field"><label class="required" for="clientName">Cliente</label><input id="clientName" value="${esc(q.client.name)}" placeholder="Nome completo ou empresa"></div>
      <div class="field"><label class="required" for="clientPhone">Telefone/WhatsApp</label><input id="clientPhone" value="${esc(q.client.phone)}" inputmode="tel" placeholder="(92) 99999-9999"></div>
      <div class="field wide"><label for="clientAddress">Endereço</label><input id="clientAddress" value="${esc(q.client.address)}" placeholder="Opcional"></div>
      <div class="field"><label for="quoteDate">Data</label><input id="quoteDate" type="date" value="${esc(q.date)}"></div>
      <div class="field"><label for="quoteValidity">Validade (dias)</label><input id="quoteValidity" type="number" min="1" max="365" value="${Number(q.validity)||7}"></div>
      <div class="field"><label for="quoteDelivery">Prazo</label><input id="quoteDelivery" value="${esc(q.delivery)}" placeholder="Ex.: 10 dias úteis"></div>
      <fieldset class="field wide payment-box"><legend>Forma de pagamento</legend>
        <div class="payment-options">
          <label class="payment-option"><input id="quotePayPix" type="checkbox" ${pay.pix?"checked":""}> PIX</label>
          <label class="payment-option"><input id="quotePayCard" type="checkbox" ${pay.card?"checked":""}> Cartão de crédito</label>
          <label class="payment-option"><input id="quotePayOther" type="checkbox" ${pay.other?"checked":""}> Outra condição</label>
        </div>
        <div id="cardInstallmentsField" class="field ${pay.card?"":"hidden"}"><label for="quoteCardInstallments">Quantidade de parcelas</label><input id="quoteCardInstallments" type="number" min="1" max="36" step="1" value="${Math.max(1,Math.round(Number(pay.installments)||1))}"></div>
        <div id="otherPaymentField" class="field ${pay.other?"":"hidden"}"><label for="quotePayment">Condição complementar</label><input id="quotePayment" value="${esc(q.payment||"A combinar")}" placeholder="Ex.: entrada e saldo na entrega"></div>
      </fieldset>
      <div class="field wide"><label for="quoteNotes">Observações gerais</label><textarea id="quoteNotes" placeholder="Inclusões, condições e informações importantes">${esc(q.notes)}</textarea></div>
    </div></section>`;
}
function renderItemsStep(q){
  return `<section class="panel"><div class="panel-head"><div><h2>Itens do orçamento</h2><p>Adicione produtos ou serviços manualmente, com ou sem imagem.</p></div><button class="btn btn-primary" data-action="add-item">＋ Adicionar item</button></div>
    <div class="panel-body items-layout"><div class="item-list">${q.items.length?q.items.map(renderItemCard).join(""):`<div class="empty"><strong>Nenhum item adicionado.</strong><br>Clique em “Adicionar item” para começar.</div>`}</div>${renderSummary(q)}</div></section>`;
}
function renderItemCard(item,index){
  const image=item.image?`<img src="${item.image}" alt="">`:`${String(index+1).padStart(2,"0")}`;
  return `<article class="item-card"><div class="item-card-main"><div class="item-thumb">${image}</div><div><h3>${esc(item.description)}</h3><p>${item.measures?`${esc(item.measures)} · `:""}${item.qty} ${esc(item.unit)}${item.discount?` · desconto ${item.discount}%`:""}</p></div><div class="item-total">${money.format(fromCents(itemTotalCents(item)))}</div></div>
    <div class="item-actions"><button class="btn btn-sm" data-item-action="edit" data-id="${item.id}">Editar</button><button class="btn btn-sm" data-item-action="duplicate" data-id="${item.id}">Duplicar</button><button class="btn btn-sm btn-danger" data-item-action="delete" data-id="${item.id}">Excluir</button></div></article>`;
}
function renderSummary(q){
  const sub=quoteSubtotal(q),total=quoteTotalCents(q);
  return `<aside class="summary-card"><h3>Resumo</h3><div class="summary-row"><span>Itens</span><b>${q.items.length}</b></div><div class="summary-row"><span>Subtotal</span><b>${money.format(fromCents(sub))}</b></div><div class="field"><label for="quoteDiscount">Desconto geral (%)</label><input id="quoteDiscount" type="number" min="0" max="100" step="0.01" value="${Number(q.discount)||0}"></div><div class="summary-row total"><span>Total</span><b>${money.format(fromCents(total))}</b></div></aside>`;
}
function renderReviewStep(q){
  return `<section class="panel"><div class="panel-head"><div><h2>Revisar e gerar PDF</h2><p>Confira o documento antes de finalizar.</p></div><button class="btn" data-step="2">Editar itens</button></div><div class="panel-body">${reviewHTML(q,"review-sheet")}</div></section>`;
}
function reviewHTML(q,className="pdf-document"){
  if(className==="pdf-document")return pdfDocumentHTML(q);
  const s=state.settings,logo=s.company.logo?`<img src="${s.company.logo}" alt="">`:"OSK";
  const validity=new Date(`${q.date||today()}T12:00:00`);validity.setDate(validity.getDate()+(Number(q.validity)||0));
  return `<article class="${className}" style="--pdf:${esc(s.defaults.color||"#0b1f3a")}">
    <header class="review-company">
      <div class="review-brand"><div class="review-logo">${logo}</div><div><h1>${esc(s.company.name||"Sua empresa")}</h1>${companyDetailsHTML(s.company,"review")}</div></div>
      <div class="review-number"><span>Orçamento</span><strong>Nº ${esc(q.number)}</strong><span>Emissão ${dateFmt.format(new Date(`${q.date}T12:00:00`))}<br>Validade ${dateFmt.format(validity)}</span></div>
    </header>
    <section class="review-client">
      ${pdfField("Cliente",q.client.name)}${pdfField("Telefone",q.client.phone)}${pdfField("Endereço",q.client.address||"Não informado")}
    </section>
    <section>${q.items.map((item,index)=>reviewItemHTML(item,index,className)).join("")}</section>
    <section class="review-total"><div><span>Subtotal</span><b>${money.format(fromCents(quoteSubtotal(q)))}</b></div>${q.discount?`<div><span>Desconto geral</span><b>${formatInput(q.discount)}%</b></div>`:""}<div class="grand"><span>Valor da proposta</span><b>${money.format(fromCents(quoteTotalCents(q)))}</b></div></section>
    <section class="review-conditions"><div><strong>Pagamento</strong>${esc(paymentText(q))}</div><div><strong>Prazo</strong>${esc(q.delivery||"A combinar")}</div><div><strong>Validade</strong>${q.validity} dias</div>${q.notes?`<div class="pdf-notes"><strong>Observações</strong>${esc(q.notes)}</div>`:""}</section>
  </article>`;
}
function companyDetailsHTML(company,mode="pdf"){
  const fields=[["CPF/CNPJ",company.document],["Telefone",company.phone],["E-mail",company.email],["Endereço",company.address]].filter(([,value])=>value);
  return `<div class="${mode==="pdf"?"pdf-company-details":"review-company-details"}">${fields.map(([label,value])=>`<span><small>${label}</small>${esc(value)}</span>`).join("")}</div>`;
}
function pdfItemUnits(item){
  const text=String(item.notes||"").length+String(item.measures||"").length;
  return (item.image?4:2.4)+Math.min(2,Math.ceil(text/150)*.65);
}
function paginatePdfItems(items){
  const pages=[[]],used=[0],firstCapacity=19,otherCapacity=24,finalUnits=7;
  (items||[]).forEach(item=>{
    const units=pdfItemUnits(item),index=pages.length-1,capacity=index===0?firstCapacity:otherCapacity;
    if(pages[index].length&&used[index]+units>capacity){pages.push([item]);used.push(units)}
    else{pages[index].push(item);used[index]+=units}
  });
  const last=pages.length-1,lastCapacity=last===0?firstCapacity:otherCapacity;
  if(lastCapacity-used[last]<finalUnits){pages.push([]);used.push(0)}
  return pages;
}
function pdfFinalHTML(q,s){
  return `<div class="pdf-final">
    <div class="pdf-final-grid">
      <section class="pdf-summary"><div><span>Subtotal</span><b>${money.format(fromCents(quoteSubtotal(q)))}</b></div>${q.discount?`<div><span>Desconto geral</span><b>${formatInput(q.discount)}%</b></div>`:""}<div class="grand"><span>Valor da proposta</span><b>${money.format(fromCents(quoteTotalCents(q)))}</b></div></section>
      <section class="pdf-terms"><div><strong>Pagamento</strong>${esc(paymentText(q))}</div><div><strong>Prazo</strong>${esc(q.delivery||"A combinar")}</div><div><strong>Validade</strong>${q.validity} dias</div>${q.notes?`<div class="pdf-notes"><strong>Observações</strong>${esc(q.notes)}</div>`:""}</section>
    </div>
    <section class="pdf-signature"><div>Cliente — nome e assinatura</div><div>${esc(s.responsible.name||"Responsável")} — ${esc(s.responsible.role||"Responsável comercial")}${s.responsible.signature?`<br><img src="${s.responsible.signature}" alt="">`:""}</div></section>
  </div>`;
}
function pdfDocumentHTML(q){
  const s=state.settings,logo=s.company.logo?`<img src="${s.company.logo}" alt="">`:"OSK",pages=paginatePdfItems(q.items);
  const validity=new Date(`${q.date||today()}T12:00:00`);validity.setDate(validity.getDate()+(Number(q.validity)||0));
  return `<div class="pdf-pages" style="--pdf:${esc(s.defaults.color||"#0b1f3a")}">${pages.map((items,pageIndex)=>{
    const first=pageIndex===0,last=pageIndex===pages.length-1;
    return `<article class="pdf-page ${last?"last-page":""}">
      <div class="pdf-page-main">
        ${first?`<header class="pdf-head"><div class="pdf-brand"><div class="pdf-logo">${logo}</div><div class="pdf-company"><h1>${esc(s.company.name||"Sua empresa")}</h1>${companyDetailsHTML(s.company)}</div></div><div class="pdf-number"><span>Orçamento</span><strong>Nº ${esc(q.number)}</strong><span>Emissão ${dateFmt.format(new Date(`${q.date}T12:00:00`))}<br>Validade ${dateFmt.format(validity)}</span></div></header><section class="pdf-client">${pdfField("Cliente",q.client.name)}${pdfField("Telefone",q.client.phone)}${pdfField("Endereço",q.client.address||"Não informado")}</section>`:""}
        <section class="pdf-items">${items.map(item=>reviewItemHTML(item,q.items.indexOf(item),"pdf-document")).join("")}</section>
        ${last?pdfFinalHTML(q,s):""}
      </div>
      <footer class="pdf-footer"><span>Gerado por OSK – Systems</span><span>Página ${pageIndex+1}/${pages.length}</span></footer>
    </article>`;
  }).join("")}</div>`;
}
function pdfField(label,value){return `<div class="pdf-field"><small>${label}</small><b>${esc(value||"Não informado")}</b></div>`}
function itemMeasureHTML(item,compact=false){
  if(item.measureMode==="separate"){
    const area=Number(item.width||0)*Number(item.height||0);
    return compact
      ? `<p><b>Medidas:</b> ${formatMeasure(item.width)} × ${formatMeasure(item.height)} m · <b>Área:</b> ${formatMeasure(area)} m² · <b>Valor do m²:</b> ${money.format(fromCents(item.squareMeterPriceCents))}</p>`
      : `<b>Medidas</b><br>${formatMeasure(item.width)} × ${formatMeasure(item.height)} m<br><b>Área por peça</b><br>${formatMeasure(area)} m²<br><b>Valor do m²</b><br>${money.format(fromCents(item.squareMeterPriceCents))}<br><br>`;
  }
  return item.measures?(compact?`<p><b>Medidas:</b> ${esc(item.measures)}</p>`:`<b>Medidas</b><br>${esc(item.measures)}<br><br>`):"";
}
function reviewItemHTML(item,index,className){
  if(className==="pdf-document"){
    return `<article class="pdf-item"><div class="pdf-item-title">${String(index+1).padStart(2,"0")} · ${esc(item.description)}</div><div class="pdf-item-grid ${item.image?"":"no-image"}">${item.image?`<div class="pdf-img"><img src="${item.image}" alt=""></div>`:""}<div class="pdf-info">${itemMeasureHTML(item)}${item.notes?`<b>Escopo / detalhes</b><br>${esc(item.notes)}`:""}</div><div class="pdf-values"><div><span>Qtd.</span><b>${item.qty} ${esc(item.unit)}</b></div><div><span>Unitário</span><b>${money.format(fromCents(item.unitPriceCents))}</b></div><div class="pdf-item-total"><span>Total</span><b>${money.format(fromCents(itemTotalCents(item)))}</b></div></div></div></article>`;
  }
  return `<article class="review-item"><div class="review-item-head">${String(index+1).padStart(2,"0")} · ${esc(item.description)}</div><div class="review-item-body ${item.image?"":"no-image"}">${item.image?`<div class="review-item-image"><img src="${item.image}" alt=""></div>`:""}<div class="review-item-info">${itemMeasureHTML(item,true)}${item.notes?`<p><b>Detalhes:</b> ${esc(item.notes)}</p>`:""}</div><div class="review-item-values"><div><span>Qtd.</span><strong>${item.qty} ${esc(item.unit)}</strong></div><div><span>Unitário</span><strong>${money.format(fromCents(item.unitPriceCents))}</strong></div><div class="grand"><span>Total</span><strong>${money.format(fromCents(itemTotalCents(item)))}</strong></div></div></div></article>`;
}
function renderManager(){
  return `<main class="container"><div class="page-head"><div><h1>Gerenciar orçamentos</h1><p>Todos os registros estão armazenados somente neste navegador.</p></div><button class="btn btn-primary" data-action="new">＋ Novo orçamento</button></div>
    <div class="toolbar"><input id="managerSearch" placeholder="Pesquisar número, cliente ou telefone"><select id="managerStatus"><option value="">Todos os status</option>${statusList.map(s=>`<option>${s}</option>`).join("")}</select><input id="managerDate" type="date"><button class="btn" data-action="clear-filters">Limpar filtros</button></div>
    <div id="managerTable">${managerTableHTML(state.quotes)}</div></main>`;
}
function managerTableHTML(quotes){
  const sorted=[...quotes].sort((a,b)=>String(b.updatedAt).localeCompare(String(a.updatedAt)));
  if(!sorted.length)return `<div class="empty">Nenhum orçamento salvo neste aparelho.</div>`;
  return `<div class="table-shell"><table class="quote-table"><thead><tr><th>Número</th><th>Cliente</th><th>Data</th><th>Total</th><th>Status</th><th>Ações</th></tr></thead><tbody>${sorted.map(q=>`<tr><td><strong>${esc(q.number)}</strong></td><td><strong>${esc(q.client.name||"Sem nome")}</strong><br>${esc(q.client.phone||"")}</td><td>${dateFmt.format(new Date(`${q.date||today()}T12:00:00`))}</td><td><strong>${money.format(fromCents(quoteTotalCents(q)))}</strong></td><td><select class="status-select" data-id="${q.id}">${statusList.map(s=>`<option ${q.status===s?"selected":""}>${s}</option>`).join("")}</select></td><td><div class="row-actions"><button class="btn btn-sm" data-open="${q.id}">Abrir</button><button class="btn btn-sm" data-manage="duplicate" data-id="${q.id}">Duplicar</button><button class="btn btn-sm" data-manage="pdf" data-id="${q.id}">PDF</button><button class="btn btn-sm" data-manage="whatsapp" data-id="${q.id}">WhatsApp</button><button class="btn btn-sm btn-danger" data-manage="delete" data-id="${q.id}">Excluir</button></div></td></tr>`).join("")}</tbody></table></div>`;
}
function renderSettings(){
  const s=state.settings;
  return `<main class="container"><div class="page-head"><div><h1>Configurações</h1><p>Dados utilizados automaticamente nos novos orçamentos.</p></div></div>
    <section class="panel"><div class="panel-body form-grid">
      <div class="field wide"><label class="required">Nome da empresa</label><input id="setCompanyName" value="${esc(s.company.name)}"></div>
      <div class="field"><label>CPF/CNPJ</label><input id="setCompanyDocument" value="${esc(s.company.document)}"></div><div class="field"><label>Telefone</label><input id="setCompanyPhone" value="${esc(s.company.phone)}"></div>
      <div class="field"><label>E-mail</label><input id="setCompanyEmail" type="email" value="${esc(s.company.email)}"></div><div class="field"><label>Endereço</label><input id="setCompanyAddress" value="${esc(s.company.address)}"></div>
      <div class="field wide"><label>Logotipo</label><div class="logo-upload"><div class="logo-upload-preview">${s.company.logo?`<img src="${s.company.logo}" alt="">`:"Sem logo"}</div><div><button class="btn" data-action="logo">Selecionar logotipo</button>${s.company.logo?` <button class="btn btn-danger" data-action="remove-logo">Remover</button>`:""}<p><small>PNG, JPG ou WEBP. A imagem será reduzida automaticamente.</small></p></div></div></div>
      <div class="field"><label class="required">Nome do responsável</label><input id="setResponsibleName" value="${esc(s.responsible.name)}"></div><div class="field"><label>Função</label><input id="setResponsibleRole" value="${esc(s.responsible.role)}"></div>
      <div class="field"><label>Telefone do responsável</label><input id="setResponsiblePhone" value="${esc(s.responsible.phone)}"></div><div class="field"><label>Assinatura</label><button class="btn" data-action="signature">Selecionar assinatura</button></div>
      <div class="field"><label>Pagamento padrão</label><input id="setPayment" value="${esc(s.defaults.payment)}"></div><div class="field"><label>Validade padrão (dias)</label><input id="setValidity" type="number" min="1" value="${Number(s.defaults.validity)||7}"></div>
      <div class="field"><label>Prazo padrão</label><input id="setDelivery" value="${esc(s.defaults.delivery)}"></div><div class="field"><label>Cor do orçamento</label><input id="setColor" class="color-input" type="color" value="${esc(s.defaults.color||"#0b1f3a")}"></div>
    </div><div class="modal-actions"><button class="btn btn-primary" data-action="save-settings">Salvar configurações</button></div></section></main>`;
}
function renderBackup(){
  const last=localStorage.getItem("osk-lite.lastBackup");
  return `<main class="container"><div class="page-head"><div><h1>Backup e restauração</h1><p>Proteja os dados antes de trocar de aparelho ou limpar o navegador.</p></div></div>
    <div class="warning"><strong>Importante:</strong> não existe servidor ou nuvem. Sem o arquivo de backup, dados removidos do navegador não poderão ser recuperados.</div>
    <section class="backup-grid" style="margin-top:16px"><article class="backup-card"><h2>Exportar backup</h2><p>Gera um arquivo JSON completo com configurações, orçamentos, itens e imagens.</p><p><strong>Último backup:</strong> ${last?new Date(last).toLocaleString("pt-BR"):"Nunca realizado"}</p><button class="btn btn-primary" data-action="export">Baixar backup completo</button></article>
    <article class="backup-card"><h2>Restaurar backup</h2><p>Importa um arquivo do OSK Lite. Você poderá escolher entre mesclar ou substituir os dados locais.</p><button class="btn" data-action="import">Selecionar arquivo JSON</button></article></section></main>`;
}

function bindView(){
  document.querySelectorAll("[data-nav]").forEach(el=>el.onclick=()=>navigate(el.dataset.nav));
  document.querySelectorAll("[data-open]").forEach(el=>el.onclick=()=>openQuote(el.dataset.open));
  document.querySelectorAll("[data-step]").forEach(el=>el.onclick=()=>goStep(Number(el.dataset.step)));
  document.querySelectorAll("[data-action]").forEach(el=>el.onclick=()=>handleAction(el.dataset.action,el));
  document.querySelectorAll("[data-item-action]").forEach(el=>el.onclick=()=>itemAction(el.dataset.itemAction,el.dataset.id));
  document.querySelectorAll("[data-manage]").forEach(el=>el.onclick=()=>manageAction(el.dataset.manage,el.dataset.id));
  document.querySelectorAll(".status-select").forEach(el=>el.onchange=()=>changeStatus(el.dataset.id,el.value));
  bindEditorInputs();bindManagerFilters();
}
function navigate(view){clearTimeout(saveTimer);state.view=view;if(view!=="editor"){state.quote=null;state.step=1}render()}
async function startQuote(){
  const q=newQuote(await nextNumber());state.quote=q;state.step=1;state.view="editor";await idbPut("quotes",clone(q));state.quotes.unshift(clone(q));render()
}
async function openQuote(id){const q=await idbGet("quotes",id);if(!q)return toast("Orçamento não encontrado.");state.quote=q;state.view="editor";state.step=1;render()}
function goStep(step){
  syncEditor();
  if(step>1&&!state.quote.client.name.trim())return toast("Informe o nome do cliente.");
  if(step>1&&!state.quote.client.phone.trim())return toast("Informe o telefone do cliente.");
  if(step===3&&!state.quote.items.length)return toast("Adicione pelo menos um item.");
  state.step=Math.min(3,Math.max(1,step));scheduleSave();render();
}
function bindEditorInputs(){
  if(state.view!=="editor"||!state.quote)return;
  const map={clientName:["client","name"],clientPhone:["client","phone"],clientAddress:["client","address"],quoteDate:["date"],quoteValidity:["validity"],quoteDelivery:["delivery"],quotePayment:["payment"],quoteNotes:["notes"],quoteDiscount:["discount"]};
  Object.entries(map).forEach(([id,path])=>{const el=$(id);if(!el)return;el.oninput=()=>{if(path.length===2)state.quote[path[0]][path[1]]=el.value;else state.quote[path[0]]=el.type==="number"?Number(el.value)||0:el.value;scheduleSave();if(id==="quoteDiscount")render()}})
  const syncPayment=()=>{
    const options=paymentOptions(state.quote);
    options.pix=Boolean($("quotePayPix")?.checked);options.card=Boolean($("quotePayCard")?.checked);options.other=Boolean($("quotePayOther")?.checked);
    options.installments=Math.max(1,Math.round(Number($("quoteCardInstallments")?.value)||1));state.quote.paymentOptions=options;
    $("cardInstallmentsField")?.classList.toggle("hidden",!options.card);$("otherPaymentField")?.classList.toggle("hidden",!options.other);scheduleSave();
  };
  ["quotePayPix","quotePayCard","quotePayOther","quoteCardInstallments"].forEach(id=>{if($(id))$(id).oninput=syncPayment});
}
function syncEditor(){
  if(!state.quote)return;
  [["clientName","name"],["clientPhone","phone"],["clientAddress","address"]].forEach(([id,key])=>{if($(id))state.quote.client[key]=$(id).value});
  [["quoteDate","date"],["quoteDelivery","delivery"],["quotePayment","payment"],["quoteNotes","notes"]].forEach(([id,key])=>{if($(id))state.quote[key]=$(id).value});
  if($("quotePayPix")){
    state.quote.paymentOptions={pix:$("quotePayPix").checked,card:$("quotePayCard").checked,installments:Math.max(1,Math.round(Number($("quoteCardInstallments").value)||1)),other:$("quotePayOther").checked};
  }
  if($("quoteValidity"))state.quote.validity=Number($("quoteValidity").value)||7;
  if($("quoteDiscount"))state.quote.discount=Number($("quoteDiscount").value)||0;
}
async function handleAction(action){
  if(action==="new")return startQuote();
  if(action==="next-step")return goStep(state.step+1);
  if(action==="save-exit"){syncEditor();await persistQuote();return navigate("home")}
  if(action==="discard"){
    if(!confirm("Descartar este orçamento? Esta ação não poderá ser desfeita."))return;
    await idbDelete("quotes",state.quote.id);state.quotes=state.quotes.filter(q=>q.id!==state.quote.id);navigate("home");return;
  }
  if(action==="add-item")return openItemModal();
  if(action==="pdf")return openPdf(state.quote);
  if(action==="finish"){
    syncEditor();if(!state.quote.items.length)return toast("Adicione pelo menos um item.");
    if(!confirm("Finalizar este orçamento? Ele continuará disponível para edição no gerenciamento."))return;
    state.quote.status="Finalizado";await persistQuote();toast("Orçamento finalizado.");navigate("home");return;
  }
  if(action==="clear-filters"){if($("managerSearch"))$("managerSearch").value="";if($("managerStatus"))$("managerStatus").value="";if($("managerDate"))$("managerDate").value="";applyManagerFilters();return}
  if(action==="save-settings")return saveSettings();
  if(action==="logo")return pickSettingsImage("logo");
  if(action==="signature")return pickSettingsImage("signature");
  if(action==="remove-logo"){state.settings.company.logo="";await saveSettingsObject();render();return}
  if(action==="export")return exportBackup();
  if(action==="import")return $("importFile").click();
}
function bindManagerFilters(){["managerSearch","managerStatus","managerDate"].forEach(id=>{if($(id))$(id).oninput=applyManagerFilters})}
function applyManagerFilters(){
  const search=($("managerSearch")?.value||"").toLowerCase().trim(),status=$("managerStatus")?.value||"",date=$("managerDate")?.value||"";
  const filtered=state.quotes.filter(q=>(!search||[q.number,q.client.name,q.client.phone].some(v=>String(v||"").toLowerCase().includes(search)))&&(!status||q.status===status)&&(!date||q.date===date));
  $("managerTable").innerHTML=managerTableHTML(filtered);bindView();
}
async function changeStatus(id,status){const q=await idbGet("quotes",id);if(!q)return;q.status=status;q.updatedAt=isoNow();await idbPut("quotes",q);state.quotes=state.quotes.map(item=>item.id===id?q:item);toast("Status atualizado.")}
async function manageAction(action,id){
  const q=await idbGet("quotes",id);if(!q)return;
  if(action==="duplicate"){const copy=clone(q);copy.id=uid("Q");copy.number=await nextNumber();copy.status="Rascunho";copy.createdAt=copy.updatedAt=isoNow();await idbPut("quotes",copy);state.quotes.unshift(copy);render();return toast("Orçamento duplicado.")}
  if(action==="pdf")return openPdf(q);
  if(action==="whatsapp"){
    const phone=String(q.client.phone||"").replace(/\D/g,""),text=`Olá, ${q.client.name||"cliente"}. Segue o orçamento ${q.number}, no valor de ${money.format(fromCents(quoteTotalCents(q)))}.`;
    window.open(`https://wa.me/55${phone}?text=${encodeURIComponent(text)}`,"_blank","noopener");return;
  }
  if(action==="delete"){if(!confirm(`Excluir o orçamento ${q.number}?`))return;await idbDelete("quotes",id);state.quotes=state.quotes.filter(item=>item.id!==id);render()}
}

function openItemModal(item=null){
  state.editingItemId=item?.id||null;state.pendingImage=item?.image||"";state.itemDraft=item?clone(item):null;state.imageZoneHovered=false;
  const mode=item?.measureMode==="separate"?"separate":"free",area=Number(item?.width||0)*Number(item?.height||0);
  $("modalRoot").innerHTML=`<div class="modal-overlay"><section class="modal" role="dialog" aria-modal="true" aria-labelledby="itemModalTitle">
    <header class="modal-head"><div><h2 id="itemModalTitle">${item?"Editar item":"Adicionar item"}</h2><p>Preencha somente o necessário para compor a proposta.</p></div><button class="modal-close" data-close>×</button></header>
    <div class="modal-body form-grid">
      <div class="field wide"><label class="required">Descrição</label><input id="itemDescription" value="${esc(item?.description||"")}" placeholder="Produto ou serviço"></div>
      <div class="field"><label class="required">Quantidade</label><input id="itemQty" type="number" min="1" step="1" value="${Number(item?.qty)||1}"></div>
      <div class="field"><label>Unidade</label><select id="itemUnit">${["un.","m","m²","kg","serviço"].map(u=>`<option ${item?.unit===u?"selected":""}>${u}</option>`).join("")}</select></div>
      <fieldset class="field wide measure-box"><legend>Como deseja informar as medidas?</legend><div class="measure-switch"><button type="button" class="${mode==="free"?"active":""}" data-measure-mode="free">Medidas juntas</button><button type="button" class="${mode==="separate"?"active":""}" data-measure-mode="separate">Largura e altura + m²</button></div></fieldset>
      <div id="freeMeasureFields" class="field wide ${mode==="free"?"":"hidden"}"><label>Medidas</label><input id="itemMeasures" value="${esc(item?.measures||"")}" placeholder="Ex.: 0,80 × 1,20 m"></div>
      <div id="separateMeasureFields" class="field wide separate-measures ${mode==="separate"?"":"hidden"}">
        <div class="field"><label>Largura (m)</label><input id="itemWidth" inputmode="decimal" value="${formatMeasure(item?.width)}" placeholder="0,00"></div>
        <div class="field"><label>Altura (m)</label><input id="itemHeight" inputmode="decimal" value="${formatMeasure(item?.height)}" placeholder="0,00"></div>
        <div class="field"><label>Valor do m²</label><input id="itemSquareMeterPrice" inputmode="decimal" value="${formatInput(fromCents(item?.squareMeterPriceCents||0))}" placeholder="0,00"></div>
        <div class="measure-result"><small>Área por peça</small><strong id="itemArea">${formatMeasure(area)} m²</strong><small>Valor unitário calculado</small><strong id="calculatedUnitPrice">${money.format(fromCents(item?.unitPriceCents||0))}</strong></div>
      </div>
      <div id="freePriceField" class="field ${mode==="free"?"":"hidden"}"><label class="required">Valor unitário</label><input id="itemPrice" inputmode="decimal" value="${formatInput(fromCents(item?.unitPriceCents||0))}"></div>
      <div class="field"><label>Desconto do item (%)</label><input id="itemDiscount" type="number" min="0" max="100" step="0.01" value="${Number(item?.discount)||0}"></div>
      <div class="field wide"><label>Observação do item</label><textarea id="itemNotes" placeholder="Escopo, material, acabamento ou detalhes">${esc(item?.notes||"")}</textarea></div>
      <div id="imageZone" class="image-zone" tabindex="0">${imageZoneHTML()}</div>
    </div><footer class="modal-actions"><button class="btn" data-close>Cancelar</button><button class="btn btn-primary" data-save-item>Salvar item</button></footer></section></div>`;
  bindModal();setTimeout(()=>$("itemDescription")?.focus(),20);
}
function imageZoneHTML(){
  return `${state.pendingImage?`<img src="${state.pendingImage}" alt=""><strong>Imagem incluída</strong>`:`<strong>Imagem opcional</strong><span>Passe o mouse nesta área e use Ctrl+V, ou escolha/arraste uma imagem.</span>`}<small>Formatos aceitos: PNG, JPG, JPEG e WEBP.</small><div class="image-tools"><button class="btn btn-sm" data-image="choose">Selecionar</button>${state.pendingImage?`<button class="btn btn-sm" data-image="edit">Girar/recortar</button><button class="btn btn-sm btn-danger" data-image="remove">Excluir</button>`:""}</div>`;
}
function refreshImageZone(){
  const zone=$("imageZone");if(!zone)return;zone.innerHTML=imageZoneHTML();bindImageButtons();
}
function bindImageButtons(){document.querySelectorAll("[data-image]").forEach(el=>el.onclick=()=>imageAction(el.dataset.image))}
function bindModal(){
  document.querySelectorAll("[data-close]").forEach(el=>el.onclick=closeModal);
  bindImageButtons();
  const save=document.querySelector("[data-save-item]");if(save)save.onclick=saveItem;
  document.querySelectorAll("[data-measure-mode]").forEach(button=>button.onclick=()=>{
    document.querySelectorAll("[data-measure-mode]").forEach(el=>el.classList.toggle("active",el===button));
    const separate=button.dataset.measureMode==="separate";$("freeMeasureFields").classList.toggle("hidden",separate);$("freePriceField").classList.toggle("hidden",separate);$("separateMeasureFields").classList.toggle("hidden",!separate);updateItemCalculation();
  });
  ["itemWidth","itemHeight","itemSquareMeterPrice"].forEach(id=>{if($(id)){$(id).oninput=updateItemCalculation;$(id).onblur=()=>{$(id).value=id==="itemSquareMeterPrice"?formatInput(parseMoney($(id).value)):formatMeasure(parseMoney($(id).value));updateItemCalculation()}}});
  if($("itemPrice"))$("itemPrice").onblur=()=>{$("itemPrice").value=formatInput(parseMoney($("itemPrice").value))};
  const zone=$("imageZone");if(zone){
    zone.onmouseenter=()=>{state.imageZoneHovered=true;zone.classList.add("hover")};zone.onmouseleave=()=>{state.imageZoneHovered=false;zone.classList.remove("hover")};
    zone.ondragover=e=>{e.preventDefault();zone.classList.add("drag")};zone.ondragleave=()=>zone.classList.remove("drag");zone.ondrop=e=>{e.preventDefault();zone.classList.remove("drag");handleImageFile(e.dataTransfer.files[0])};
  }
}
function currentMeasureMode(){return document.querySelector("[data-measure-mode].active")?.dataset.measureMode||"free"}
function captureItemDraft(){
  if(!$("itemDescription"))return state.itemDraft;
  return {id:state.editingItemId||undefined,description:$("itemDescription").value,qty:$("itemQty").value,unit:$("itemUnit").value,measureMode:currentMeasureMode(),measures:$("itemMeasures")?.value||"",width:parseMoney($("itemWidth")?.value),height:parseMoney($("itemHeight")?.value),squareMeterPriceCents:cents(parseMoney($("itemSquareMeterPrice")?.value)),unitPriceCents:cents(parseMoney($("itemPrice")?.value)),discount:$("itemDiscount").value,notes:$("itemNotes").value,image:state.pendingImage};
}
function updateItemCalculation(){
  if(!$("itemArea"))return;const width=parseMoney($("itemWidth").value),height=parseMoney($("itemHeight").value),sqm=parseMoney($("itemSquareMeterPrice").value),area=width*height;
  $("itemArea").textContent=`${formatMeasure(area)} m²`;$("calculatedUnitPrice").textContent=money.format(area*sqm);
}
function closeModal(){state.editingItemId=null;state.pendingImage="";state.itemDraft=null;state.imageZoneHovered=false;$("modalRoot").innerHTML=""}
function imageAction(action){
  if(action==="choose"){state.itemDraft=captureItemDraft();state.imageEditor={target:"item"};$("imageFile").click()}
  if(action==="remove"){state.pendingImage="";refreshImageZone()}
  if(action==="edit"&&state.pendingImage){state.itemDraft=captureItemDraft();openImageEditor(state.pendingImage,"item")}
}
async function saveItem(){
  const description=$("itemDescription").value.trim(),qty=Math.max(1,Math.round(Number($("itemQty").value)||1)),mode=currentMeasureMode();
  if(!description)return toast("Informe a descrição do item.");
  let width=0,height=0,squareMeterPriceCents=0,unitPriceCents=0,measures="";
  if(mode==="separate"){
    width=parseMoney($("itemWidth").value);height=parseMoney($("itemHeight").value);const sqmPrice=parseMoney($("itemSquareMeterPrice").value);
    if(width<=0||height<=0)return toast("Informe largura e altura maiores que zero.");
    if(sqmPrice<=0)return toast("Informe o valor do m².");
    squareMeterPriceCents=cents(sqmPrice);unitPriceCents=cents(width*height*sqmPrice);measures=`${formatMeasure(width)} × ${formatMeasure(height)} m`;
  }else{
    const price=parseMoney($("itemPrice").value);if(price<=0)return toast("Informe um valor unitário maior que zero.");
    unitPriceCents=cents(price);measures=$("itemMeasures").value.trim();
  }
  const item={id:state.editingItemId||uid("I"),description,qty,unit:$("itemUnit").value,measureMode:mode,measures,width,height,squareMeterPriceCents,unitPriceCents,discount:Math.min(100,Math.max(0,Number($("itemDiscount").value)||0)),notes:$("itemNotes").value.trim(),image:state.pendingImage};
  const index=state.quote.items.findIndex(i=>i.id===item.id);if(index>=0)state.quote.items[index]=item;else state.quote.items.push(item);
  closeModal();scheduleSave();render();toast("Item salvo.");
}
async function itemAction(action,id){
  const item=state.quote.items.find(i=>i.id===id);if(!item)return;
  if(action==="edit")return openItemModal(item);
  if(action==="duplicate"){const copy=clone(item);copy.id=uid("I");copy.description=`${copy.description} — cópia`;state.quote.items.push(copy);scheduleSave();render();return}
  if(action==="delete"&&confirm("Excluir este item?")){state.quote.items=state.quote.items.filter(i=>i.id!==id);scheduleSave();render()}
}

async function compressImage(file,maxW=1500,maxH=1200,quality=.78){
  if(!file||!/^image\/(png|jpeg|webp)$/.test(file.type))throw new Error("Formato não permitido");
  if(file.size>12*1024*1024)throw new Error("Imagem muito grande");
  const bitmap=await createImageBitmap(file),ratio=Math.min(1,maxW/bitmap.width,maxH/bitmap.height),canvas=document.createElement("canvas");
  canvas.width=Math.max(1,Math.round(bitmap.width*ratio));canvas.height=Math.max(1,Math.round(bitmap.height*ratio));
  const ctx=canvas.getContext("2d");ctx.fillStyle="#fff";ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);bitmap.close();
  return canvas.toDataURL("image/jpeg",quality);
}
async function handleImageFile(file){
  try{const data=await compressImage(file);const target=state.imageEditor?.target||"item";if(target==="item"){state.pendingImage=data;if($("imageZone"))refreshImageZone();else openItemModal({...state.itemDraft,image:data})}else if(target==="logo"){state.settings.company.logo=data;await saveSettingsObject();render()}else{state.settings.responsible.signature=data;await saveSettingsObject();render()}}catch(error){toast(error.message||"Não foi possível usar esta imagem.")}finally{state.imageEditor=null;$("imageFile").value=""}
}
function openImageEditor(data,target){
  const img=new Image();img.onload=()=>{
    state.imageEditor={target,data,img,rotation:0,zoom:1};
    $("modalRoot").innerHTML=`<div class="modal-overlay"><section class="modal"><header class="modal-head"><div><h2>Ajustar imagem</h2><p>Gire ou aproxime. A área visível será recortada proporcionalmente.</p></div><button class="modal-close" data-close-editor>×</button></header><canvas id="cropCanvas" class="editor-canvas" width="1200" height="900"></canvas><div class="crop-tools"><button class="btn" data-rotate>↻ Girar 90°</button><label>Zoom <input id="cropZoom" type="range" min="1" max="3" step=".05" value="1"></label></div><footer class="modal-actions"><button class="btn" data-close-editor>Cancelar</button><button class="btn btn-primary" data-apply-crop>Aplicar ajuste</button></footer></section></div>`;
    const draw=()=>drawCrop();draw();
    document.querySelectorAll("[data-close-editor]").forEach(el=>el.onclick=()=>openItemModal(state.itemDraft||null));
    document.querySelector("[data-rotate]").onclick=()=>{state.imageEditor.rotation=(state.imageEditor.rotation+90)%360;draw()};
    $("cropZoom").oninput=e=>{state.imageEditor.zoom=Number(e.target.value);draw()};
    document.querySelector("[data-apply-crop]").onclick=applyCrop;
  };img.src=data;
}
function drawCrop(){
  const ed=state.imageEditor,canvas=$("cropCanvas");if(!ed?.img||!canvas)return;const ctx=canvas.getContext("2d"),vertical=ed.rotation%180!==0,iw=vertical?ed.img.height:ed.img.width,ih=vertical?ed.img.width:ed.img.height,scale=Math.max(canvas.width/iw,canvas.height/ih)*ed.zoom;
  ctx.fillStyle="#fff";ctx.fillRect(0,0,canvas.width,canvas.height);ctx.save();ctx.translate(canvas.width/2,canvas.height/2);ctx.rotate(ed.rotation*Math.PI/180);ctx.drawImage(ed.img,-ed.img.width*scale/2,-ed.img.height*scale/2,ed.img.width*scale,ed.img.height*scale);ctx.restore();
}
function applyCrop(){
  drawCrop();const data=$("cropCanvas").toDataURL("image/jpeg",.82);state.pendingImage=data;openItemModal({...state.itemDraft,image:data});
}
function pickSettingsImage(target){state.imageEditor={target};$("imageFile").click()}

function openPdf(q){
  state.pdfQuote=q;const filename=`${q.number}.pdf`;
  $("modalRoot").innerHTML=`<div class="modal-overlay"><section class="modal pdf-modal"><header class="modal-head"><div><h2>Pré-visualização do PDF</h2><p>Arquivo: ${esc(filename)}. Revise antes de baixar ou imprimir.</p></div><button class="modal-close" data-close>×</button></header><div class="modal-body pdf-preview-wrap">${reviewHTML(q,"pdf-document")}</div><footer class="modal-actions"><button class="btn" data-close>Fechar</button><button class="btn" data-share-pdf>Compartilhar</button><button class="btn" data-print>Imprimir</button><button class="btn btn-primary" data-print>Baixar PDF</button></footer></section></div>`;
  document.querySelectorAll("[data-close]").forEach(el=>el.onclick=closeModal);
  document.querySelectorAll("[data-print]").forEach(el=>el.onclick=()=>printPdf(q));
  document.querySelector("[data-share-pdf]").onclick=()=>shareQuote(q);
}
function printPdf(q){
  const old=document.title;document.title=`${q.number}.pdf`;
  const restore=()=>{document.title=old;window.removeEventListener("afterprint",restore)};
  window.addEventListener("afterprint",restore);window.print();setTimeout(restore,3000);
}
async function shareQuote(q){
  const text=`Orçamento ${q.number} — ${q.client.name} — ${money.format(fromCents(quoteTotalCents(q)))}`;
  try{if(navigator.share)await navigator.share({title:`Orçamento ${q.number}`,text});else{await navigator.clipboard.writeText(text);toast("Resumo copiado. Anexe o PDF salvo no aplicativo desejado.")}}catch{}
}

async function saveSettings(){
  const s=state.settings;s.company.name=$("setCompanyName").value.trim();s.company.document=$("setCompanyDocument").value.trim();s.company.phone=$("setCompanyPhone").value.trim();s.company.email=$("setCompanyEmail").value.trim();s.company.address=$("setCompanyAddress").value.trim();
  s.responsible.name=$("setResponsibleName").value.trim();s.responsible.role=$("setResponsibleRole").value.trim();s.responsible.phone=$("setResponsiblePhone").value.trim();
  s.defaults.payment=$("setPayment").value.trim();s.defaults.validity=Math.max(1,Number($("setValidity").value)||7);s.defaults.delivery=$("setDelivery").value.trim();s.defaults.color=$("setColor").value;
  if(!s.company.name)return toast("Informe o nome da empresa.");if(!s.responsible.name)return toast("Informe o responsável.");
  await saveSettingsObject();toast("Configurações salvas neste aparelho.");navigate("home");
}
async function saveSettingsObject(){state.settings.updatedAt=isoNow();await idbPut("settings",clone(state.settings));return true}

async function exportBackup(){
  const payload={app:"OSK Orçamentos Lite",version:1,exportedAt:isoNow(),settings:state.settings,quotes:await idbAll("quotes")};
  const blob=new Blob([JSON.stringify(payload)],{type:"application/json"}),url=URL.createObjectURL(blob),a=document.createElement("a");
  a.href=url;a.download=`osk-lite-backup-${today()}.json`;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  localStorage.setItem("osk-lite.lastBackup",isoNow());toast("Backup completo gerado.");
}
async function importBackup(file){
  try{
    const text=await file.text(),payload=JSON.parse(text);
    if(payload.app!=="OSK Orçamentos Lite"||!Array.isArray(payload.quotes)||!payload.settings)throw new Error("Arquivo incompatível");
    const replace=confirm("Clique em OK para SUBSTITUIR os dados locais. Clique em Cancelar para MESCLAR com os dados existentes.");
    if(replace){await idbClear("quotes");await idbClear("settings")}
    await idbPut("settings",{...defaultSettings(),...payload.settings,key:"main"});
    for(const q of payload.quotes){if(q?.id&&q?.number)await idbPut("quotes",q)}
    state.settings=await idbGet("settings","main");state.quotes=await idbAll("quotes");localStorage.setItem("osk-lite.lastBackup",isoNow());render();toast("Backup restaurado com sucesso.");
  }catch(error){toast(error.message||"Não foi possível restaurar este arquivo.")}finally{$("importFile").value=""}
}
function setupGlobalEvents(){
  $("importFile").onchange=e=>{if(e.target.files[0])importBackup(e.target.files[0])};
  $("imageFile").onchange=e=>{if(e.target.files[0])handleImageFile(e.target.files[0])};
  document.addEventListener("paste",event=>{if(!$("imageZone")||!state.imageZoneHovered)return;const file=[...event.clipboardData.items].find(i=>/^image\/(png|jpeg|webp)$/.test(i.type))?.getAsFile();if(file){event.preventDefault();state.itemDraft=captureItemDraft();handleImageFile(file)}});
  window.addEventListener("beforeunload",event=>{if($("saveState")?.classList.contains("saving")){event.preventDefault();event.returnValue=""}});
}
async function init(){
  try{
    db=await openDB();state.settings=await idbGet("settings","main")||defaultSettings();state.quotes=await idbAll("quotes");
    if(!state.settings.company?.name)state.view="settings";
    render();setupGlobalEvents();registerPWA();
  }catch(error){console.error(error);$("app").innerHTML=`<div class="boot"><span class="brand-fallback">!</span><p>Não foi possível abrir o armazenamento local. Verifique as permissões do navegador.</p></div>`}
}
init();
