export const TIPOS_DOC_VALIDOS = new Set(['1', '6', '4']);
export const TIPOS_CLIENTE_VALIDOS = new Set(['final', 'tecnico', 'empresa', 'frecuente']);
export const DOCUMENTO_VARIOS = '00000000';

export const CLIENTES_SELECT =
  'id, taller_id, tipo_doc_codigo, numero_documento, nombres, apellido_paterno, apellido_materno, razon_social, direccion, telefono, telefono_secundario, email, tipo_cliente, distrito, ubigeo, notas, activo, creado_en, actualizado_en';

export function parsePositiveInt(valor) {
  const str = String(valor ?? '').trim();
  if (!/^\d+$/.test(str)) return null;
  const num = Number(str);
  return Number.isSafeInteger(num) && num > 0 ? num : null;
}

export function sanitizarTerminoBusqueda(raw) {
  return String(raw ?? '')
    .trim()
    .slice(0, 80)
    .replace(/[,()*"\\%]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function construirNombreCompleto(c) {
  if (!c) return '';
  if (String(c.tipo_doc_codigo) === '6') {
    return String(c.razon_social || '').trim();
  }
  return [c.nombres, c.apellido_paterno, c.apellido_materno]
    .filter(Boolean)
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function formatearCliente(c) {
  if (!c) return null;
  return {
    ...c,
    activo: c.activo !== false,
    tipo_cliente: c.tipo_cliente || 'final',
    nombre_completo: construirNombreCompleto(c)
  };
}

function textoOpcional(valor, maxLen) {
  const limpio = String(valor ?? '').trim();
  if (!limpio) return { ok: true, value: null };
  if (limpio.length > maxLen) {
    return { ok: false, error: `Supera el máximo permitido de ${maxLen} caracteres.` };
  }
  return { ok: true, value: limpio };
}

function validarTelefono(valor, etiqueta) {
  const limpio = String(valor ?? '').trim();
  if (!limpio) return { ok: true, value: null };
  if (!/^[0-9+\-\s()]{6,30}$/.test(limpio)) {
    return { ok: false, error: `${etiqueta} tiene un formato inválido.` };
  }
  return { ok: true, value: limpio };
}

export function validarYPrepararCliente(body = {}, { actual = null } = {}) {
  const esEdicion = Boolean(actual);

  const tipoDoc =
    body.tipo_doc_codigo !== undefined
      ? String(body.tipo_doc_codigo).trim()
      : String(actual?.tipo_doc_codigo || '1').trim();

  if (!TIPOS_DOC_VALIDOS.has(tipoDoc)) {
    return { error: 'Tipo de documento inválido. Usa 1 (DNI), 6 (RUC) o 4 (CE).' };
  }

  let numeroDocumento =
    body.numero_documento !== undefined
      ? String(body.numero_documento ?? '').trim().replace(/\s+/g, '')
      : String(actual?.numero_documento ?? '').trim().replace(/\s+/g, '');

  if (tipoDoc === '4') {
    numeroDocumento = numeroDocumento.toUpperCase();
  }

  if (!numeroDocumento) {
    return { error: 'El número de documento es obligatorio.' };
  }

  if (numeroDocumento === DOCUMENTO_VARIOS) {
    return { error: 'El documento 00000000 está reservado para CLIENTES VARIOS.' };
  }

  if (tipoDoc === '1' && !/^\d{8}$/.test(numeroDocumento)) {
    return { error: 'El DNI debe tener exactamente 8 dígitos numéricos.' };
  }

  if (tipoDoc === '6' && !/^\d{11}$/.test(numeroDocumento)) {
    return { error: 'El RUC debe tener exactamente 11 dígitos numéricos.' };
  }

  if (tipoDoc === '4' && !/^[A-Z0-9-]{4,15}$/.test(numeroDocumento)) {
    return { error: 'El Carné de Extranjería debe tener entre 4 y 15 caracteres alfanuméricos.' };
  }

  const tipoCliente =
    body.tipo_cliente !== undefined
      ? String(body.tipo_cliente || 'final').trim().toLowerCase()
      : String(actual?.tipo_cliente || 'final').trim().toLowerCase();

  if (!TIPOS_CLIENTE_VALIDOS.has(tipoCliente)) {
    return { error: 'Tipo de cliente inválido. Usa: final, tecnico, empresa o frecuente.' };
  }

  const payload = {
    tipo_doc_codigo: tipoDoc,
    numero_documento: numeroDocumento,
    tipo_cliente: tipoCliente
  };

  if (tipoDoc === '6') {
    const rawRazon = body.razon_social !== undefined ? body.razon_social : actual?.razon_social;
    const razon = String(rawRazon ?? '').trim();
    if (!razon) {
      return { error: 'La razón social es obligatoria para clientes con RUC.' };
    }
    if (razon.length > 200) {
      return { error: 'La razón social supera los 200 caracteres.' };
    }
    payload.razon_social = razon;
    payload.nombres = null;
    payload.apellido_paterno = null;
    payload.apellido_materno = null;
  } else {
    const rawNombres = body.nombres !== undefined ? body.nombres : actual?.nombres;
    const nombres = String(rawNombres ?? '').trim();
    if (!nombres) {
      return { error: 'El nombre del cliente es obligatorio.' };
    }
    if (nombres.length > 150) {
      return { error: 'Los nombres superan los 150 caracteres.' };
    }

    const apPatRes = textoOpcional(
      body.apellido_paterno !== undefined ? body.apellido_paterno : actual?.apellido_paterno,
      120
    );
    if (!apPatRes.ok) return { error: `Apellido paterno: ${apPatRes.error}` };

    const apMatRes = textoOpcional(
      body.apellido_materno !== undefined ? body.apellido_materno : actual?.apellido_materno,
      120
    );
    if (!apMatRes.ok) return { error: `Apellido materno: ${apMatRes.error}` };

    payload.nombres = nombres;
    payload.apellido_paterno = apPatRes.value;
    payload.apellido_materno = apMatRes.value;
    payload.razon_social = null;
  }

  const telRes = validarTelefono(
    body.telefono !== undefined ? body.telefono : actual?.telefono,
    'El teléfono principal'
  );
  if (!telRes.ok) return { error: telRes.error };
  payload.telefono = telRes.value;

  const telSecRes = validarTelefono(
    body.telefono_secundario !== undefined
      ? body.telefono_secundario
      : actual?.telefono_secundario,
    'El teléfono secundario'
  );
  if (!telSecRes.ok) return { error: telSecRes.error };
  payload.telefono_secundario = telSecRes.value;

  const rawEmail = body.email !== undefined ? body.email : actual?.email;
  const email = String(rawEmail ?? '').trim().toLowerCase();
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return { error: 'El correo electrónico no tiene un formato válido.' };
  }
  payload.email = email || null;

  const dirRes = textoOpcional(
    body.direccion !== undefined ? body.direccion : actual?.direccion,
    250
  );
  if (!dirRes.ok) return { error: `Dirección: ${dirRes.error}` };
  payload.direccion = dirRes.value;

  const distRes = textoOpcional(
    body.distrito !== undefined ? body.distrito : actual?.distrito,
    120
  );
  if (!distRes.ok) return { error: `Distrito: ${distRes.error}` };
  payload.distrito = distRes.value;

  const rawUbigeo = body.ubigeo !== undefined ? body.ubigeo : actual?.ubigeo;
  const ubigeo = String(rawUbigeo ?? '').trim();
  if (ubigeo && !/^\d{6}$/.test(ubigeo)) {
    return { error: 'El ubigeo debe tener exactamente 6 dígitos.' };
  }
  payload.ubigeo = ubigeo || null;

  const notasRes = textoOpcional(
    body.notas !== undefined ? body.notas : actual?.notas,
    1000
  );
  if (!notasRes.ok) return { error: `Notas: ${notasRes.error}` };
  payload.notas = notasRes.value;

  if (body.activo !== undefined) {
    if (typeof body.activo !== 'boolean') {
      return { error: 'El campo activo debe ser booleano.' };
    }
    payload.activo = body.activo;
  } else if (!esEdicion) {
    payload.activo = true;
  }

  if (esEdicion) {
    payload.actualizado_en = new Date().toISOString();
  }

  return { payload };
}