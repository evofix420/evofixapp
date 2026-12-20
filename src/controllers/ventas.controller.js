import QRCode from 'qrcode';
import { supabase } from '../config/supabase.js';
import { numeroALetras } from '../utils/numeroALetras.js';
import {
  DOCUMENTO_VARIOS,
  TIPOS_DOC_VALIDOS,
  parsePositiveInt
} from '../utils/clientes.validator.js';

const TIPOS_COMPROBANTE_VALIDOS = new Set(['00', '03', '01']);
const ESTADOS_VENTA_ANULADA = new Set(['anulado', 'anulada', 'rechazado', 'baja']);
const REGEX_FECHA_ISO = /^\d{4}-\d{2}-\d{2}$/;

const SELECT_TICKET_COMPLETO = `
  *,
  series_comprobantes ( tipo_comprobante, serie ),
  talleres ( ruc, razon_social, nombre_comercial, direccion, telefono, logo_url ),
  clientes ( tipo_doc_codigo, numero_documento, nombres, apellido_paterno, apellido_materno, razon_social ),
  comprobante_detalles ( descripcion, cantidad, precio_unitario, subtotal ),
  pagos ( monto, metodo_pago, numero_operacion ),
  ordenes_servicio ( codigo_tracking )
`;

function obtenerFrontendUrlBase() {
  const raw = process.env.FRONTEND_URL || '';
  const primera = raw
    .split(',')
    .map(u => u.trim().replace(/\/+$/, ''))
    .find(Boolean);
  return primera || 'http://localhost:4200';
}

function construirUrlPublicaQr(serie, correlativoFormateado) {
  return `${obtenerFrontendUrlBase()}/consulta/${serie}-${correlativoFormateado}`;
}

function esComprobanteAnulado(comp) {
  return ESTADOS_VENTA_ANULADA.has(String(comp?.estado || '').trim().toLowerCase());
}

// Helper para construir siempre el nombre completo (Nombres + Apellidos o Razón Social)
function construirClienteDoc(cli) {
  if (!cli) {
    return {
      tipo_doc_codigo: '1',
      numero_documento: DOCUMENTO_VARIOS,
      nombres: 'CLIENTES VARIOS',
      apellido_paterno: '',
      apellido_materno: '',
      razon_social: null,
      nombre_mostrar: 'CLIENTES VARIOS'
    };
  }

  const esRuc = String(cli.tipo_doc_codigo) === '6';
  const nombreCompletoPersona = [
    cli.nombres,
    cli.apellido_paterno,
    cli.apellido_materno
  ]
    .filter(Boolean)
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();

  const nombreMostrar = esRuc
    ? (cli.razon_social || nombreCompletoPersona || 'CLIENTE EMPRESA').trim()
    : (nombreCompletoPersona || cli.razon_social || 'CLIENTES VARIOS').trim();

  return {
    tipo_doc_codigo: cli.tipo_doc_codigo || '1',
    numero_documento: cli.numero_documento || DOCUMENTO_VARIOS,
    nombres: cli.nombres || '',
    apellido_paterno: cli.apellido_paterno || '',
    apellido_materno: cli.apellido_materno || '',
    razon_social: cli.razon_social || null,
    nombre_mostrar: nombreMostrar
  };
}

// Helper para obtener fecha YYYY-MM-DD en zona horaria de Perú (America/Lima)
function obtenerFechaPeruISO(fecha = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Lima',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(fecha);
}

// Helper unificado para formatear un comprobante de BD al objeto esperado por <app-ticket-termico>
async function formatearTicketCompleto(comp) {
  const serie = comp.series_comprobantes?.serie || 'T001';
  const tipoComprobante = comp.series_comprobantes?.tipo_comprobante || '00';
  const correlativoFormateado = String(comp.correlativo).padStart(8, '0');
  const clienteDoc = construirClienteDoc(comp.clientes);
  const pagoPrincipal = Array.isArray(comp.pagos) && comp.pagos.length > 0 ? comp.pagos[0] : null;
  const total = Number(comp.total || 0);
  const urlPublicaQr = construirUrlPublicaQr(serie, correlativoFormateado);
  const qrBase64 = await QRCode.toDataURL(urlPublicaQr);

  return {
    id: comp.id,
    numero_documento: `${serie}-${correlativoFormateado}`,
    tipo_comprobante: tipoComprobante,
    estado: comp.estado || 'emitido',
    fecha_emision: comp.creado_en,
    emisor: comp.talleres,
    cliente: clienteDoc,
    items: comp.comprobante_detalles || [],
    op_gravada: Number(comp.op_gravada || 0),
    igv: Number(comp.igv || 0),
    descuento: Number(comp.descuento || 0),
    total,
    total_letras: numeroALetras(total),
    pago: pagoPrincipal
      ? {
          monto_abonado: Number(pagoPrincipal.monto || 0),
          metodo_pago: pagoPrincipal.metodo_pago,
          numero_operacion: pagoPrincipal.numero_operacion
        }
      : null,
    orden_tracking: comp.ordenes_servicio?.codigo_tracking || null,
    qr_texto: comp.hash_qr,
    qr_url: urlPublicaQr,
    qr_base64: qrBase64
  };
}

