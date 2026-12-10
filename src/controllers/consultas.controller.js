import { supabase } from '../config/supabase.js';

export const consultarDocumento = async (req, res) => {
  try {
    const tallerId = req.user.taller_id;
    const numero = (req.params.numero || '').trim();

    if (numero.length !== 8 && numero.length !== 11) {
      return res.status(400).json({ ok: false, mensaje: 'El DNI debe tener 8 dígitos y el RUC 11 dígitos' });
    }

    const esRuc = numero.length === 11;

    // 1. Buscar primero en la base de datos local del taller
    const { data: local } = await supabase
      .from('clientes')
      .select('*')
      .eq('taller_id', tallerId)
      .eq('numero_documento', numero)
      .single();

    if (local) {
      return res.json({
        ok: true,
        origen: 'local',
        datos: {
          tipo_doc_codigo: local.tipo_doc_codigo,
          numero_documento: local.numero_documento,
          nombres: local.nombres || '',
          apellido_paterno: local.apellido_paterno || '',
          apellido_materno: local.apellido_materno || '',
          razon_social: local.razon_social || '',
          nombre_completo: local.razon_social || `${local.nombres || ''} ${local.apellido_paterno || ''} ${local.apellido_materno || ''}`.trim(),
          telefono: local.telefono || ''
        }
      });
    }

    // 2. Consultar API externa (RENIEC / SUNAT)
    const token = process.env.DECOLECTA_TOKEN;
    if (!token) {
      return res.status(404).json({ ok: false, mensaje: 'Cliente no encontrado y falta configurar DECOLECTA_TOKEN' });
    }

    const url = esRuc
      ? `https://api.decolecta.com/v1/sunat/ruc?numero=${numero}`
      : `https://api.decolecta.com/v1/reniec/dni?numero=${numero}`;

    const respuesta = await fetch(url, {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json'
      }
    });

    if (!respuesta.ok) {
      return res.status(404).json({ ok: false, mensaje: 'No se encontraron datos para este documento' });
    }

    const data = await respuesta.json();

    if (esRuc) {
      return res.json({
        ok: true,
        origen: 'api',
        datos: {
          tipo_doc_codigo: '6',
          numero_documento: numero,
          nombres: '',
          apellido_paterno: '',
          apellido_materno: '',
          razon_social: data.razon_social || data.nombre || '',
          nombre_completo: data.razon_social || data.nombre || '',
          telefono: ''
        }
      });
    }

    // Formato DNI
    const nombres = data.first_name || data.nombres || '';
    const apPaterno = data.first_last_name || data.apellidoPaterno || '';
    const apMaterno = data.second_last_name || data.apellidoMaterno || '';

    return res.json({
      ok: true,
      origen: 'api',
      datos: {
        tipo_doc_codigo: '1',
        numero_documento: numero,
        nombres,
        apellido_paterno: apPaterno,
        apellido_materno: apMaterno,
        razon_social: '',
        nombre_completo: data.full_name || `${nombres} ${apPaterno} ${apMaterno}`.trim(),
        telefono: ''
      }
    });
  } catch (error) {
    res.status(500).json({ ok: false, mensaje: 'Error al consultar documento: ' + error.message });
  }
};