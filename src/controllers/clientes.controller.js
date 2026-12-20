import { supabase } from '../config/supabase.js';
import {
  CLIENTES_SELECT,
  DOCUMENTO_VARIOS,
  TIPOS_CLIENTE_VALIDOS,
  TIPOS_DOC_VALIDOS,
  formatearCliente,
  parsePositiveInt,
  sanitizarTerminoBusqueda,
  validarYPrepararCliente
} from '../utils/clientes.validator.js';

const LIMITE_HISTORIAL = 200;
const ESTADOS_VENTA_ANULADA = new Set(['anulado', 'anulada', 'rechazado', 'baja']);
const ESTADOS_ORDEN_CANCELADA = new Set(['cancelado', 'cancelada', 'anulado', 'anulada' 'no_reparado']);
const ESTADOS_ORDEN_CERRADA = new Set([
  'entregado',
  'entregada',
  'finalizado',
  'finalizada',
  'cancelado',
  'cancelada',
  'anulado',
  'anulada',
  'no_reparado'
]);

function obtenerTallerId(req) {
  return req.user?.taller_id || null;
}

function redondear2(num) {
  return Number((Number(num) || 0).toFixed(2));
}

function responderErrorBD(res, error, mensajeDefault) {
  if (error?.code === '23505') {
    return res.status(409).json({
      ok: false,
      mensaje: 'Ya existe un cliente registrado con ese número de documento en tu taller.'
    });
  }
  if (error?.code === '42703') {
    return res.status(500).json({
      ok: false,
      mensaje: 'Faltan columnas nuevas en la tabla clientes. Ejecuta el SQL de migración en Supabase.'
    });
  }
  return res.status(500).json({
    ok: false,
    mensaje: mensajeDefault,
    detalle: error?.message
  });
}

async function buscarDuplicado(tallerId, numeroDocumento, excluirId = null) {
  let query = supabase
    .from('clientes')
    .select(CLIENTES_SELECT)
    .eq('taller_id', tallerId)
    .eq('numero_documento', numeroDocumento)
    .limit(1);

  if (excluirId) {
    query = query.neq('id', excluirId);
  }

  const { data, error } = await query;
  if (error) throw error;
  return data?.[0] || null;
}

// 1. Listar clientes del taller con búsqueda, filtros y paginación
export const listarClientes = async (req, res) => {
  try {
    const tallerId = obtenerTallerId(req);
    if (!tallerId) {
      return res.status(401).json({ ok: false, mensaje: 'Sesión inválida' });
    }

    const buscar = sanitizarTerminoBusqueda(req.query.buscar ?? req.query.q ?? '');
    const tipoDoc = String(req.query.tipo_doc ?? '').trim();
    const tipoCliente = String(req.query.tipo_cliente ?? '').trim().toLowerCase();
    const filtroActivo = String(req.query.activo ?? 'todos').trim().toLowerCase();

    const page = Math.max(1, parsePositiveInt(req.query.page) || 1);
    const limit = Math.min(500, Math.max(1, parsePositiveInt(req.query.limit) || 100));
    const from = (page - 1) * limit;
    const to = from + limit - 1;

    let query = supabase
      .from('clientes')
      .select(CLIENTES_SELECT, { count: 'exact' })
      .eq('taller_id', tallerId)
      .neq('numero_documento', DOCUMENTO_VARIOS)
      .order('id', { ascending: false });

    if (tipoDoc && TIPOS_DOC_VALIDOS.has(tipoDoc)) {
      query = query.eq('tipo_doc_codigo', tipoDoc);
    }

    if (tipoCliente && TIPOS_CLIENTE_VALIDOS.has(tipoCliente)) {
      query = query.eq('tipo_cliente', tipoCliente);
    }

    if (filtroActivo === 'true' || filtroActivo === '1') {
      query = query.eq('activo', true);
    } else if (filtroActivo === 'false' || filtroActivo === '0') {
      query = query.eq('activo', false);
    }

    if (buscar) {
      query = query.or(
        `numero_documento.ilike.%${buscar}%,nombres.ilike.%${buscar}%,apellido_paterno.ilike.%${buscar}%,apellido_materno.ilike.%${buscar}%,razon_social.ilike.%${buscar}%,telefono.ilike.%${buscar}%,email.ilike.%${buscar}%`
      );
    }

    const { data, error, count } = await query.range(from, to);
    if (error) throw error;

    const clientes = (data || []).map(formatearCliente);
    const total = count ?? clientes.length;

    res.json({
      ok: true,
      clientes,
      total,
      page,
      limit,
      total_paginas: Math.max(1, Math.ceil(total / limit))
    });
  } catch (error) {
    return responderErrorBD(res, error, 'Error al listar clientes');
  }
};