// Helper para buscar comprobante por hash_qr, SERIE-CORRELATIVO, URL o ID
async function buscarComprobantePorCodigo(rawCodigo, tallerId = null) {
  let raw = String(rawCodigo || '').trim();
  if (!raw) return null;

  // Si viene dentro de una URL (ej: https://.../consulta/NV01-00000001 o /ticket/...)
  if (raw.includes('/consulta/')) {
    raw = raw.split('/consulta/').pop().split('?')[0].trim();
  } else if (raw.includes('/ticket/')) {
    raw = raw.split('/ticket/').pop().split('?')[0].trim();
  }

  // 1. Búsqueda directa por cadena QR SUNAT exacta (hash_qr)
  let queryHash = supabase
    .from('comprobantes_venta')
    .select(SELECT_TICKET_COMPLETO)
    .eq('hash_qr', raw);

  if (tallerId) queryHash = queryHash.eq('taller_id', tallerId);
  const { data: porHash } = await queryHash.maybeSingle();
  if (porHash) return porHash;

  // 2. Si viene formato SUNAT separado por '|' pero con espacios o variaciones
  if (raw.includes('|')) {
    const partes = raw.split('|');
    const ruc = partes[0]?.trim();
    const tipo = partes[1]?.trim();
    const serie = partes[2]?.trim();
    const corrStr = partes[3]?.trim() || '';

    if (serie && /^\d+$/.test(corrStr)) {
      const correlativo = Number(corrStr);
      let querySerie = supabase
        .from('series_comprobantes')
        .select('id, taller_id, talleres!inner(ruc)')
        .ilike('serie', serie);

      if (tipo) querySerie = querySerie.eq('tipo_comprobante', tipo);
      if (tallerId) {
        querySerie = querySerie.eq('taller_id', tallerId);
      } else if (ruc && ruc !== '00000000000') {
        querySerie = querySerie.eq('talleres.ruc', ruc);
      }

      const { data: seriesMatch } = await querySerie;
      if (seriesMatch?.length) {
        const serieIds = seriesMatch.map(s => s.id);
        let qComp = supabase
          .from('comprobantes_venta')
          .select(SELECT_TICKET_COMPLETO)
          .in('serie_id', serieIds)
          .eq('correlativo', correlativo);

        if (tallerId) qComp = qComp.eq('taller_id', tallerId);
        const { data: porPipe } = await qComp.maybeSingle();
        if (porPipe) return porPipe;
      }
    }
  }

  // 3. Si viene formato SERIE-CORRELATIVO (ej: NV01-00000001 o NV01-1)
  if (raw.includes('-')) {
    const [serieStr, corrRaw] = raw.split('-');
    const corrStr = corrRaw?.trim() || '';
    if (serieStr?.trim() && /^\d+$/.test(corrStr)) {
      const correlativo = Number(corrStr);
      let querySerie = supabase
        .from('series_comprobantes')
        .select('id')
        .ilike('serie', serieStr.trim());

      if (tallerId) querySerie = querySerie.eq('taller_id', tallerId);
      const { data: seriesMatch } = await querySerie;

      if (seriesMatch?.length) {
        const serieIds = seriesMatch.map(s => s.id);
        let qComp = supabase
          .from('comprobantes_venta')
          .select(SELECT_TICKET_COMPLETO)
          .in('serie_id', serieIds)
          .eq('correlativo', correlativo);

        if (tallerId) qComp = qComp.eq('taller_id', tallerId);
        const { data: porSerieCorr } = await qComp.limit(1).maybeSingle();
        if (porSerieCorr) return porSerieCorr;
      }
    }
  }

  // 4. Si es un ID numérico directo
  if (/^\d+$/.test(raw)) {
    let qId = supabase
      .from('comprobantes_venta')
      .select(SELECT_TICKET_COMPLETO)
      .eq('id', Number(raw));

    if (tallerId) qId = qId.eq('taller_id', tallerId);
    const { data: porId } = await qId.maybeSingle();
    if (porId) return porId;
  }

  return null;
}

async function obtenerOCrearClientesVarios(tallerId) {
  const { data: existente, error: errFind } = await supabase
    .from('clientes')
    .select('*')
    .eq('taller_id', tallerId)
    .eq('numero_documento', DOCUMENTO_VARIOS)
    .maybeSingle();

  if (errFind) throw errFind;
  if (existente) return existente;

  const { data: nuevoVarios, error: errVarios } = await supabase
    .from('clientes')
    .insert([{
      taller_id: tallerId,
      tipo_doc_codigo: '1',
      numero_documento: DOCUMENTO_VARIOS,
      nombres: 'CLIENTES VARIOS'
    }])
    .select()
    .single();

  if (errVarios) throw errVarios;
  return nuevoVarios;
}

