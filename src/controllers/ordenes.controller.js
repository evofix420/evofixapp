import crypto from 'crypto';
import QRCode from 'qrcode';
import { supabase } from '../config/supabase.js';
import {
  DOCUMENTO_VARIOS,
  parsePositiveInt,
  sanitizarTerminoBusqueda,
  validarYPrepararCliente
} from '../utils/clientes.validator.js';

// Genera código único corto para tracking QR (Ej: TRK-8A9F2C)
const generarCodigoTracking = () => {
  return 'TRK-' + crypto.randomBytes(3).toString('hex').toUpperCase();
};

// Genera código numérico para lector de código de barras (Ej: 202612069841)
const generarCodigoBarras = () => {
  const timestamp = Date.now().toString().slice(-8);
  const random = Math.floor(1000 + Math.random() * 9000);
  return `${timestamp}${random}`;
};

// Toma solo la primera URL válida si FRONTEND_URL contiene varias separadas por comas
const obtenerFrontendUrlBase = () => {
  const raw = process.env.FRONTEND_URL || '';
  const primera = raw
    .split(',')
    .map((u) => u.trim().replace(/\/+$/, ''))
    .find(Boolean);
  return primera || 'http://localhost:4200';
};

// Helper para subir buffer de imagen a Supabase Storage
const subirFotoStorage = async (file, tallerId, ordenId) => {
  const extRaw = file.originalname?.split('.').pop() || 'jpg';
  const ext = extRaw.replace(/[^a-zA-Z0-9]/g, '').toLowerCase() || 'jpg';
  const fileName = `taller_${tallerId}/orden_${ordenId}/${Date.now()}_${crypto.randomBytes(3).toString('hex')}.${ext}`;

  const { error } = await supabase.storage
    .from('evidencias-equipos')
    .upload(fileName, file.buffer, {
      contentType: file.mimetype || 'image/jpeg',
      upsert: false
    });

  if (error) throw error;

  const { data } = supabase.storage
    .from('evidencias-equipos')
    .getPublicUrl(fileName);

  return data.publicUrl;
};

