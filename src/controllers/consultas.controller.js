import { supabase } from '../config/supabase.js';
import {
  DOCUMENTO_VARIOS,
  construirNombreCompleto
} from '../utils/clientes.validator.js';

const TIMEOUT_API_MS = 8000;

function limpiarTexto(valor) {
  return String(valor ?? '').trim();
}

function normalizarUbigeo(raw) {
  const candidato = Array.isArray(raw) ? raw[2] || '' : raw;
  const limpio = limpiarTexto(candidato);
  return /^\d{6}$/.test(limpio) ? limpio : '';
}

export const consultarDocumento = async (req, res) => {
  try {
    const tallerId = req.user?.taller_id;
    if (!tallerId) {
      return res.status(401).json({ ok: false, mensaje: 'Sesión inválida' });
    }

    const numero = limpiarTexto(req.params.numero).replace(/\s+/g, '');
    const esDni = /^\d{8}$/.test(numero);
    const esRuc = /^\d{11}$/.test(numero);

    if (!esDni && !esRuc) {
      return res.status(400).json({
        ok: false,
        mensaje: 'El DNI debe tener 8 dígitos numéricos y el RUC 11 dígitos numéricos.'
      });
    }

    const forzarApi = String(req.query?.forzar_api || '').toLowerCase() === 'true';

    // 1. Buscar primero en la base local del taller (salvo que se pida refrescar desde API)
    if (!forzarApi) {
      const { data: local, error: localError } = await supabase
        .from('clientes')
        .select('*')
        .eq('taller_id', tallerId)
        .eq('numero_documento', numero)
        .maybeSingle();

      if (localError) {
        console.error('Error al consultar cliente local:', localError.message);
      }

      if (local) {
        return res.json({
          ok: true,
          origen: 'local',
          datos: {
            id: local.id,
            tipo_doc_codigo: local.tipo_doc_codigo || (esRuc ? '6' : '1'),
            numero_documento: local.numero_documento,
            nombres: local.nombres || '',
            apellido_paterno: local.apellido_paterno || '',
            apellido_materno: local.apellido_materno || '',
            razon_social: local.razon_social || '',
            nombre_completo: construirNombreCompleto(local),
            telefono: local.telefono || '',
            telefono_secundario: local.telefono_secundario || '',
            email: local.email || '',
            direccion: local.direccion || '',
            distrito: local.distrito || '',
            ubigeo: local.ubigeo || '',
            tipo_cliente: local.tipo_cliente || 'final',
            notas: local.notas || '',
            activo: local.activo !== false,
            reservado: local.numero_documento === DOCUMENTO_VARIOS,
            estado_sunat: '',
            condicion_sunat: ''
          }
        });
      }
    }

    // No consultar documento genérico en API externa
    if (numero === DOCUMENTO_VARIOS) {
      return res.status(400).json({
        ok: false,
        mensaje: 'El documento 00000000 está reservado para CLIENTES VARIOS.'
      });
    }

    // 2. Consultar API externa (RENIEC / SUNAT vía Decolecta)
    const token = limpiarTexto(process.env.DECOLECTA_TOKEN);
    if (!token) {
      return res.status(503).json({
        ok: false,
        mensaje: 'Cliente no encontrado y falta configurar DECOLECTA_TOKEN en el servidor.'
      });
    }

    const numEncoded = encodeURIComponent(numero);
    const url = esRuc
      ? `https://api.decolecta.com/v1/sunat/ruc?numero=${numEncoded}`
      : `https://api.decolecta.com/v1/reniec/dni?numero=${numEncoded}`;

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), TIMEOUT_API_MS);

    let respuesta;
    try {
      respuesta = await fetch(url, {
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/json'
        },
        signal: controller.signal
      });
    } finally {
      clearTimeout(timeoutId);
    }

    if (!respuesta.ok) {
      if (respuesta.status === 404) {
        return res.status(404).json({
          ok: false,
          mensaje: 'No se encontraron datos para este documento.'
        });
      }
      if (respuesta.status === 401 || respuesta.status === 403) {
        return res.status(502).json({
          ok: false,
          mensaje: 'Token de DECOLECTA inválido o sin permisos.'
        });
      }
      if (respuesta.status === 429) {
        return res.status(429).json({
          ok: false,
          mensaje: 'Límite de consultas a RENIEC/SUNAT alcanzado. Intenta en unos minutos.'
        });
      }
      return res.status(502).json({
        ok: false,
        mensaje: 'El servicio de RENIEC/SUNAT no respondió correctamente.'
      });
    }

    let data;
    try {
      data = await respuesta.json();
    } catch {
      return res.status(502).json({
        ok: false,
        mensaje: 'Respuesta inválida del servicio RENIEC/SUNAT.'
      });
    }

    if (esRuc) {
      const razonSocial = limpiarTexto(data.razon_social || data.nombre);
      if (!razonSocial) {
        return res.status(404).json({
          ok: false,
          mensaje: 'No se encontraron datos de razón social para este RUC.'
        });
      }

      return res.json({
        ok: true,
        origen: 'api',
        datos: {
          id: null,
          tipo_doc_codigo: '6',
          numero_documento: numero,
          nombres: '',
          apellido_paterno: '',
          apellido_materno: '',
          razon_social: razonSocial,
          nombre_completo: razonSocial,
          telefono: '',
          telefono_secundario: '',
          email: '',
          direccion: limpiarTexto(
            data.direccion || data.direccion_completa || data.domicilio_fiscal
          ),
          distrito: limpiarTexto(data.distrito),
          ubigeo: normalizarUbigeo(data.ubigeo || data.ubigeo_sunat),
          tipo_cliente: '',
          notas: '',
          activo: null,
          reservado: false,
          estado_sunat: limpiarTexto(data.estado || data.estado_contribuyente),
          condicion_sunat: limpiarTexto(data.condicion || data.condicion_contribuyente)
        }
      });
    }

    // Formato DNI
    const nombres = limpiarTexto(data.first_name || data.nombres);
    const apPaterno = limpiarTexto(data.first_last_name || data.apellidoPaterno);
    const apMaterno = limpiarTexto(data.second_last_name || data.apellidoMaterno);
    const nombreCompleto = limpiarTexto(
      data.full_name || [nombres, apPaterno, apMaterno].filter(Boolean).join(' ')
    );

    if (!nombreCompleto) {
      return res.status(404).json({
        ok: false,
        mensaje: 'No se encontraron datos para este DNI.'
      });
    }

    return res.json({
      ok: true,
      origen: 'api',
      datos: {
        id: null,
        tipo_doc_codigo: '1',
        numero_documento: numero,
        nombres,
        apellido_paterno: apPaterno,
        apellido_materno: apMaterno,
        razon_social: '',
        nombre_completo: nombreCompleto,
        telefono: '',
        telefono_secundario: '',
        email: '',
        direccion: '',
        distrito: '',
        ubigeo: '',
        tipo_cliente: '',
        notas: '',
        activo: null,
        reservado: false,
        estado_sunat: '',
        condicion_sunat: ''
      }
    });
  } catch (error) {
    if (error?.name === 'AbortError') {
      return res.status(504).json({
        ok: false,
        mensaje: 'La consulta a RENIEC/SUNAT tardó demasiado. Intenta nuevamente.'
      });
    }

    return res.status(500).json({
      ok: false,
      mensaje: 'Error al consultar documento',
      detalle: error.message
    });
  }
};