// 1. Emitir Venta / Ticket Térmico (Soporta venta directa o cobro de Orden de Servicio)
export const emitirTicketVenta = async (req, res) => {
  try {
    const tallerId = req.user?.taller_id;
    const usuarioId = req.user?.id;

    if (!tallerId || !usuarioId) {
      return res.status(401).json({ ok: false, mensaje: 'Sesión inválida' });
    }

    const {
      tipo_comprobante = '00',
      cliente_id,
      orden_id = null,
      items = [],
      descuento = 0,
      metodo_pago = 'efectivo',
      numero_operacion = null,
      monto_pagado
    } = req.body;

    const tipoCompStr = String(tipo_comprobante || '00').trim();
    if (!TIPOS_COMPROBANTE_VALIDOS.has(tipoCompStr)) {
      return res.status(400).json({ ok: false, mensaje: 'Tipo de comprobante inválido (00, 03 o 01)' });
    }

    if (!Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ ok: false, mensaje: 'El ticket debe tener al menos un ítem' });
    }

    const descuentoNum = Math.max(0, Number(descuento) || 0);

    // A. Validar ítems antes de tocar correlativos o clientes
    let sumaItems = 0;
    const detallesPreparados = [];
    for (const item of items) {
      const cantidad = Number(item?.cantidad);
      const precioUnitario = Number(item?.precio_unitario);
      const descripcion = String(item?.descripcion || '').trim();

      if (!descripcion || !Number.isFinite(cantidad) || cantidad <= 0 || !Number.isFinite(precioUnitario) || precioUnitario < 0) {
        return res.status(400).json({
          ok: false,
          mensaje: 'Cada ítem del ticket requiere descripción, cantidad mayor a 0 y precio válido.'
        });
      }

      const prodId =
        item?.producto_id !== null && item?.producto_id !== undefined && String(item.producto_id).trim() !== ''
          ? parsePositiveInt(item.producto_id)
          : null;

      if (item?.producto_id !== null && item?.producto_id !== undefined && String(item.producto_id).trim() !== '' && !prodId) {
        return res.status(400).json({ ok: false, mensaje: 'ID de producto inválido en el carrito' });
      }

      const subtotal = Number((cantidad * precioUnitario).toFixed(2));
      sumaItems += subtotal;
      detallesPreparados.push({
        producto_id: prodId,
        descripcion,
        cantidad,
        precio_unitario: precioUnitario,
        subtotal
      });
    }

    // B. Validar orden vinculada dentro del mismo taller (si corresponde)
    let ordenExistente = null;
    if (orden_id !== null && orden_id !== undefined && String(orden_id).trim() !== '') {
      const ordenIdNum = parsePositiveInt(orden_id);
      if (!ordenIdNum) {
        return res.status(400).json({ ok: false, mensaje: 'ID de orden inválido' });
      }

      const { data: ordData, error: ordErr } = await supabase
        .from('ordenes_servicio')
        .select('id, cliente_id, total_pagado, codigo_tracking')
        .eq('id', ordenIdNum)
        .eq('taller_id', tallerId)
        .maybeSingle();

      if (ordErr) throw ordErr;
      if (!ordData) {
        return res.status(404).json({ ok: false, mensaje: 'La orden seleccionada no pertenece a tu taller' });
      }
      ordenExistente = ordData;
    }

    // C. Obtener datos del taller (incluyendo logo_url)
    const { data: taller, error: tallerErr } = await supabase
      .from('talleres')
      .select('ruc, razon_social, nombre_comercial, direccion, telefono, logo_url')
      .eq('id', tallerId)
      .single();

    if (tallerErr) throw tallerErr;

    // D. Resolver cliente dentro del taller (ID explícito, cliente_id de orden, cliente_nuevo o CLIENTES VARIOS)
    const tieneClienteId =
      cliente_id !== null && cliente_id !== undefined && String(cliente_id).trim() !== '';
    let clienteFinalId = null;

    if (tieneClienteId) {
      const parsedId = parsePositiveInt(cliente_id);
      if (!parsedId) {
        return res.status(400).json({ ok: false, mensaje: 'ID de cliente inválido' });
      }
      clienteFinalId = parsedId;
    } else if (!req.body.cliente_nuevo?.numero_documento && ordenExistente?.cliente_id) {
      clienteFinalId = ordenExistente.cliente_id;
    }

    let clienteDoc = construirClienteDoc(null);

    if (clienteFinalId) {
      const { data: cliData, error: cliErr } = await supabase
        .from('clientes')
        .select('*')
        .eq('id', clienteFinalId)
        .eq('taller_id', tallerId)
        .maybeSingle();

      if (cliErr) throw cliErr;
      if (!cliData) {
        return res.status(404).json({ ok: false, mensaje: 'El cliente seleccionado no pertenece a tu taller' });
      }
      clienteFinalId = cliData.id;
      clienteDoc = construirClienteDoc(cliData);
    } else if (req.body.cliente_nuevo?.numero_documento) {
      const {
        tipo_doc_codigo = '1',
        numero_documento,
        nombres,
        apellido_paterno = '',
        apellido_materno = '',
        razon_social = '',
        nombre_completo = ''
      } = req.body.cliente_nuevo;

      const tipoDocRaw = String(tipo_doc_codigo || '1').trim();
      const tipoDocFinal = TIPOS_DOC_VALIDOS.has(tipoDocRaw) ? tipoDocRaw : '1';
      const docRaw = String(numero_documento).trim().replace(/\s+/g, '');
      const docLimpio = tipoDocFinal === '4' ? docRaw.toUpperCase() : docRaw;

      if (docLimpio === DOCUMENTO_VARIOS) {
        const cliVarios = await obtenerOCrearClientesVarios(tallerId);
        clienteFinalId = cliVarios.id;
        clienteDoc = construirClienteDoc(cliVarios);
      } else {
        let { data: cliExistente, error: findCliErr } = await supabase
          .from('clientes')
          .select('*')
          .eq('taller_id', tallerId)
          .eq('numero_documento', docLimpio)
          .maybeSingle();

        if (findCliErr) throw findCliErr;

        if (!cliExistente) {
          const esRuc = tipoDocFinal === '6';
          const nombresFinal = esRuc ? null : (nombres || nombre_completo || 'CLIENTE').trim();
          const razonFinal = esRuc ? (razon_social || nombre_completo || 'CLIENTE EMPRESA').trim() : null;

          const { data: creado, error: crearCliErr } = await supabase
            .from('clientes')
            .insert([{
              taller_id: tallerId,
              tipo_doc_codigo: tipoDocFinal,
              numero_documento: docLimpio,
              nombres: nombresFinal,
              apellido_paterno: esRuc ? null : (apellido_paterno || '').trim() || null,
              apellido_materno: esRuc ? null : (apellido_materno || '').trim() || null,
              razon_social: razonFinal
            }])
            .select()
            .single();

          if (crearCliErr) throw crearCliErr;
          cliExistente = creado;
        }

        clienteFinalId = cliExistente.id;
        clienteDoc = construirClienteDoc(cliExistente);
      }
    } else {
      const cliVarios = await obtenerOCrearClientesVarios(tallerId);
      clienteFinalId = cliVarios.id;
      clienteDoc = construirClienteDoc(cliVarios);
    }

    // E. Obtener serie activa y aumentar correlativo
    const { data: serieObj, error: serieErr } = await supabase
      .from('series_comprobantes')
      .select('*')
      .eq('taller_id', tallerId)
      .eq('tipo_comprobante', tipoCompStr)
      .eq('activo', true)
      .limit(1)
      .maybeSingle();

    if (serieErr) throw serieErr;
    if (!serieObj) {
      return res.status(400).json({
        ok: false,
        mensaje: `No hay serie activa configurada para el tipo ${tipoCompStr}`
      });
    }

    const nuevoCorrelativo = Number(serieObj.correlativo_actual || 0) + 1;
    const { error: updSerieErr } = await supabase
      .from('series_comprobantes')
      .update({ correlativo_actual: nuevoCorrelativo })
      .eq('id', serieObj.id)
      .eq('taller_id', tallerId);

    if (updSerieErr) throw updSerieErr;

    // F. Calcular totales e IGV (18% incluido en precio de venta, estándar retail Perú)
    const total = Number(Math.max(0, sumaItems - descuentoNum).toFixed(2));
    const opGravada = Number((total / 1.18).toFixed(2));
    const igv = Number((total - opGravada).toFixed(2));
    const totalLetras = numeroALetras(total);
    const correlativoFormateado = String(nuevoCorrelativo).padStart(8, '0');
    const fechaEmision = obtenerFechaPeruISO();

    // G. Cadena QR estándar SUNAT
    const cadenaQrSunat = `${taller.ruc || '00000000000'}|${tipoCompStr}|${serieObj.serie}|${correlativoFormateado}|${igv.toFixed(2)}|${total.toFixed(2)}|${fechaEmision}|${clienteDoc.tipo_doc_codigo}|${clienteDoc.numero_documento}|`;

    // H. Insertar comprobante_venta
    const { data: comprobante, error: compErr } = await supabase
      .from('comprobantes_venta')
      .insert([{
        taller_id: tallerId,
        serie_id: serieObj.id,
        correlativo: nuevoCorrelativo,
        cliente_id: clienteFinalId,
        orden_id: ordenExistente?.id || null,
        usuario_id: usuarioId,
        op_gravada: opGravada,
        igv,
        descuento: descuentoNum,
        total,
        hash_qr: cadenaQrSunat
      }])
      .select()
      .single();

    if (compErr) throw compErr;

    const advertencias = [];

    // I. Insertar detalles, descontar stock de productos físicos del taller y detectar stock bajo
    const detallesConId = detallesPreparados.map(d => ({
      ...d,
      comprobante_id: comprobante.id
    }));
    const { error: detErr } = await supabase.from('comprobante_detalles').insert(detallesConId);
    if (detErr) {
      console.error('Error al insertar detalles del comprobante:', detErr.message);
      advertencias.push('El comprobante se emitió, pero hubo un error al guardar su detalle.');
    }

    const alertasStockVenta = [];

    for (const item of detallesPreparados) {
      if (!item.producto_id) continue;

      const { data: prod, error: prodErr } = await supabase
        .from('productos')
        .select('id, nombre, stock, stock_minimo')
        .eq('id', item.producto_id)
        .eq('taller_id', tallerId)
        .maybeSingle();

      if (prodErr) {
        console.error('Error al leer stock de producto:', prodErr.message);
        continue;
      }

      if (prod) {
        const nuevoStock = Math.max(0, Number(prod.stock || 0) - Number(item.cantidad || 0));
        const minimo = Number(prod.stock_minimo ?? 2);

        const { error: updStockErr } = await supabase
          .from('productos')
          .update({ stock: nuevoStock })
          .eq('id', item.producto_id)
          .eq('taller_id', tallerId);

        if (updStockErr) {
          console.error('Error al descontar stock:', updStockErr.message);
          advertencias.push(`No se pudo descontar el stock de ${prod.nombre}.`);
          continue;
        }

        if (nuevoStock <= minimo) {
          const idxExistente = alertasStockVenta.findIndex(a => a.id === prod.id);
          const alertaObj = {
            id: prod.id,
            nombre: prod.nombre,
            stock: nuevoStock,
            stock_minimo: minimo
          };
          if (idxExistente >= 0) {
            alertasStockVenta[idxExistente] = alertaObj;
          } else {
            alertasStockVenta.push(alertaObj);
          }
        }
      }
    }

    // J. Registrar pago y actualizar orden de servicio si corresponde
    const montoEnviado =
      monto_pagado !== undefined && monto_pagado !== null && monto_pagado !== ''
        ? Number(monto_pagado)
        : total;
    const pagoRealizado = Number.isFinite(montoEnviado)
      ? Number(Math.max(0, montoEnviado).toFixed(2))
      : total;

    if (pagoRealizado > 0) {
      const { error: pagoErr } = await supabase.from('pagos').insert([{
        taller_id: tallerId,
        orden_id: ordenExistente?.id || null,
        comprobante_id: comprobante.id,
        usuario_id: usuarioId,
        monto: pagoRealizado,
        metodo_pago,
        numero_operacion
      }]);
      if (pagoErr) {
        console.error('Error al registrar pago de venta:', pagoErr.message);
        advertencias.push('El comprobante se emitió, pero no se pudo registrar el pago.');
      }
    }

    const codigoTrackingOrden = ordenExistente?.codigo_tracking || null;
    if (ordenExistente) {
      const nuevoTotalPagado = Number((Number(ordenExistente.total_pagado || 0) + pagoRealizado).toFixed(2));
      const { error: updOrdErr } = await supabase
        .from('ordenes_servicio')
        .update({
          total_pagado: nuevoTotalPagado,
          estado: 'entregado',
          fecha_entrega: new Date().toISOString()
        })
        .eq('id', ordenExistente.id)
        .eq('taller_id', tallerId);

      if (updOrdErr) {
        console.error('Error al actualizar orden entregada:', updOrdErr.message);
        advertencias.push('El comprobante se emitió, pero no se pudo actualizar la orden vinculada.');
      }
    }

    // K. Generar imagen QR en Base64 apuntando a la ruta pública /consulta/SERIE-CORRELATIVO
    const urlPublicaQr = construirUrlPublicaQr(serieObj.serie, correlativoFormateado);
    const qrImagenBase64 = await QRCode.toDataURL(urlPublicaQr);

    res.status(201).json({
      ok: true,
      mensaje: 'Ticket emitido correctamente',
      alertas_stock: alertasStockVenta,
      ...(advertencias.length > 0 ? { advertencias } : {}),
      ticket: {
        id: comprobante.id,
        numero_documento: `${serieObj.serie}-${correlativoFormateado}`,
        tipo_comprobante: tipoCompStr,
        estado: comprobante.estado || 'emitido',
        fecha_emision: comprobante.creado_en,
        emisor: taller,
        cliente: clienteDoc,
        items: detallesPreparados,
        op_gravada: opGravada,
        igv,
        descuento: descuentoNum,
        total,
        total_letras: totalLetras,
        pago: {
          monto_abonado: pagoRealizado,
          metodo_pago,
          numero_operacion
        },
        orden_tracking: codigoTrackingOrden,
        qr_texto: cadenaQrSunat,
        qr_url: urlPublicaQr,
        qr_base64: qrImagenBase64
      }
    });
  } catch (error) {
    res.status(400).json({ ok: false, mensaje: error.message });
  }
};