// 2. Verificar si un número de documento ya existe en el taller
export const verificarDocumento = async (req, res) => {
  try {
    const tallerId = obtenerTallerId(req);
    if (!tallerId) {
      return res.status(401).json({ ok: false, mensaje: 'Sesión inválida' });
    }

    const numero = String(req.query.numero ?? '').trim().replace(/\s+/g, '');
    const tipoDoc = String(req.query.tipo_doc ?? '').trim();
    const docNormalizado = tipoDoc === '4' ? numero.toUpperCase() : numero;
    const excluirId = req.query.excluir_id ? parsePositiveInt(req.query.excluir_id) : null;

    if (!docNormalizado) {
      return res.status(400).json({ ok: false, mensaje: 'Debes indicar el número de documento.' });
    }

    if (docNormalizado === DOCUMENTO_VARIOS) {
      return res.json({
        ok: true,
        existe: true,
        reservado: true,
        mensaje: 'El documento 00000000 está reservado para CLIENTES VARIOS.',
        cliente: null
      });
    }

    const existente = await buscarDuplicado(tallerId, docNormalizado, excluirId);

    res.json({
      ok: true,
      existe: Boolean(existente),
      reservado: false,
      cliente: formatearCliente(existente)
    });
  } catch (error) {
    return responderErrorBD(res, error, 'Error al verificar el documento');
  }
};

// 3. Obtener un cliente por ID
export const obtenerClientePorId = async (req, res) => {
  try {
    const tallerId = obtenerTallerId(req);
    const id = parsePositiveInt(req.params.id);

    if (!tallerId) {
      return res.status(401).json({ ok: false, mensaje: 'Sesión inválida' });
    }
    if (!id) {
      return res.status(400).json({ ok: false, mensaje: 'ID de cliente inválido' });
    }

    const { data, error } = await supabase
      .from('clientes')
      .select(CLIENTES_SELECT)
      .eq('id', id)
      .eq('taller_id', tallerId)
      .maybeSingle();

    if (error) throw error;
    if (!data) {
      return res.status(404).json({ ok: false, mensaje: 'Cliente no encontrado' });
    }

    res.json({ ok: true, cliente: formatearCliente(data) });
  } catch (error) {
    return responderErrorBD(res, error, 'Error al obtener el cliente');
  }
};