// 1. CREAR ORDEN DE SERVICIO + CLIENTE + FOTOS + QR
export const crearOrden = async (req, res) => {
  try {
    const tallerId = req.user?.taller_id;
    const recepcionistaId = req.user?.id;

    if (!tallerId || !recepcionistaId) {
      return res.status(401).json({ ok: false, mensaje: 'Sesión inválida' });
    }

    const {
      cliente_id,
      tipo_doc_codigo = '1',
      numero_documento,
      nombres,
      apellido_paterno,
      apellido_materno,
      razon_social,
      telefono,
      email,
      categoria_equipo_id,
      marca_id,
      tecnico_id,
      modelo,
      color,
      serie_imei,
      clave_patron,
      clave_equipo,
      patron_desbloqueo,
      accesorios_dejados,
      observaciones,
      falla_reportada,
      costo_total = 0,
      adelanto = 0,
      metodo_pago_adelanto = 'efectivo'
    } = req.body;

    // A. Resolver cliente: primero por cliente_id (atajo "+ Orden"), sino por documento en el taller
    let cliente = null;

    if (cliente_id !== undefined && cliente_id !== null && String(cliente_id).trim() !== '') {
      const clienteIdNum = parsePositiveInt(cliente_id);
      if (!clienteIdNum) {
        return res.status(400).json({ ok: false, mensaje: 'ID de cliente inválido' });
      }

      const { data: cliPorId, error: cliIdErr } = await supabase
        .from('clientes')
        .select('id')
        .eq('id', clienteIdNum)
        .eq('taller_id', tallerId)
        .maybeSingle();

      if (cliIdErr) throw cliIdErr;
      if (!cliPorId) {
        return res.status(404).json({ ok: false, mensaje: 'El cliente seleccionado no pertenece a tu taller' });
      }
      cliente = cliPorId;
    } else {
      const docRaw = String(numero_documento ?? '').trim().replace(/\s+/g, '');
      const docBusqueda = String(tipo_doc_codigo).trim() === '4'
        ? docRaw.toUpperCase()
        : docRaw;

      if (!docBusqueda) {
        return res.status(400).json({ ok: false, mensaje: 'El número de documento es obligatorio' });
      }

      const { data: cliExistente, error: cliFindErr } = await supabase
        .from('clientes')
        .select('id')
        .eq('taller_id', tallerId)
        .eq('numero_documento', docBusqueda)
        .maybeSingle();

      if (cliFindErr) throw cliFindErr;
      cliente = cliExistente;

      if (!cliente) {
        if (docBusqueda === DOCUMENTO_VARIOS) {
          return res.status(400).json({
            ok: false,
            mensaje: 'No existe el registro genérico CLIENTES VARIOS (00000000) en tu taller.'
          });
        }

        const { payload: payloadCliente, error: valErr } = validarYPrepararCliente({
          tipo_doc_codigo,
          numero_documento: docBusqueda,
          nombres,
          apellido_paterno,
          apellido_materno,
          razon_social,
          telefono,
          email
        });

        if (valErr) {
          return res.status(400).json({ ok: false, mensaje: valErr });
        }

        const { data: nuevoCliente, error: cliErr } = await supabase
          .from('clientes')
          .insert([{ taller_id: tallerId, ...payloadCliente }])
          .select('id')
          .single();

        if (cliErr) throw cliErr;
        cliente = nuevoCliente;
      }
    }

    // B. Crear la orden de servicio
    const codigoTracking = generarCodigoTracking();
    const codigoBarras = generarCodigoBarras();
    const costoTotalNum = Math.max(0, Number(costo_total) || 0);
    const adelantoNum = Math.max(0, Number(adelanto) || 0);

    const { data: orden, error: ordErr } = await supabase
      .from('ordenes_servicio')
      .insert([{
        taller_id: tallerId,
        cliente_id: cliente.id,
        tecnico_id: tecnico_id || null,
        recepcionista_id: recepcionistaId,
        categoria_equipo_id: categoria_equipo_id || null,
        marca_id: marca_id || null,
        codigo_tracking: codigoTracking,
        codigo_barras: codigoBarras,
        modelo,
        color,
        serie_imei: serie_imei || null,
        clave_patron: clave_equipo || clave_patron || null,
        patron_desbloqueo: patron_desbloqueo || null,
        accesorios_dejados: observaciones || accesorios_dejados || null,
        falla_reportada,
        costo_total: costoTotalNum,
        total_pagado: adelantoNum
      }])
      .select()
      .single();

    if (ordErr) throw ordErr;

    const advertencias = [];

    // C. Si dejó adelanto, registrar el pago
    if (adelantoNum > 0) {
      const { error: pagoErr } = await supabase.from('pagos').insert([{
        taller_id: tallerId,
        orden_id: orden.id,
        usuario_id: recepcionistaId,
        monto: adelantoNum,
        metodo_pago: metodo_pago_adelanto
      }]);
      if (pagoErr) {
        console.error('Error al registrar pago de adelanto:', pagoErr.message);
        advertencias.push('La orden se creó, pero no se pudo registrar el detalle del adelanto.');
      }
    }

    // D. Subir fotos si se adjuntaron en la petición (multipart/form-data)
    const fotosSubidas = [];
    if (req.files && req.files.length > 0) {
      try {
        for (const file of req.files) {
          const url = await subirFotoStorage(file, tallerId, orden.id);
          fotosSubidas.push({
            orden_id: orden.id,
            etapa: 'recepcion',
            foto_url: url,
            subido_por: recepcionistaId
          });
        }
        const { error: evErr } = await supabase.from('orden_evidencias').insert(fotosSubidas);
        if (evErr) throw evErr;
      } catch (fotoErr) {
        console.error('Error al guardar evidencias de orden:', fotoErr.message);
        advertencias.push('La orden se creó, pero hubo un error al guardar una o más fotos.');
      }
    }

    // E. Registrar historial inicial visible para el cliente
    const { error: histErr } = await supabase.from('orden_historial').insert([{
      orden_id: orden.id,
      usuario_id: recepcionistaId,
      estado_nuevo: 'recibido',
      comentario_cliente: 'Equipo ingresado a taller para revisión.'
    }]);
    if (histErr) {
      console.error('Error al registrar historial inicial:', histErr.message);
    }

    // F. Generar URL y QR en Base64 para consulta del cliente
    const urlConsulta = `${obtenerFrontendUrlBase()}/consulta/${codigoTracking}`;
    const qrBase64 = await QRCode.toDataURL(urlConsulta);

    res.status(201).json({
      ok: true,
      mensaje: 'Orden de servicio creada correctamente',
      orden,
      fotos: fotosSubidas,
      ...(advertencias.length > 0 ? { advertencias } : {}),
      qr: {
        codigo_tracking: codigoTracking,
        codigo_barras: codigoBarras,
        url_consulta: urlConsulta,
        imagen_base64: qrBase64
      }
    });
  } catch (error) {
    res.status(400).json({ ok: false, mensaje: error.message });
  }
};