// 2. Obtener datos de un ticket ya emitido por ID (autenticado)
export const obtenerTicketPorId = async (req, res) => {
  try {
    const tallerId = req.user?.taller_id;
    const id = parsePositiveInt(req.params.id);

    if (!tallerId) {
      return res.status(401).json({ ok: false, mensaje: 'Sesión inválida' });
    }
    if (!id) {
      return res.status(400).json({ ok: false, mensaje: 'ID de comprobante inválido' });
    }

    const { data: comp, error } = await supabase
      .from('comprobantes_venta')
      .select(SELECT_TICKET_COMPLETO)
      .eq('id', id)
      .eq('taller_id', tallerId)
      .maybeSingle();

    if (error) throw error;
    if (!comp) {
      return res.status(404).json({ ok: false, mensaje: 'Ticket no encontrado' });
    }

    const ticket = await formatearTicketCompleto(comp);
    res.json({ ok: true, ticket });
  } catch (error) {
    res.status(500).json({ ok: false, mensaje: error.message });
  }
};

// 3. Consultar ticket escaneando el QR desde el taller (POST para soportar '|' y '/' sin problemas de URL)
export const consultarTicketPorQR = async (req, res) => {
  try {
    const tallerId = req.user?.taller_id;
    if (!tallerId) {
      return res.status(401).json({ ok: false, mensaje: 'Sesión inválida' });
    }
    const codigo = req.body?.codigo || req.params?.codigo;

    const comp = await buscarComprobantePorCodigo(codigo, tallerId);
    if (!comp) {
      return res.status(404).json({ ok: false, mensaje: 'Comprobante no encontrado para ese código QR' });
    }

    const ticket = await formatearTicketCompleto(comp);
    res.json({ ok: true, ticket });
  } catch (error) {
    res.status(500).json({ ok: false, mensaje: error.message });
  }
};