// 4. Obtener historial de órdenes, comprobantes y saldos del cliente
export const obtenerHistorialCliente = async (req, res) => {
  try {
    const tallerId = obtenerTallerId(req);
    const id = parsePositiveInt(req.params.id);

    if (!tallerId) {
      return res.status(401).json({ ok: false, mensaje: 'Sesión inválida' });
    }
    if (!id) {
      return res.status(400).json({ ok: false, mensaje: 'ID de cliente inválido' });
    }

    const { data: cliente, error: clienteErr } = await supabase
      .from('clientes')
      .select(CLIENTES_SELECT)
      .eq('id', id)
      .eq('taller_id', tallerId)
      .maybeSingle();

    if (clienteErr) throw clienteErr;
    if (!cliente) {
      return res.status(404).json({ ok: false, mensaje: 'Cliente no encontrado' });
    }

    const [ordenesRes, ventasRes, seriesRes] = await Promise.all([
      supabase
        .from('ordenes_servicio')
        .select(
          'id, codigo_tracking, modelo, color, serie_imei, falla_reportada, estado, costo_total, total_pagado, saldo_pendiente, fecha_ingreso, fecha_prometida, fecha_entrega',
          { count: 'exact' }
        )
        .eq('taller_id', tallerId)
        .eq('cliente_id', id)
        .order('fecha_ingreso', { ascending: false })
        .limit(LIMITE_HISTORIAL),

      supabase
        .from('comprobantes_venta')
        .select(
          'id, serie_id, correlativo, orden_id, op_gravada, igv, descuento, total, estado, hash_qr, creado_en',
          { count: 'exact' }
        )
        .eq('taller_id', tallerId)
        .eq('cliente_id', id)
        .order('creado_en', { ascending: false })
        .limit(LIMITE_HISTORIAL),

      supabase
        .from('series_comprobantes')
        .select('id, serie, tipo_comprobante')
        .eq('taller_id', tallerId)
    ]);

    if (ordenesRes.error) throw ordenesRes.error;
    if (ventasRes.error) throw ventasRes.error;
    if (seriesRes.error) throw seriesRes.error;

    const seriesMap = new Map(
      (seriesRes.data || []).map(s => [String(s.id), s])
    );

    const ordenes = ordenesRes.data || [];
    const comprobantes = (ventasRes.data || []).map(v => {
      const serieObj = seriesMap.get(String(v.serie_id));
      const serie = serieObj?.serie || '';
      const corr = String(v.correlativo ?? '').padStart(8, '0');
      return {
        ...v,
        serie,
        tipo_comprobante: serieObj?.tipo_comprobante || null,
        numero_comprobante: serie ? `${serie}-${corr}` : corr
      };
    });

    let ordenesActivas = 0;
    let ordenesEntregadas = 0;
    let totalPagadoOrdenes = 0;
    let saldoPendiente = 0;
    let ultimaFechaMs = 0;

    for (const o of ordenes) {
      const est = String(o.estado || '').trim().toLowerCase();
      if (!ESTADOS_ORDEN_CERRADA.has(est)) ordenesActivas += 1;
      if (est === 'entregado' || est === 'entregada') ordenesEntregadas += 1;

      if (!ESTADOS_ORDEN_CANCELADA.has(est)) {
        totalPagadoOrdenes += Number(o.total_pagado || 0);
        saldoPendiente += Number(o.saldo_pendiente || 0);
      }

      const fIngreso = o.fecha_ingreso ? Date.parse(o.fecha_ingreso) : 0;
      const fEntrega = o.fecha_entrega ? Date.parse(o.fecha_entrega) : 0;
      ultimaFechaMs = Math.max(ultimaFechaMs, fIngreso || 0, fEntrega || 0);
    }

    let ventasAnuladas = 0;
    let totalFacturado = 0;

    for (const v of comprobantes) {
      const est = String(v.estado || '').trim().toLowerCase();
      if (ESTADOS_VENTA_ANULADA.has(est)) {
        ventasAnuladas += 1;
      } else {
        totalFacturado += Number(v.total || 0);
      }

      const fVenta = v.creado_en ? Date.parse(v.creado_en) : 0;
      ultimaFechaMs = Math.max(ultimaFechaMs, fVenta || 0);
    }

    res.json({
      ok: true,
      cliente: formatearCliente(cliente),
      resumen: {
        total_ordenes: ordenesRes.count ?? ordenes.length,
        ordenes_activas: ordenesActivas,
        ordenes_entregadas: ordenesEntregadas,
        total_ventas: ventasRes.count ?? comprobantes.length,
        ventas_anuladas: ventasAnuladas,
        total_facturado: redondear2(totalFacturado),
        total_pagado_ordenes: redondear2(totalPagadoOrdenes),
        saldo_pendiente: redondear2(saldoPendiente),
        ultima_actividad: ultimaFechaMs > 0 ? new Date(ultimaFechaMs).toISOString() : null,
        ordenes_truncadas: (ordenesRes.count ?? ordenes.length) > ordenes.length,
        ventas_truncadas: (ventasRes.count ?? comprobantes.length) > comprobantes.length
      },
      ordenes,
      comprobantes
    });
  } catch (error) {
    return responderErrorBD(res, error, 'Error al obtener el historial del cliente');
  }
};

