/* BioMax NIC-USA · reporte exclusivo para transportador. Solo usuarios admin autorizados. */
(() => {
  let tarifaTransportador = null;
  const $ = id => document.getElementById(id);
  const money = n => 'US$' + Number(n).toFixed(2);
  const num = n => Number(n ?? 0);
  const csvCell = v => '"' + String(v ?? '').replace(/"/g, '""') + '"';
  let filas = [], fecha = '', enviosReporte = [], vueloReporte = '';
  const cols = ['Agencia','Nombre y apellido más teléfono','Dirección exacta de entrega','Ciudad, estado y ZIP','Inventario de artículos en paquete','Peso Managua-Miami (lbs)','Envío US$'];
  const aviso = msg => { $('nicusa-rep-estado').textContent = msg; };
  const sbReady = () => window.supabase;
  async function verificarAdmin(sb) {
    const {data:{user},error:authError} = await sb.auth.getUser();
    if (authError || !user) throw new Error('Iniciá sesión para consultar reportes.');
    const {data:perfil,error} = await sb.from('perfiles').select('rol,activo').eq('id',user.id).single();
    if (error || !perfil?.activo || perfil.rol !== 'admin') throw new Error('Solo un administrador autorizado puede generar este reporte.');
  }
  async function vuelos() {
    const sb = sbReady(); if (!sb) return;
    try {
      await verificarAdmin(sb);
      const {data,error} = await sb.from('nicusa_vuelos').select('id,fecha').order('fecha',{ascending:false}).limit(200);
      if(error) throw error;
      const sel=$('nicusa-rep-vuelo'), previous=sel.value;
      sel.replaceChildren(new Option('Seleccioná un vuelo',''));
      for(const v of data||[]) sel.add(new Option(v.fecha,v.id));
      sel.value=previous;
    } catch(e) { aviso('No se pudieron consultar vuelos: '+e.message); }
  }
  function descargarCsv() {
    const data=[cols,...filas.map(f=>f.values),['TOTAL','','','','',filas.reduce((a,f)=>a+f.peso,0).toFixed(2),filas.reduce((a,f)=>a+f.pago,0).toFixed(2)]];
    const text='\ufeff'+data.map(r=>r.map(csvCell).join(',')).join('\r\n');
    const blob=new Blob([text],{type:'text/csv;charset=utf-8'});
    const url=URL.createObjectURL(blob), a=document.createElement('a');
    a.href=url;a.download='biomax-transportador-nicusa-'+fecha+'.csv';a.click();
    setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
  function imprimir() {
    const w=window.open('','_blank','width=1250,height=850');
    if(!w){aviso('Permití ventanas emergentes para imprimir el reporte.');return;}
    const escape=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
    const heads=cols.map(c=>'<th>'+escape(c)+'</th>').join('');
    const rows=filas.map(f=>'<tr>'+f.values.map(v=>'<td>'+escape(v)+'</td>').join('')+'</tr>').join('');
    const p=filas.reduce((a,f)=>a+f.peso,0),t=filas.reduce((a,f)=>a+f.pago,0);
    w.document.write('<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Transportador NIC-USA '+escape(fecha)+'</title><style>@page{size:landscape;margin:12mm}body{font:11px Arial,sans-serif}h2{margin-bottom:4px}table{width:100%;border-collapse:collapse}td,th{border:1px solid #777;padding:6px;vertical-align:top;white-space:pre-wrap;overflow-wrap:anywhere}th{background:#eee}td:nth-child(5){min-width:200px}</style></head><body><h2>BioMax · Reporte transportador NIC → USA</h2><p>Vuelo: '+escape(fecha)+' · Tarifa: US$'+escape(Number(tarifaTransportador).toFixed(2))+' por libra Managua–Miami</p><table><thead><tr>'+heads+'</tr></thead><tbody>'+rows+'</tbody><tfoot><tr><th colspan="5">TOTAL</th><th>'+p.toFixed(2)+'</th><th>'+money(t)+'</th></tr></tfoot></table></body></html>');
    w.document.close();w.focus();w.print();
  }
  // ZIP sin bibliotecas externas: entradas almacenadas sin compresión adicional (JPG/PNG/WebP ya están comprimidos).
  function crearZip(archivos) {
    const encoder=new TextEncoder(), partes=[], central=[];
    const tabla=new Uint32Array(256);
    for(let n=0;n<256;n++){let c=n;for(let k=0;k<8;k++)c=(c&1)?(0xedb88320^(c>>>1)):(c>>>1);tabla[n]=c>>>0;}
    const crc32=bytes=>{let c=0xffffffff;for(const b of bytes)c=tabla[(c^b)&255]^(c>>>8);return (c^0xffffffff)>>>0;};
    const u16=(d,p,v)=>d.setUint16(p,v,true),u32=(d,p,v)=>d.setUint32(p,v>>>0,true);
    let offset=0;
    for(const archivo of archivos){
      const nombre=encoder.encode(archivo.nombre), contenido=archivo.bytes, crc=crc32(contenido);
      const local=new Uint8Array(30+nombre.length), l=new DataView(local.buffer);
      u32(l,0,0x04034b50);u16(l,4,20);u16(l,6,0x0800);u16(l,8,0);
      u32(l,14,crc);u32(l,18,contenido.length);u32(l,22,contenido.length);u16(l,26,nombre.length);local.set(nombre,30);
      partes.push(local,contenido);
      const cd=new Uint8Array(46+nombre.length),c=new DataView(cd.buffer);
      u32(c,0,0x02014b50);u16(c,4,20);u16(c,6,20);u16(c,8,0x0800);
      u32(c,16,crc);u32(c,20,contenido.length);u32(c,24,contenido.length);u16(c,28,nombre.length);u32(c,42,offset);cd.set(nombre,46);
      central.push(cd);offset+=local.length+contenido.length;
    }
    const start=offset;
    for(const c of central){partes.push(c);offset+=c.length;}
    const end=new Uint8Array(22),v=new DataView(end.buffer);
    u32(v,0,0x06054b50);u16(v,8,archivos.length);u16(v,10,archivos.length);u32(v,12,offset-start);u32(v,16,start);
    partes.push(end);return new Blob(partes,{type:'application/zip'});
  }
  async function descargarFotosZip() {
    const boton=$('nicusa-rep-fotos'), sb=sbReady();
    if(!sb||!enviosReporte.length||!vueloReporte)return;
    boton.disabled=true;
    try {
      await verificarAdmin(sb);
      // No mezclar datos si cambió el vuelo desde la última generación.
      if($('nicusa-rep-vuelo').value!==vueloReporte)throw new Error('Generá nuevamente el reporte para este vuelo.');
      const anexos=new Map();
      const ids=enviosReporte.map(e=>e.id);
      for(let i=0;i<ids.length;i+=100){
        const {data,error}=await sb.from('nicusa_envios_fotos').select('envio_id,ruta,agregado_en').in('envio_id',ids.slice(i,i+100)).order('agregado_en',{ascending:true});
        if(error)throw error;
        for(const f of data||[]){if(!anexos.has(f.envio_id))anexos.set(f.envio_id,[]);anexos.get(f.envio_id).push(f.ruta);}
      }
      const archivos=[], fallos=[];
      // Usar el nombre del destinatario; desambiguar nombres repetidos por referencia.
      const nombreCarpeta = envio => String(envio.destinatario || 'Destinatario sin nombre')
        .normalize('NFC').replace(/[\\/:*?"<>|\x00-\x1f]/g, ' ').replace(/\s+/g, ' ').trim().replace(/[. ]+$/g, '').slice(0,90) || 'Destinatario sin nombre';
      const conteos = new Map();
      for(const e of enviosReporte){
        const nombre=nombreCarpeta(e);
        conteos.set(nombre.toLocaleLowerCase(), (conteos.get(nombre.toLocaleLowerCase())||0)+1);
      }
      for(let i=0;i<enviosReporte.length;i++){
        const envio=enviosReporte[i], ref=String(envio.id).slice(0,8).toUpperCase();
        const nombre=nombreCarpeta(envio);
        const carpeta=conteos.get(nombre.toLocaleLowerCase())>1 ? nombre+' - '+ref : nombre;
        const rutas=[...new Set([envio.foto_ruta,...(anexos.get(envio.id)||[])].filter(Boolean))];
        for(let j=0;j<rutas.length;j++){
          aviso('Descargando fotografías '+(i+1)+'/'+enviosReporte.length+' · '+ref+' · '+(j+1)+'/'+rutas.length);
          try {
            const {data,error}=await sb.storage.from('nicusa-fotos').download(rutas[j]);
            if(error)throw error;
            const ext=(rutas[j].split('.').pop()||'jpg').toLowerCase();
            archivos.push({nombre:carpeta+'/Foto_'+String(j+1).padStart(2,'0')+'.'+(/^(jpg|jpeg|png|webp)$/.test(ext)?ext:'jpg'),bytes:new Uint8Array(await data.arrayBuffer())});
          }catch(e){fallos.push(ref+' foto '+(j+1)+': '+e.message);}
        }
      }
      if(!archivos.length)throw new Error('No se pudieron descargar fotografías del vuelo.');
      // No entregar un ZIP incompleto como si fuera el respaldo íntegro.
      if(fallos.length)throw new Error('Descarga incompleta ('+fallos.length+' fotografía(s)). No se generó ZIP. '+fallos.slice(0,3).join(' · '));
      if(archivos.length>65535)throw new Error('Demasiadas fotografías para un único ZIP.');
      aviso('Preparando ZIP con '+archivos.length+' fotografía(s)…');
      const blob=crearZip(archivos), url=URL.createObjectURL(blob), a=document.createElement('a');
      a.href=url;a.download='biomax-fotos-transportador-nicusa-'+fecha+'.zip';document.body.append(a);a.click();a.remove();
      setTimeout(()=>URL.revokeObjectURL(url),30000);
      aviso('ZIP generado: '+archivos.length+' fotografía(s) de '+enviosReporte.length+' declaración(es) del vuelo '+fecha+'.');
    }catch(e){aviso('No se pudo generar el ZIP: '+e.message);}
    finally{boton.disabled=!enviosReporte.length;}
  }
  async function generar() {
    const sb=sbReady(), id=$('nicusa-rep-vuelo').value;
    if(!id){aviso('Seleccioná primero una fecha de vuelo.');return;}
    $('nicusa-rep-csv').disabled=true;$('nicusa-rep-imprimir').disabled=true;$('nicusa-rep-fotos').disabled=true;
    enviosReporte=[];vueloReporte='';
    filas=[];aviso('Consultando declaraciones del vuelo…');
    try {
      if(!sb)throw new Error('No hay conexión con Supabase.');
      await verificarAdmin(sb);
      fecha=$('nicusa-rep-vuelo').selectedOptions[0].textContent;
      vueloReporte=id;
      const configResult = await sb.from('nicusa_configuracion').select('tarifa_transportador').limit(1).single();
      if(configResult.error) throw configResult.error;
      tarifaTransportador = Number(configResult.data?.tarifa_transportador);
      if(!Number.isFinite(tarifaTransportador) || tarifaTransportador < 0) throw new Error('Tarifa del transportador no configurada.');
      const [agenciasResult]=await Promise.all([sb.from('agencias').select('id,nombre')]);
      if(agenciasResult.error)throw agenciasResult.error;
      const agencias=new Map((agenciasResult.data||[]).map(a=>[a.id,a.nombre]));
      let registros=[];
      for(let desde=0;;desde+=500){
        const {data,error}=await sb.from('nicusa_envios').select('id,agencia_id,destinatario,destinatario_telefono,calle,apartamento,ciudad,estado,zip,inventario,peso_real_agencia,foto_ruta').eq('vuelo_id',id).order('id',{ascending:true}).range(desde,desde+499);
        if(error)throw error;
        registros.push(...(data||[]));
        if(!data || data.length<500)break;
      }
      // Orden A-Z por agencia y luego por destinatario, tanto en pantalla como en CSV,
      // impresión y recorrido del ZIP de fotografías. No modifica los datos guardados.
      const compararTexto = (a, b) => String(a ?? '').localeCompare(String(b ?? ''), 'es', { sensitivity: 'base', numeric: true });
      registros.sort((a, b) =>
        compararTexto(agencias.get(a.agencia_id) || 'Agencia sin nombre', agencias.get(b.agencia_id) || 'Agencia sin nombre') ||
        compararTexto(a.destinatario, b.destinatario) ||
        compararTexto(a.id, b.id)
      );
      enviosReporte=registros;
      for(const r of registros){
        const peso=num(r.peso_real_agencia);
        if(!Number.isFinite(peso)||peso<=0)throw new Error('Peso real inválido en declaración '+r.id+'. Corregilo antes de emitir el reporte.');
        const pago=Math.round((peso*tarifaTransportador+Number.EPSILON)*100)/100;
        const values=[agencias.get(r.agencia_id)||'Agencia sin nombre', [r.destinatario,r.destinatario_telefono].filter(Boolean).join(' · '),[r.calle,r.apartamento].filter(Boolean).join(', '),[r.ciudad,r.estado,r.zip].filter(Boolean).join(', '),r.inventario||'',peso.toFixed(2),pago.toFixed(2)];
        filas.push({values,peso,pago});
      }
      const tbody=$('nicusa-rep-tabla').querySelector('tbody');tbody.replaceChildren();
      for(const f of filas){const tr=tbody.insertRow();for(const v of f.values){const td=tr.insertCell();td.textContent=v;td.style.whiteSpace='pre-wrap';td.style.verticalAlign='top';}}
      $('nicusa-rep-peso').textContent=filas.reduce((a,f)=>a+f.peso,0).toFixed(2);
      $('nicusa-rep-total').textContent=money(filas.reduce((a,f)=>a+f.pago,0));
      $('nicusa-rep-csv').disabled=!filas.length;$('nicusa-rep-imprimir').disabled=!filas.length;$('nicusa-rep-fotos').disabled=!filas.length;
      aviso(filas.length+' declaración(es) del vuelo '+fecha+'. Solo peso real y pago al transportador.');
    }catch(e){aviso('No se pudo generar el reporte: '+e.message);}
  }
  function init(){
    if(!$('nicusa-rep-generar'))return;
    $('nicusa-rep-generar').addEventListener('click',generar);
    $('nicusa-rep-csv').addEventListener('click',descargarCsv);
    $('nicusa-rep-fotos').addEventListener('click',descargarFotosZip);
    $('nicusa-rep-imprimir').addEventListener('click',imprimir);
    $('nicusa-rep-vuelo').addEventListener('focus',vuelos);
    vuelos();
  }
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init);else init();
})();