// 4. Consulta pública de ticket (sin login, para enlace o verificador público)
export const consultarTicketPublico = async (req, res) => {
  try {
    const codigo = req.body?.codigo || req.params?.codigo;
    const comp = await buscarComprobantePorCodigo(codigo, null);

    if (!comp) {
      return res.status(404).json({ ok: false, mensaje: 'Comprobante no encontrado o inválido' });
    }

    const ticket = await formatearTicketCompleto(comp);
    res.json({ ok: true, ticket });
  } catch (error) {
    res.status(500).json({ ok: false, mensaje: error.message });
  }
};

// =========================================================
// GESTIÓN DE SERIES DE COMPROBANTES POR TALLER
// =========================================================

// 5. Listar series del taller actual
export const listarSeries = async (req, res) => {
  try {
    const tallerId = req.user?.taller_id;
    if (!tallerId) {
      return res.status(401).json({ ok: false, mensaje: 'Sesión inválida' });
    }

    const { data, error } = await supabase
      .from('series_comprobantes')
      .select('*')
      .eq('taller_id', tallerId)
      .order('tipo_comprobante', { ascending: true })
      .order('id', { ascending: true });

    if (error) throw error;
    res.json({ ok: true, series: data || [] });
  } catch (error) {
    res.status(500).json({ ok: false, mensaje: error.message });
  }
};

// 6. Crear nueva serie (Ej: F001, B001, NV02)
export const crearSerie = async (req, res) => {
  try {
    const tallerId = req.user?.taller_id;
    if (!tallerId) {
      return res.status(401).json({ ok: false, mensaje: 'Sesión inválida' });
    }

    const {
      tipo_comprobante,
      serie,
      correlativo_actual = 0,
      activo = true
    } = req.body;

    if (!TIPOS_COMPROBANTE_VALIDOS.has(tipo_comprobante)) {
      return res.status(400).json({ ok: false, mensaje: 'Tipo de comprobante inválido (00, 03 o 01)' });
    }

    const serieLimpia = String(serie || '').trim().toUpperCase();
    if (!/^[A-Z0-9]{4}$/.test(serieLimpia)) {
      return res.status(400).json({
        ok: false,
        mensaje: 'La serie debe tener exactamente 4 caracteres alfanuméricos (Ej: NV01, B001, F001)'
      });
    }

    const { data: existe } = await supabase
      .from('series_comprobantes')
      .select('id')
      .eq('taller_id', tallerId)
      .eq('serie', serieLimpia)
      .maybeSingle();

    if (existe) {
      return res.status(400).json({ ok: false, mensaje: `La serie ${serieLimpia} ya existe en tu taller` });
    }

    if (activo) {
      await supabase
        .from('series_comprobantes')
        .update({ activo: false })
        .eq('taller_id', tallerId)
        .eq('tipo_comprobante', tipo_comprobante);
    }

    const correlativoNum = Number.isFinite(Number(correlativo_actual))
      ? Math.max(0, Math.floor(Number(correlativo_actual)))
      : 0;

    const { data: creada, error } = await supabase
      .from('series_comprobantes')
      .insert([{
        taller_id: tallerId,
        tipo_comprobante,
        serie: serieLimpia,
        correlativo_actual: correlativoNum,
        activo: Boolean(activo)
      }])
      .select()
      .single();

    if (error) throw error;
    res.status(201).json({ ok: true, serie: creada });
  } catch (error) {
    res.status(400).json({ ok: false, mensaje: error.message });
  }
};