// 5. Crear cliente
export const crearCliente = async (req, res) => {
  try {
    const tallerId = obtenerTallerId(req);
    if (!tallerId) {
      return res.status(401).json({ ok: false, mensaje: 'Sesión inválida' });
    }

    const { payload, error: valError } = validarYPrepararCliente(req.body || {});
    if (valError) {
      return res.status(400).json({ ok: false, mensaje: valError });
    }

    const duplicado = await buscarDuplicado(tallerId, payload.numero_documento);
    if (duplicado) {
      return res.status(409).json({
        ok: false,
        mensaje: `Ya existe un cliente registrado con el documento ${payload.numero_documento}.`,
        cliente_existente: formatearCliente(duplicado)
      });
    }

    const { data, error } = await supabase
      .from('clientes')
      .insert([{ taller_id: tallerId, ...payload }])
      .select(CLIENTES_SELECT)
      .single();

    if (error) throw error;

    res.status(201).json({
      ok: true,
      mensaje: 'Cliente registrado correctamente',
      cliente: formatearCliente(data)
    });
  } catch (error) {
    return responderErrorBD(res, error, 'Error al registrar el cliente');
  }
};

// 6. Actualizar cliente
export const actualizarCliente = async (req, res) => {
  try {
    const tallerId = obtenerTallerId(req);
    const id = parsePositiveInt(req.params.id);

    if (!tallerId) {
      return res.status(401).json({ ok: false, mensaje: 'Sesión inválida' });
    }
    if (!id) {
      return res.status(400).json({ ok: false, mensaje: 'ID de cliente inválido' });
    }

    const { data: actual, error: findErr } = await supabase
      .from('clientes')
      .select(CLIENTES_SELECT)
      .eq('id', id)
      .eq('taller_id', tallerId)
      .maybeSingle();

    if (findErr) throw findErr;
    if (!actual) {
      return res.status(404).json({ ok: false, mensaje: 'Cliente no encontrado' });
    }

    if (actual.numero_documento === DOCUMENTO_VARIOS) {
      return res.status(400).json({
        ok: false,
        mensaje: 'No se puede modificar el registro genérico CLIENTES VARIOS.'
      });
    }

    const { payload, error: valError } = validarYPrepararCliente(req.body || {}, { actual });
    if (valError) {
      return res.status(400).json({ ok: false, mensaje: valError });
    }

    const duplicado = await buscarDuplicado(tallerId, payload.numero_documento, id);
    if (duplicado) {
      return res.status(409).json({
        ok: false,
        mensaje: `El documento ${payload.numero_documento} ya pertenece a otro cliente de tu taller.`,
        cliente_existente: formatearCliente(duplicado)
      });
    }

    const { data, error } = await supabase
      .from('clientes')
      .update(payload)
      .eq('id', id)
      .eq('taller_id', tallerId)
      .select(CLIENTES_SELECT)
      .single();

    if (error) throw error;

    res.json({
      ok: true,
      mensaje: 'Cliente actualizado correctamente',
      cliente: formatearCliente(data)
    });
  } catch (error) {
    return responderErrorBD(res, error, 'Error al actualizar el cliente');
  }
};