// 2. LISTAR ÓRDENES DEL TALLER (Con búsqueda por IMEI, código de barras o tracking)
export const listarOrdenes = async (req, res) => {
  try {
    const tallerId = req.user?.taller_id;
    if (!tallerId) {
      return res.status(401).json({ ok: false, mensaje: 'Sesión inválida' });
    }

    const estadoFiltro = String(req.query.estado || '').trim().toLowerCase();
    const buscarLimpio = sanitizarTerminoBusqueda(req.query.buscar);

    let query = supabase
      .from('ordenes_servicio')
      .select(`
        *,
        clientes ( numero_documento, nombres, apellido_paterno, apellido_materno, razon_social, telefono ),
        marcas ( nombre ),
        orden_evidencias ( id, etapa, foto_url )
      `)
      .eq('taller_id', tallerId)
      .order('fecha_ingreso', { ascending: false });

    if (estadoFiltro) {
      query = query.eq('estado', estadoFiltro);
    }

    if (buscarLimpio) {
      query = query.or(
        `codigo_tracking.ilike.%${buscarLimpio}%,codigo_barras.ilike.%${buscarLimpio}%,serie_imei.ilike.%${buscarLimpio}%,modelo.ilike.%${buscarLimpio}%`
      );
    }

    const { data, error } = await query;
    if (error) throw error;

    res.json({ ok: true, ordenes: data });
  } catch (error) {
    res.status(500).json({ ok: false, mensaje: error.message });
  }
};

// 3. ACTUALIZAR ESTADO TÉCNICO Y AGREGAR FOTOS DE AVANCE
export const actualizarEstadoOrden = async (req, res) => {
  try {
    const id = parsePositiveInt(req.params.id);
    const tallerId = req.user?.taller_id;
    const usuarioId = req.user?.id;

    if (!tallerId || !usuarioId) {
      return res.status(401).json({ ok: false, mensaje: 'Sesión inválida' });
    }
    if (!id) {
      return res.status(400).json({ ok: false, mensaje: 'ID de orden inválido' });
    }

    const {
      estado,
      diagnostico_tecnico,
      solucion_aplicada,
      costo_total,
      comentario_cliente
    } = req.body;

    const { data: ordenActual, error: findErr } = await supabase
      .from('ordenes_servicio')
      .select('estado, costo_total')
      .eq('id', id)
      .eq('taller_id', tallerId)
      .maybeSingle();

    if (findErr) throw findErr;
    if (!ordenActual) {
      return res.status(404).json({ ok: false, mensaje: 'Orden no encontrada' });
    }

    const estadoNormalizado = estado ? String(estado).trim().toLowerCase() : '';
    const datosActualizar = {
      estado: estadoNormalizado || ordenActual.estado
    };

    if (diagnostico_tecnico !== undefined) {
      datosActualizar.diagnostico_tecnico = diagnostico_tecnico;
    }
    if (solucion_aplicada !== undefined) {
      datosActualizar.solucion_aplicada = solucion_aplicada;
    }
    if (costo_total !== undefined && costo_total !== '' && !Number.isNaN(Number(costo_total))) {
      datosActualizar.costo_total = Math.max(0, Number(costo_total));
    }
    if (estadoNormalizado === 'entregado' || estadoNormalizado === 'entregada') {
      datosActualizar.fecha_entrega = new Date().toISOString();
    }

    const { data: ordenActualizada, error: updErr } = await supabase
      .from('ordenes_servicio')
      .update(datosActualizar)
      .eq('id', id)
      .eq('taller_id', tallerId)
      .select()
      .single();

    if (updErr) throw updErr;

    if (req.files && req.files.length > 0) {
      const nuevasFotos = [];
      for (const file of req.files) {
        const url = await subirFotoStorage(file, tallerId, id);
        nuevasFotos.push({
          orden_id: id,
          etapa: estadoNormalizado === 'entregado' || estadoNormalizado === 'entregada' ? 'entrega' : 'reparacion',
          foto_url: url,
          subido_por: usuarioId
        });
      }
      const { error: evErr } = await supabase.from('orden_evidencias').insert(nuevasFotos);
      if (evErr) throw evErr;
    }

    const comentarioHistorial =
      comentario_cliente ||
      solucion_aplicada ||
      diagnostico_tecnico ||
      `Estado actualizado a ${ordenActualizada.estado}`;

    const { error: histErr } = await supabase.from('orden_historial').insert([{
      orden_id: id,
      usuario_id: usuarioId,
      estado_anterior: ordenActual.estado,
      estado_nuevo: ordenActualizada.estado,
      comentario_cliente: comentarioHistorial
    }]);
    if (histErr) {
      console.error('Error al registrar historial de cambio:', histErr.message);
    }

    res.json({ ok: true, mensaje: 'Orden actualizada', orden: ordenActualizada });
  } catch (error) {
    res.status(400).json({ ok: false, mensaje: error.message });
  }
};