// 7. Actualizar serie (correlativo actual, prefijo o estado activo)
export const actualizarSerie = async (req, res) => {
  try {
    const tallerId = req.user?.taller_id;
    const id = parsePositiveInt(req.params.id);

    if (!tallerId) {
      return res.status(401).json({ ok: false, mensaje: 'Sesión inválida' });
    }
    if (!id) {
      return res.status(400).json({ ok: false, mensaje: 'ID de serie inválido' });
    }

    const { serie, correlativo_actual, activo } = req.body;

    const { data: actual, error: errFind } = await supabase
      .from('series_comprobantes')
      .select('*')
      .eq('id', id)
      .eq('taller_id', tallerId)
      .maybeSingle();

    if (errFind) throw errFind;
    if (!actual) {
      return res.status(404).json({ ok: false, mensaje: 'Serie no encontrada' });
    }

    const updates = {};

    if (serie !== undefined) {
      const serieLimpia = String(serie).trim().toUpperCase();
      if (!/^[A-Z0-9]{4}$/.test(serieLimpia)) {
        return res.status(400).json({ ok: false, mensaje: 'La serie debe tener 4 caracteres (Ej: F001)' });
      }
      const { data: dup } = await supabase
        .from('series_comprobantes')
        .select('id')
        .eq('taller_id', tallerId)
        .eq('serie', serieLimpia)
        .neq('id', id)
        .maybeSingle();

      if (dup) {
        return res.status(400).json({ ok: false, mensaje: `La serie ${serieLimpia} ya existe en tu taller` });
      }
      updates.serie = serieLimpia;
    }

    if (correlativo_actual !== undefined) {
      const corrNum = Number(correlativo_actual);
      if (!Number.isFinite(corrNum) || corrNum < 0) {
        return res.status(400).json({ ok: false, mensaje: 'El correlativo actual debe ser un número válido mayor o igual a 0.' });
      }
      updates.correlativo_actual = Math.floor(corrNum);
    }

    if (activo !== undefined) {
      updates.activo = Boolean(activo);
      if (updates.activo) {
        await supabase
          .from('series_comprobantes')
          .update({ activo: false })
          .eq('taller_id', tallerId)
          .eq('tipo_comprobante', actual.tipo_comprobante)
          .neq('id', id);
      }
    }

    const { data: actualizada, error } = await supabase
      .from('series_comprobantes')
      .update(updates)
      .eq('id', id)
      .eq('taller_id', tallerId)
      .select()
      .single();

    if (error) throw error;
    res.json({ ok: true, serie: actualizada });
  } catch (error) {
    res.status(400).json({ ok: false, mensaje: error.message });
  }
};

// 8. Inicializar en 1 clic las 3 series estándar (NV01, B001, F001) si faltan
export const inicializarSeriesDefecto = async (req, res) => {
  try {
    const tallerId = req.user?.taller_id;
    if (!tallerId) {
      return res.status(401).json({ ok: false, mensaje: 'Sesión inválida' });
    }

    const { data: existentes } = await supabase
      .from('series_comprobantes')
      .select('tipo_comprobante')
      .eq('taller_id', tallerId);

    const tiposPresentes = new Set((existentes || []).map(s => s.tipo_comprobante));

    const defaults = [
      { tipo_comprobante: '00', serie: 'NV01' },
      { tipo_comprobante: '03', serie: 'B001' },
      { tipo_comprobante: '01', serie: 'F001' }
    ];

    const faltantes = defaults
      .filter(d => !tiposPresentes.has(d.tipo_comprobante))
      .map(d => ({
        taller_id: tallerId,
        tipo_comprobante: d.tipo_comprobante,
        serie: d.serie,
        correlativo_actual: 0,
        activo: true
      }));

    if (faltantes.length > 0) {
      const { error } = await supabase.from('series_comprobantes').insert(faltantes);
      if (error) throw error;
    }

    const { data: todas } = await supabase
      .from('series_comprobantes')
      .select('*')
      .eq('taller_id', tallerId)
      .order('tipo_comprobante', { ascending: true })
      .order('id', { ascending: true });

    res.json({
      ok: true,
      mensaje: faltantes.length > 0 ? 'Series configuradas correctamente' : 'Todas las series base ya estaban creadas',
      series: todas || []
    });
  } catch (error) {
    res.status(400).json({ ok: false, mensaje: error.message });
  }
};

