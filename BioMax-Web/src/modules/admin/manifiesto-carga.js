// BIO-REP-001 · Manifiesto de Carga. Consultas de solo lectura.
export function setupManifiestoCarga(supabase) {
  const $ = id => document.getElementById(id);
  if (!$('mf-generar')) return;
  const esc = x => String(x ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const norm = x => String(x ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
  const mod = x => norm(x).includes('aer') ? 'aereo' : norm(x).includes('mar') ? 'mar' : '';
  const weight = x => Number(x || 0).toFixed(2);
  const collator = new Intl.Collator('es',{sensitivity:'base',numeric:true});
  const selected = id => [...$(id).selectedOptions].map(o=>o.value);
  const state = { agencias:[], cortes:[], filas:[], modalidad:'aereo', corteTexto:'' };
  async function leer(tabla, columnas) {
    const out=[];
    for(let offset=0;offset<100000;offset+=1000){
      const {data,error}=await supabase.from(tabla).select(columnas).order('id',{ascending:true}).range(offset,offset+999);
      if(error)throw error;
      out.push(...(data||[]));
      if(!data || data.length<1000)return out;
    }
    throw new Error('Más de 100,000 registros. Acotá la consulta.');
  }
  function setStatus(s){$('mf-estado').textContent=s;}
  function renderCortes(){
    const previous=selected('mf-cortes');
    const modalidad=$('mf-modalidad').value;
    const numeros=[...new Set(state.cortes.filter(c=>mod(c.tipo_envio)===modalidad).map(c=>String(c.numero_corte)))].sort(collator.compare);
    $('mf-cortes').innerHTML=numeros.map(n=>`<option value="${esc(n)}">${esc(n)}</option>`).join('');
    [...$('mf-cortes').options].forEach(o=>o.selected=previous.includes(o.value));
    renderTipo();
  }
  function renderTipo(){
    const t=$('mf-tipo').value;
    $('mf-cortes').disabled=t==='todos';
    $('mf-cortes').multiple=t==='varios';
    if(t==='uno' && $('mf-cortes').options.length && $('mf-cortes').selectedIndex<0)$('mf-cortes').selectedIndex=0;
  }
  async function catalogo(){
    try {
      setStatus('Cargando cortes y agencias…');
      const [agencias,cortes]=await Promise.all([leer('agencias','id,nombre'),leer('cortes_contenedores','id,agencia_id,numero_corte,tipo_envio,fecha_corte')]);
      state.agencias=agencias.sort((a,b)=>collator.compare(a.nombre||'',b.nombre||''));state.cortes=cortes;
      $('mf-agencias').innerHTML=state.agencias.map(a=>`<option value="${esc(a.id)}">${esc(a.nombre||'Agencia sin nombre')}</option>`).join('');
      renderCortes();setStatus('Seleccioná modalidad, cortes y agencias. Sin agencias seleccionadas se incluyen todas.');
    }catch(e){setStatus('No se pudo cargar el catálogo: '+e.message);}
  }
  function tablaHTML(){
    const filas=state.filas;
    const groups=new Map();
    for(const f of filas){if(!groups.has(f.agencia))groups.set(f.agencia,[]);groups.get(f.agencia).push(f);}
    let html=`<div id="mf-printable"><h3>BioMax Logistics · Manifiesto de Carga</h3><p>USA → Nicaragua · ${esc(state.modalidad==='aereo'?'Aéreo':'Marítimo')} · ${esc(state.corteTexto)}</p><p>Generado: ${esc(new Date().toLocaleString('es-NI'))}</p>`;
    let pesoTotal=0;
    for(const [agencia,items] of groups){
      const peso=items.reduce((n,f)=>n+f.peso,0);pesoTotal+=peso;
      const trackings=new Map();for(const f of items){const k=norm(f.tracking).trim();trackings.set(k,(trackings.get(k)||0)+1);}
      html+=`<h4>${esc(agencia)} — ${items.length} ${items.length===1?'bulto':'bultos'} · ${weight(peso)} lb</h4><div class="table-responsive" style="overflow-x:auto"><table class="data-table" style="width:100%;min-width:650px"><thead><tr><th>#</th><th>Cliente</th><th>Tracking</th><th>Corte</th><th>Peso (lb)</th></tr></thead><tbody>`;
      items.forEach((f,i)=>{const repetido=trackings.get(norm(f.tracking).trim())>1;html+=`<tr><td>${i+1}</td><td>${esc(f.cliente)}</td><td>${esc(f.tracking)}${repetido?' ⚠ Repetido':''}</td><td>${esc(f.corte)}</td><td>${weight(f.peso)}</td></tr>`;});
      html+=`<tr><td colspan="4"><strong>Subtotal ${esc(agencia)} · ${items.length} ${items.length===1?'bulto':'bultos'} · ${trackings.size} trackings distintos</strong></td><td><strong>${weight(peso)}</strong></td></tr></tbody></table></div>`;
    }
    html+=`<h3>Total general: ${filas.length} ${filas.length===1?'bulto':'bultos'} · ${weight(pesoTotal)} lb · ${groups.size} agencias</h3></div>`;
    $('mf-resultado').innerHTML=html;
  }
  async function generar(){
    const btn=$('mf-generar');btn.disabled=true;
    for(const id of ['mf-csv','mf-png','mf-pdf'])$(id).disabled=true;
    try {
      if(!state.cortes.length)await catalogo();
      const modalidad=$('mf-modalidad').value,tipo=$('mf-tipo').value,numeros=selected('mf-cortes');
      if(tipo!=='todos' && !numeros.length)throw new Error('Seleccioná al menos un corte.');
      const desde=$('mf-desde').value,hasta=$('mf-hasta').value,filtrarFechas=$('mf-fechas').checked;
      if(filtrarFechas && desde && hasta && desde>hasta)throw new Error('La fecha inicial no puede superar la final.');
      const agenciasSel=selected('mf-agencias');
      const cortes=state.cortes.filter(c=>mod(c.tipo_envio)===modalidad && (tipo==='todos'||numeros.includes(String(c.numero_corte))) && (!agenciasSel.length||agenciasSel.includes(c.agencia_id)) && (!filtrarFechas || ((!desde||c.fecha_corte>=desde)&&(!hasta||c.fecha_corte<=hasta))));
      if(!cortes.length)throw new Error('No hay cortes para estos filtros.');
      const agenciasMap=new Map(state.agencias.map(a=>[a.id,a.nombre||'Agencia sin nombre']));
      const corteMap=new Map(cortes.map(c=>[c.id,c]));
      const paquetes=[];
      // Consultas en grupos pequeños para respetar los límites de URL y paginación de Supabase.
      for(let i=0;i<cortes.length;i+=40){
        const ids=cortes.slice(i,i+40).map(c=>c.id);
        for(let offset=0;offset<100000;offset+=1000){
          const {data,error}=await supabase.from('paquetes_bultos').select('id,agencia_id,corte_id,cliente_nombre,tracking,peso_lbs,tipo_envio').in('corte_id',ids).order('id',{ascending:true}).range(offset,offset+999);
          if(error)throw error;
          paquetes.push(...(data||[]));if(!data||data.length<1000)break;
          if(offset>=99000)throw new Error('Demasiados paquetes; acotá el filtro.');
        }
      }
      state.filas=paquetes.filter(p=>corteMap.has(p.corte_id)).map(p=>{
        const c=corteMap.get(p.corte_id);
        return {id:p.id,agencia:agenciasMap.get(c.agencia_id)||'Agencia sin nombre',cliente:p.cliente_nombre||'',tracking:p.tracking||'',peso:Number(p.peso_lbs)||0,corte:String(c.numero_corte),corteId:c.id};
      }).sort((a,b)=>collator.compare(a.agencia,b.agencia)||collator.compare(a.cliente,b.cliente)||collator.compare(a.tracking,b.tracking)||a.id-b.id);
      state.modalidad=modalidad;state.corteTexto=tipo==='todos'?'Acumulado general':`Corte${numeros.length===1?'':'s'} ${numeros.join(', ')}`;
      if(filtrarFechas)state.corteTexto+=` · Fechas ${desde||'inicio'} a ${hasta||'hoy'}`;
      tablaHTML();setStatus(`${state.filas.length} bultos encontrados. Reporte de solo lectura.`);
      for(const id of ['mf-csv','mf-png','mf-pdf'])$(id).disabled=!state.filas.length;
    }catch(e){setStatus('No se pudo generar el manifiesto: '+e.message);$('mf-resultado').innerHTML='';state.filas=[];}
    finally{btn.disabled=false;}
  }
  function save(blob,name){const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1500);}
  const filename=ext=>`BioMax_Manifiesto_Carga_${new Date().toISOString().slice(0,10)}.${ext}`;
  $('mf-csv').addEventListener('click',()=>{
    const quote=v=>'"'+String(v??'').replace(/"/g,'""')+'"';
    const rows=[['Agencia','Cliente','Tracking','Corte','Peso (lb)'],...state.filas.map(f=>[f.agencia,f.cliente,f.tracking,f.corte,weight(f.peso)])];
    save(new Blob(['\ufeff'+rows.map(r=>r.map(quote).join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'}),filename('csv'));
  });
  $('mf-pdf').addEventListener('click',()=>{
    const html=$('mf-printable')?.outerHTML;if(!html)return;
    const w=window.open('','_blank');if(!w){setStatus('Permití las ventanas emergentes para imprimir el PDF.');return;}
    w.document.write('<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Manifiesto de Carga</title><style>body{font:12px Arial;margin:20px;color:#111}table{border-collapse:collapse;width:100%;margin-bottom:20px}th,td{border:1px solid #aaa;padding:5px;text-align:left}h4{page-break-after:avoid}tr{page-break-inside:avoid}@page{size:A4 landscape;margin:12mm}</style></head><body>'+html+'</body></html>');w.document.close();w.focus();setTimeout(()=>w.print(),300);
  });
  $('mf-png').addEventListener('click',()=>{
    // PNG generado directamente, sin bibliotecas externas.
    const lines=[['BIOMAX LOGISTICS · MANIFIESTO DE CARGA'],[state.modalidad.toUpperCase()+' · '+state.corteTexto]];
    let current='',count=0,subtotal=0;for(const f of state.filas){if(current!==f.agencia){if(current)lines.push(['SUBTOTAL '+current+': '+count+' bultos · '+weight(subtotal)+' lb']);current=f.agencia;count=0;subtotal=0;lines.push(['AGENCIA: '+current]);}count++;subtotal+=f.peso;lines.push([f.cliente+' | '+f.tracking+' | Corte '+f.corte+' | '+weight(f.peso)+' lb']);}if(current)lines.push(['SUBTOTAL '+current+': '+count+' bultos · '+weight(subtotal)+' lb']);
    lines.push([`TOTAL: ${state.filas.length} bultos · ${weight(state.filas.reduce((n,f)=>n+f.peso,0))} lb`]);
    const width=1400,rowH=32,limit=90;
    for(let start=0,part=1;start<lines.length;start+=limit,part++){
      const chunk=lines.slice(start,start+limit),canvas=document.createElement('canvas');canvas.width=width;canvas.height=80+chunk.length*rowH;
      const ctx=canvas.getContext('2d');ctx.fillStyle='#fff';ctx.fillRect(0,0,width,canvas.height);ctx.font='20px Arial';
      chunk.forEach((l,i)=>{ctx.fillStyle=l[0].startsWith('AGENCIA:')?'#134b8c':'#111827';ctx.font=l[0].startsWith('AGENCIA:')||i===0?'bold 21px Arial':'19px Arial';ctx.fillText(l[0].slice(0,115),24,55+i*rowH);});
      canvas.toBlob(blob=>{if(blob)save(blob,filename('png').replace('.png',`_parte_${part}.png`));},'image/png');
    }
  });
  $('mf-modalidad').addEventListener('change',renderCortes);
  $('mf-tipo').addEventListener('change',renderTipo);
  $('mf-fechas').addEventListener('change',()=>{$('mf-fechas-panel').style.display=$('mf-fechas').checked?'flex':'none';});
  $('mf-generar').addEventListener('click',generar);
  catalogo();
}