// 7. Activar o inactivar cliente (soft delete)
export const cambiarEstadoCliente = async (req, res) => {
  try {
    const tallerId = obtenerTallerId(req);
    const id = parsePositiveInt(req.params.id);

    if (!tallerId) {
      return res.status(401).json({ ok: false, mensaje: 'Sesión inválida' });
    }
    if (!id) {
      return res.status(400).json({ ok: false, mensaje: 'ID de cliente inválido' });
    }

    if (typeof req.body?.activo !== 'boolean') {
      return res.status(400).json({ ok: false, mensaje: 'Debes enviar activo como true o false.' });
    }

    const { data: actual, error: findErr } = await supabase
      .from('clientes')
      .select('id, numero_documento')
      .eq('id', id)
      .eq('taller_id', tallerId)
      .maybeSingle();

    if (findErr) throw findErr;
    if (!actual) {
      return res.status(404).json({ ok: false, mensaje: 'Cliente no encontrado' });
    }
    if (actual.numero_documento === DOCUMENTO_VARIOS) {
      return res.status(400).json({
        ok: false,
        mensaje: 'No se puede inactivar el registro genérico CLIENTES VARIOS.'
      });
    }

    const { data, error } = await supabase
      .from('clientes')
      .update({
        activo: req.body.activo,
        actualizado_en: new Date().toISOString()
      })
      .eq('id', id)
      .eq('taller_id', tallerId)
      .select(CLIENTES_SELECT)
      .single();

    if (error) throw error;

    res.json({
      ok: true,
      mensaje: req.body.activo ? 'Cliente reactivado' : 'Cliente inactivado',
      cliente: formatearCliente(data)
    });
  } catch (error) {
    return responderErrorBD(res, error, 'Error al cambiar el estado del cliente');
  }
};

// 8. Eliminar cliente (solo si no tiene órdenes ni ventas asociadas)
export const eliminarCliente = async (req, res) => {
  try {
    const tallerId = obtenerTallerId(req);
    const id = parsePositiveInt(req.params.id);

    if (!tallerId) {
      return res.status(401).json({ ok: false, mensaje: 'Sesión inválida' });
    }
    if (!id) {
      return res.status(400).json({ ok: false, mensaje: 'ID de cliente inválido' });
    }

    const { data: actual, error: findErr } = await supabase
      .from('clientes')
      .select('id, numero_documento')
      .eq('id', id)
      .eq('taller_id', tallerId)
      .maybeSingle();

    if (findErr) throw findErr;
    if (!actual) {
      return res.status(404).json({ ok: false, mensaje: 'Cliente no encontrado' });
    }
    if (actual.numero_documento === DOCUMENTO_VARIOS) {
      return res.status(400).json({
        ok: false,
        mensaje: 'No se puede eliminar el registro genérico CLIENTES VARIOS.'
      });
    }

    const [ordenesCountRes, ventasCountRes] = await Promise.all([
      supabase
        .from('ordenes_servicio')
        .select('id', { count: 'exact', head: true })
        .eq('taller_id', tallerId)
        .eq('cliente_id', id),
      supabase
        .from('comprobantes_venta')
        .select('id', { count: 'exact', head: true })
        .eq('taller_id', tallerId)
        .eq('cliente_id', id)
    ]);

    if (ordenesCountRes.error) throw ordenesCountRes.error;
    if (ventasCountRes.error) throw ventasCountRes.error;

    const totalOrdenes = ordenesCountRes.count || 0;
    const totalVentas = ventasCountRes.count || 0;

    if (totalOrdenes > 0 || totalVentas > 0) {
      return res.status(409).json({
        ok: false,
        tiene_movimientos: true,
        total_ordenes: totalOrdenes,
        total_ventas: totalVentas,
        mensaje: `No se puede eliminar porque tiene ${totalOrdenes} orden(es) y ${totalVentas} comprobante(s). Puedes inactivarlo para conservar su historial.`
      });
    }

    const { error: delErr } = await supabase
      .from('clientes')
      .delete()
      .eq('id', id)
      .eq('taller_id', tallerId);

    if (delErr) {
      if (delErr.code === '23503') {
        return res.status(409).json({
          ok: false,
          tiene_movimientos: true,
          mensaje: 'No se puede eliminar este cliente porque tiene órdenes o ventas registradas. Puedes inactivarlo.'
        });
      }
      throw delErr;
    }

    res.json({ ok: true, mensaje: 'Cliente eliminado correctamente' });
  } catch (error) {
    return responderErrorBD(res, error, 'Error al eliminar el cliente');
  }
};