// =========================================================
// ESTADÍSTICAS GENERALES PARA DASHBOARD
// =========================================================
export const obtenerEstadisticasDashboard = async (req, res) => {
  try {
    const tallerId = req.user?.taller_id;
    if (!tallerId) {
      return res.status(401).json({ ok: false, mensaje: 'Sesión inválida' });
    }

    const ahoraMs = Date.now();
    const hoyISO = obtenerFechaPeruISO(new Date(ahoraMs));
    const mesActualPrefix = hoyISO.slice(0, 7); // YYYY-MM

    // Generar últimos 7 días en hora Perú (sin DST, exacto con resta en ms)
    const ultimos7Dias = [];
    for (let i = 6; i >= 0; i--) {
      const iso = obtenerFechaPeruISO(new Date(ahoraMs - i * 86400000));
      ultimos7Dias.push({
        fecha: iso,
        etiqueta: iso.slice(5), // MM-DD
        total: 0,
        cantidad: 0
      });
    }
    const mapa7Dias = new Map(ultimos7Dias.map(item => [item.fecha, item]));

    // Cubre todo el mes actual y los últimos 7 días aunque cruce cambio de mes
    const inicioMesStr = `${mesActualPrefix}-01`;
    const inicio7DiasStr = ultimos7Dias[0].fecha;
    const fechaDesdeStr = inicio7DiasStr < inicioMesStr ? inicio7DiasStr : inicioMesStr;
    const desdeISO = `${fechaDesdeStr}T00:00:00-05:00`;

    // Consultas en paralelo a Supabase
    const [ventasRes, ordenesRes, stockRes] = await Promise.all([
      supabase
        .from('comprobantes_venta')
        .select(`
          id,
          correlativo,
          total,
          estado,
          creado_en,
          series_comprobantes ( tipo_comprobante, serie ),
          clientes ( nombres, apellido_paterno, razon_social ),
          pagos ( metodo_pago, monto )
        `)
        .eq('taller_id', tallerId)
        .gte('creado_en', desdeISO)
        .order('creado_en', { ascending: false }),

      supabase
        .from('ordenes_servicio')
        .select('id, estado, costo_total, total_pagado, saldo_pendiente')
        .eq('taller_id', tallerId),

      supabase
        .from('productos')
        .select('id, nombre, codigo_barras, sku, stock, stock_minimo')
        .eq('taller_id', tallerId)
        .eq('activo', true)
    ]);

    if (ventasRes.error) throw ventasRes.error;
    if (ordenesRes.error) throw ordenesRes.error;
    if (stockRes.error) throw stockRes.error;

    const ventasValidas = (ventasRes.data || []).filter(v => !esComprobanteAnulado(v));
    const ordenes = ordenesRes.data || [];
    const productosBajoStock = (stockRes.data || [])
      .filter(p => Number(p.stock ?? 0) <= Number(p.stock_minimo ?? 2))
      .sort((a, b) => Number(a.stock ?? 0) - Number(b.stock ?? 0))
      .slice(0, 8)
      .map(p => ({
        ...p,
        codigo: p.sku || p.codigo_barras || ''
      }));

    let ventasHoyMonto = 0;
    let ventasHoyCantidad = 0;
    let ventasMesMonto = 0;
    let ventasMesCantidad = 0;
    const metodosMap = {};

    for (const v of ventasValidas) {
      const fechaV = obtenerFechaPeruISO(new Date(v.creado_en));
      const monto = Number(v.total || 0);

      if (fechaV === hoyISO) {
        ventasHoyMonto += monto;
        ventasHoyCantidad += 1;
      }

      if (fechaV.startsWith(mesActualPrefix)) {
        ventasMesMonto += monto;
        ventasMesCantidad += 1;

        const pago = Array.isArray(v.pagos) && v.pagos.length > 0 ? v.pagos[0] : null;
        const metodo = (pago?.metodo_pago || 'efectivo').toLowerCase();
        metodosMap[metodo] = (metodosMap[metodo] || 0) + monto;
      }

      if (mapa7Dias.has(fechaV)) {
        const diaObj = mapa7Dias.get(fechaV);
        diaObj.total += monto;
        diaObj.cantidad += 1;
      }
    }

    const porMetodoPago = Object.entries(metodosMap)
      .map(([metodo, total]) => ({
        metodo,
        total: Number(total.toFixed(2)),
        porcentaje: ventasMesMonto > 0 ? Math.round((total / ventasMesMonto) * 100) : 0
      }))
      .sort((a, b) => b.total - a.total);

    const conteoEstados = {
      recibido: 0,
      en_diagnostico: 0,
      esperando_repuesto: 0,
      en_reparacion: 0,
      listo: 0,
      entregado: 0
    };
    let saldoPorCobrarOrdenes = 0;

    for (const o of ordenes) {
      const est = String(o.estado || '').trim().toLowerCase();
      if (conteoEstados[est] !== undefined) {
        conteoEstados[est] += 1;
      }
      if (!['cancelado', 'cancelada', 'anulado', 'anulada', 'no_reparado'].includes(est)) {
        saldoPorCobrarOrdenes += Math.max(0, Number(o.saldo_pendiente || 0));
      }
    }

    const ordenesActivas =
      conteoEstados.recibido +
      conteoEstados.en_diagnostico +
      conteoEstados.esperando_repuesto +
      conteoEstados.en_reparacion +
      conteoEstados.listo;

    const ultimasVentas = ventasValidas.slice(0, 6).map(v => {
      const serie = v.series_comprobantes?.serie || 'NV01';
      const corr = String(v.correlativo).padStart(8, '0');
      const cli = v.clientes;
      const clienteNombre = cli?.razon_social
        || [cli?.nombres, cli?.apellido_paterno].filter(Boolean).join(' ')
        || 'CLIENTES VARIOS';
      const metodo = v.pagos?.[0]?.metodo_pago || 'efectivo';

      return {
        id: v.id,
        documento: `${serie}-${corr}`,
        cliente: clienteNombre,
        metodo_pago: metodo,
        total: Number(v.total || 0),
        fecha: v.creado_en
      };
    });

    res.json({
      ok: true,
      kpis: {
        ventas_hoy_monto: Number(ventasHoyMonto.toFixed(2)),
        ventas_hoy_cantidad: ventasHoyCantidad,
        ventas_mes_monto: Number(ventasMesMonto.toFixed(2)),
        ventas_mes_cantidad: ventasMesCantidad,
        ordenes_activas: ordenesActivas,
        ordenes_listas: conteoEstados.listo,
        saldo_por_cobrar: Number(saldoPorCobrarOrdenes.toFixed(2)),
        productos_bajo_stock: productosBajoStock.length
      },
      grafico_7_dias: ultimos7Dias.map(d => ({
        ...d,
        total: Number(d.total.toFixed(2))
      })),
      por_metodo_pago: porMetodoPago,
      estados_taller: conteoEstados,
      productos_bajo_stock: productosBajoStock,
      ultimas_ventas: ultimasVentas
    });
  } catch (error) {
    res.status(500).json({ ok: false, mensaje: error.message });
  }
};

