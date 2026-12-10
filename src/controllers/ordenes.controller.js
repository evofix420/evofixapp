import crypto from 'crypto';
import QRCode from 'qrcode';
import { supabase } from '../config/supabase.js';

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

// Helper para subir buffer de imagen a Supabase Storage
const subirFotoStorage = async (file, tallerId, ordenId) => {
  const ext = file.originalname.split('.').pop() || 'jpg';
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
    const tallerId = req.user.taller_id;
    const recepcionistaId = req.user.id;

    const {
      // Datos del cliente
      tipo_doc_codigo = '1',
      numero_documento,
      nombres,
      apellido_paterno,
      apellido_materno,
      razon_social,
      telefono,
      email,
      // Datos del equipo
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

    // A. Buscar si el cliente ya existe en este taller; si no, registrarlo
    let { data: cliente } = await supabase
      .from('clientes')
      .select('id')
      .eq('taller_id', tallerId)
      .eq('tipo_doc_codigo', tipo_doc_codigo)
      .eq('numero_documento', numero_documento)
      .maybeSingle();

    if (!cliente) {
      const { data: nuevoCliente, error: cliErr } = await supabase
        .from('clientes')
        .insert([{
          taller_id: tallerId,
          tipo_doc_codigo,
          numero_documento,
          nombres,
          apellido_paterno,
          apellido_materno,
          razon_social,
          telefono,
          email
        }])
        .select('id')
        .single();

      if (cliErr) throw cliErr;
      cliente = nuevoCliente;
    }

    // B. Crear la orden de servicio
    const codigoTracking = generarCodigoTracking();
    const codigoBarras = generarCodigoBarras();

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
        costo_total: Number(costo_total) || 0,
        total_pagado: Number(adelanto) || 0
      }])
      .select()
      .single();

    if (ordErr) throw ordErr;

    // C. Si dejó adelanto, registrar el pago
    if (Number(adelanto) > 0) {
      await supabase.from('pagos').insert([{
        taller_id: tallerId,
        orden_id: orden.id,
        usuario_id: recepcionistaId,
        monto: Number(adelanto),
        metodo_pago: metodo_pago_adelanto
      }]);
    }

    // D. Subir fotos si se adjuntaron en la petición (multipart/form-data)
    const fotosSubidas = [];
    if (req.files && req.files.length > 0) {
      for (const file of req.files) {
        const url = await subirFotoStorage(file, tallerId, orden.id);
        fotosSubidas.push({
          orden_id: orden.id,
          etapa: 'recepcion',
          foto_url: url,
          subido_por: recepcionistaId
        });
      }
      await supabase.from('orden_evidencias').insert(fotosSubidas);
    }

    // E. Registrar historial inicial visible para el cliente
    await supabase.from('orden_historial').insert([{
      orden_id: orden.id,
      usuario_id: recepcionistaId,
      estado_nuevo: 'recibido',
      comentario_cliente: 'Equipo ingresado a taller para revisión.'
    }]);

    // F. Generar URL y QR en Base64 para consulta del cliente
    const urlConsulta = `${process.env.FRONTEND_URL || 'http://localhost:4200'}/consulta/${codigoTracking}`;
    const qrBase64 = await QRCode.toDataURL(urlConsulta);

    res.status(201).json({
      ok: true,
      mensaje: 'Orden de servicio creada correctamente',
      orden,
      fotos: fotosSubidas,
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
    const tallerId = req.user.taller_id;
    const { buscar, estado } = req.query;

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

    if (estado) {
      query = query.eq('estado', estado);
    }

    if (buscar) {
      query = query.or(`codigo_tracking.ilike.%${buscar}%,codigo_barras.ilike.%${buscar}%,serie_imei.ilike.%${buscar}%,modelo.ilike.%${buscar}%`);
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
    const { id } = req.params;
    const tallerId = req.user.taller_id;
    const usuarioId = req.user.id;
    const { estado, diagnostico_tecnico, solucion_aplicada, costo_total, comentario_cliente } = req.body;

    const { data: ordenActual, error: findErr } = await supabase
      .from('ordenes_servicio')
      .select('estado, costo_total')
      .eq('id', id)
      .eq('taller_id', tallerId)
      .single();

    if (findErr || !ordenActual) {
      return res.status(404).json({ ok: false, mensaje: 'Orden no encontrada' });
    }

    const datosActualizar = {
      estado: estado || ordenActual.estado,
      diagnostico_tecnico,
      solucion_aplicada
    };

    if (costo_total !== undefined) {
      datosActualizar.costo_total = Number(costo_total);
    }
    if (estado === 'entregado') {
      datosActualizar.fecha_entrega = new Date().toISOString();
    }

    const { data: ordenActualizada, error: updErr } = await supabase
      .from('ordenes_servicio')
      .update(datosActualizar)
      .eq('id', id)
      .select()
      .single();

    if (updErr) throw updErr;

    if (req.files && req.files.length > 0) {
      const nuevasFotos = [];
      for (const file of req.files) {
        const url = await subirFotoStorage(file, tallerId, id);
        nuevasFotos.push({
          orden_id: id,
          etapa: estado === 'entregado' ? 'entrega' : 'reparacion',
          foto_url: url,
          subido_por: usuarioId
        });
      }
      await supabase.from('orden_evidencias').insert(nuevasFotos);
    }

    await supabase.from('orden_historial').insert([{
      orden_id: id,
      usuario_id: usuarioId,
      estado_anterior: ordenActual.estado,
      estado_nuevo: ordenActualizada.estado,
      comentario_cliente: comentario_cliente || `Estado actualizado a ${ordenActualizada.estado}`
    }]);

    res.json({ ok: true, mensaje: 'Orden actualizada', orden: ordenActualizada });
  } catch (error) {
    res.status(400).json({ ok: false, mensaje: error.message });
  }
};

// 4. CONSULTA PÚBLICA POR QR PARA EL CLIENTE (Sin token JWT)
export const consultarOrdenPublica = async (req, res) => {
  try {
    const { codigo_tracking } = req.params;

    const { data: orden, error } = await supabase
      .from('ordenes_servicio')
      .select(`
        codigo_tracking,
        modelo,
        color,
        accesorios_dejados,
        falla_reportada,
        diagnostico_tecnico,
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
      .eq('codigo_tracking', codigo_tracking.toUpperCase())
      .single();

    if (error || !orden) {
      return res.status(404).json({ ok: false, mensaje: 'Código de seguimiento no válido' });
    }

    res.json({ ok: true, orden });
  } catch (error) {
    res.status(500).json({ ok: false, mensaje: error.message });
  }
};