// 4. CONSULTA PÚBLICA POR QR PARA EL CLIENTE (Sin token JWT)
export const consultarOrdenPublica = async (req, res) => {
  try {
    const tracking = String(req.params.codigo_tracking || '').trim().toUpperCase();
    if (!tracking) {
      return res.status(400).json({ ok: false, mensaje: 'Código de seguimiento inválido' });
    }

    const { data: orden, error } = await supabase
      .from('ordenes_servicio')
      .select(`
        codigo_tracking,
        modelo,
        color,
        accesorios_dejados,
        falla_reportada,
        diagnostico_tecnico,
        solucion_aplicada,
        estado,
        costo_total,
        total_pagado,
        saldo_pendiente,
        fecha_ingreso,
        fecha_prometida,
        talleres ( nombre_comercial, direccion, telefono, logo_url ),
        clientes ( nombres, apellido_paterno, apellido_materno, razon_social ),
        marcas ( nombre ),
        orden_evidencias ( etapa, foto_url, observacion, creado_en ),
        orden_historial ( estado_nuevo, comentario_cliente, creado_en )
      `)
      .eq('codigo_tracking', tracking)
      .maybeSingle();

    if (error) throw error;
    if (!orden) {
      return res.status(404).json({ ok: false, mensaje: 'Código de seguimiento no válido' });
    }

    res.json({ ok: true, orden });
  } catch (error) {
    res.status(500).json({ ok: false, mensaje: error.message });
  }
};

// 5. ELIMINAR ORDEN FINALIZADA O PAGADA (Solo Admin / Super Admin)
export const eliminarOrden = async (req, res) => {
  try {
    const id = parsePositiveInt(req.params.id);
    const tallerId = req.user?.taller_id;
    const rol = req.user?.rol;

    if (!tallerId) {
      return res.status(401).json({ ok: false, mensaje: 'Sesión inválida' });
    }
    if (!id) {
      return res.status(400).json({ ok: false, mensaje: 'ID de orden inválido' });
    }

    if (rol && !['super_admin', 'admin'].includes(rol)) {
      return res.status(403).json({
        ok: false,
        mensaje: 'Solo el administrador puede eliminar órdenes.'
      });
    }

    const { data: orden, error: findErr } = await supabase
      .from('ordenes_servicio')
      .select('id, estado, costo_total, total_pagado, codigo_tracking')
      .eq('id', id)
      .eq('taller_id', tallerId)
      .maybeSingle();

    if (findErr) throw findErr;
    if (!orden) {
      return res.status(404).json({ ok: false, mensaje: 'Orden no encontrada' });
    }

    const total = Number(orden.costo_total || 0);
    const pagado = Number(orden.total_pagado || 0);
    const estaPagada = total > 0 && pagado >= total;
    const estaFinalizada = ['entregado', 'entregada', 'finalizado', 'finalizada', 'cancelado', 'cancelada'].includes(
      String(orden.estado || '').trim().toLowerCase()
    );

    if (!estaPagada && !estaFinalizada) {
      return res.status(400).json({
        ok: false,
        mensaje: 'Solo se pueden eliminar órdenes que ya estén pagadas o finalizadas.'
      });
    }

    // Proteger integridad contable si ya tiene comprobantes emitidos
    const { count: ventasCount, error: ventasCountErr } = await supabase
      .from('comprobantes_venta')
      .select('id', { count: 'exact', head: true })
      .eq('taller_id', tallerId)
      .eq('orden_id', id);

    if (ventasCountErr) throw ventasCountErr;

    if ((ventasCount || 0) > 0) {
      return res.status(409).json({
        ok: false,
        mensaje: 'La orden tiene comprobantes emitidos y no puede eliminarse para conservar el registro contable.'
      });
    }

    const { error: evErr } = await supabase.from('orden_evidencias').delete().eq('orden_id', id);
    if (evErr) throw evErr;

    const { error: histErr } = await supabase.from('orden_historial').delete().eq('orden_id', id);
    if (histErr) throw histErr;

    const { error: pagErr } = await supabase
      .from('pagos')
      .delete()
      .eq('taller_id', tallerId)
      .eq('orden_id', id);
    if (pagErr) throw pagErr;

    const { error: delErr } = await supabase
      .from('ordenes_servicio')
      .delete()
      .eq('id', id)
      .eq('taller_id', tallerId);

    if (delErr) throw delErr;

    res.json({
      ok: true,
      mensaje: `Orden ${orden.codigo_tracking} eliminada correctamente`
    });
  } catch (error) {
    res.status(400).json({ ok: false, mensaje: error.message });
  }
};