// =========================================================
// HISTORIAL DE VENTAS Y CIERRE DE CAJA DIARIO
// =========================================================
export const listarHistorialVentas = async (req, res) => {
  try {
    const tallerId = req.user?.taller_id;
    if (!tallerId) {
      return res.status(401).json({ ok: false, mensaje: 'Sesión inválida' });
    }

    const hoyPeru = obtenerFechaPeruISO(new Date());
    const fechaInicioRaw = String(req.query.fecha_inicio || req.query.fecha || hoyPeru).trim();
    const fechaFinRaw = String(req.query.fecha_fin || fechaInicioRaw).trim();
    const fechaInicio = REGEX_FECHA_ISO.test(fechaInicioRaw) ? fechaInicioRaw : hoyPeru;
    const fechaFin = REGEX_FECHA_ISO.test(fechaFinRaw) ? fechaFinRaw : fechaInicio;

    const metodoFiltro = String(req.query.metodo_pago || '').trim().toLowerCase();
    const tipoFiltro = String(req.query.tipo_comprobante || '').trim();
    const busqueda = String(req.query.q || '').trim().toLowerCase();

    // Rango exacto en hora Perú (UTC-5)
    const desdeISO = `${fechaInicio}T00:00:00-05:00`;
    const hastaISO = `${fechaFin}T23:59:59.999-05:00`;

    const [tallerRes, ventasRes] = await Promise.all([
      supabase
        .from('talleres')
        .select('nombre_comercial, ruc, direccion, telefono')
        .eq('id', tallerId)
        .single(),

      supabase
        .from('comprobantes_venta')
        .select(`
          id,
          correlativo,
          op_gravada,
          igv,
          descuento,
          total,
          estado,
          creado_en,
          series_comprobantes ( tipo_comprobante, serie ),
          clientes ( tipo_doc_codigo, numero_documento, nombres, apellido_paterno, apellido_materno, razon_social, telefono ),
          pagos ( monto, metodo_pago, numero_operacion ),
          comprobante_detalles ( descripcion, cantidad, subtotal ),
          ordenes_servicio ( codigo_tracking )
        `)
        .eq('taller_id', tallerId)
        .gte('creado_en', desdeISO)
        .lte('creado_en', hastaISO)
        .order('creado_en', { ascending: false })
    ]);

    if (ventasRes.error) throw ventasRes.error;

    const bruto = ventasRes.data || [];

    const normalizados = bruto.map(v => {
      const serie = v.series_comprobantes?.serie || 'NV01';
      const tipo = v.series_comprobantes?.tipo_comprobante || '00';
      const corr = String(v.correlativo).padStart(8, '0');
      const numeroDocumento = `${serie}-${corr}`;
      const cli = construirClienteDoc(v.clientes);
      const pago = Array.isArray(v.pagos) && v.pagos.length > 0 ? v.pagos[0] : null;
      const metodo = (pago?.metodo_pago || 'efectivo').toLowerCase();
      const detalles = v.comprobante_detalles || [];

      return {
        id: v.id,
        numero_documento: numeroDocumento,
        tipo_comprobante: tipo,
        estado: v.estado || 'emitido',
        fecha_emision: v.creado_en,
        cliente_nombre: cli.nombre_mostrar,
        cliente_doc: cli.numero_documento,
        cliente_telefono: v.clientes?.telefono || '',
        metodo_pago: metodo,
        numero_operacion: pago?.numero_operacion || null,
        op_gravada: Number(v.op_gravada || 0),
        igv: Number(v.igv || 0),
        descuento: Number(v.descuento || 0),
        total: Number(v.total || 0),
        orden_tracking: v.ordenes_servicio?.codigo_tracking || null,
        items_count: detalles.reduce((acc, it) => acc + Number(it.cantidad || 1), 0),
        items_resumen: detalles.map(it => `${it.cantidad}x ${it.descripcion}`).join(', ')
      };
    });

    const filtrados = normalizados.filter(item => {
      if (tipoFiltro && item.tipo_comprobante !== tipoFiltro) return false;
      if (metodoFiltro && item.metodo_pago !== metodoFiltro) return false;
      if (busqueda) {
        const texto = `${item.numero_documento} ${item.cliente_nombre} ${item.cliente_doc} ${item.items_resumen}`.toLowerCase();
        if (!texto.includes(busqueda)) return false;
      }
      return true;
    });

    // Calcular totales para el Cierre de Caja (excluye comprobantes anulados)
    const porMetodo = {
      efectivo: 0,
      yape: 0,
      plin: 0,
      transferencia: 0,
      tarjeta: 0,
      otros: 0
    };

    const porTipo = {
      '00': { cantidad: 0, total: 0 },
      '03': { cantidad: 0, total: 0 },
      '01': { cantidad: 0, total: 0 }
    };

    let cantidadActivas = 0;
    let totalGeneral = 0;

    for (const v of filtrados) {
      if (esComprobanteAnulado(v)) continue;

      cantidadActivas += 1;
      totalGeneral += v.total;

      if (porMetodo[v.metodo_pago] !== undefined) {
        porMetodo[v.metodo_pago] += v.total;
      } else {
        porMetodo.otros += v.total;
      }

      if (porTipo[v.tipo_comprobante]) {
        porTipo[v.tipo_comprobante].cantidad += 1;
        porTipo[v.tipo_comprobante].total += v.total;
      }
    }

    const totalDigital = Number(
      (porMetodo.yape + porMetodo.plin + porMetodo.transferencia + porMetodo.tarjeta + porMetodo.otros).toFixed(2)
    );

    res.json({
      ok: true,
      taller: tallerRes.data || null,
      rango: { fecha_inicio: fechaInicio, fecha_fin: fechaFin },
      resumen_caja: {
        cantidad_ventas: cantidadActivas,
        total_general: Number(totalGeneral.toFixed(2)),
        total_efectivo: Number(porMetodo.efectivo.toFixed(2)),
        total_digital: totalDigital,
        por_metodo: {
          efectivo: Number(porMetodo.efectivo.toFixed(2)),
          yape: Number(porMetodo.yape.toFixed(2)),
          plin: Number(porMetodo.plin.toFixed(2)),
          transferencia: Number(porMetodo.transferencia.toFixed(2)),
          tarjeta: Number(porMetodo.tarjeta.toFixed(2)),
          otros: Number(porMetodo.otros.toFixed(2))
        },
        por_tipo: {
          nota_venta: { cantidad: porTipo['00'].cantidad, total: Number(porTipo['00'].total.toFixed(2)) },
          boleta: { cantidad: porTipo['03'].cantidad, total: Number(porTipo['03'].total.toFixed(2)) },
          factura: { cantidad: porTipo['01'].cantidad, total: Number(porTipo['01'].total.toFixed(2)) }
        }
      },
      ventas: filtrados
    });
  } catch (error) {
    res.status(500).json({ ok: false, mensaje: error.message });
  }
};