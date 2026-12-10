import { supabase } from '../config/supabase.js';

// 1. Listar clientes del taller con búsqueda opcional
export const listarClientes = async (req, res) => {
  try {
    const tallerId = req.user.taller_id;
    const buscar = (req.query.buscar || '').trim();

    let query = supabase
      .from('clientes')
      .select('*')
      .eq('taller_id', tallerId)
      .neq('numero_documento', '00000000') // Ocultar "CLIENTES VARIOS" del listado
      .order('id', { ascending: false });

    if (buscar) {
      query = query.or(
        `numero_documento.ilike.%${buscar}%,nombres.ilike.%${buscar}%,apellido_paterno.ilike.%${buscar}%,razon_social.ilike.%${buscar}%,telefono.ilike.%${buscar}%`
      );
    }

    const { data, error } = await query.limit(100);
    if (error) throw error;

    res.json({ ok: true, clientes: data });
  } catch (error) {
    res.status(400).json({ ok: false, mensaje: error.message });
  }
};

// 2. Crear cliente
export const crearCliente = async (req, res) => {
  try {
    const tallerId = req.user.taller_id;
    const {
      tipo_doc_codigo = '1',
      numero_documento,
      nombres,
      apellido_paterno,
      apellido_materno,
      razon_social,
      telefono,
      email,
      direccion
    } = req.body;

    if (!numero_documento?.trim()) {
      return res.status(400).json({ ok: false, mensaje: 'El número de documento es obligatorio' });
    }

    const { data, error } = await supabase
      .from('clientes')
      .insert([{
        taller_id: tallerId,
        tipo_doc_codigo,
        numero_documento: numero_documento.trim(),
        nombres: tipo_doc_codigo === '6' ? null : (nombres || '').trim(),
        apellido_paterno: tipo_doc_codigo === '6' ? null : (apellido_paterno || '').trim(),
        apellido_materno: tipo_doc_codigo === '6' ? null : (apellido_materno || '').trim(),
        razon_social: tipo_doc_codigo === '6' ? (razon_social || '').trim() : null,
        telefono: (telefono || '').trim() || null,
        email: (email || '').trim() || null,
        direccion: (direccion || '').trim() || null
      }])
      .select()
      .single();

    if (error) throw error;

    res.status(201).json({ ok: true, mensaje: 'Cliente registrado', cliente: data });
  } catch (error) {
    res.status(400).json({ ok: false, mensaje: error.message });
  }
};

// 3. Actualizar cliente
export const actualizarCliente = async (req, res) => {
  try {
    const tallerId = req.user.taller_id;
    const { id } = req.params;
    const {
      tipo_doc_codigo,
      numero_documento,
      nombres,
      apellido_paterno,
      apellido_materno,
      razon_social,
      telefono,
      email,
      direccion
    } = req.body;

    const { data, error } = await supabase
      .from('clientes')
      .update({
        tipo_doc_codigo,
        numero_documento: numero_documento?.trim(),
        nombres: tipo_doc_codigo === '6' ? null : (nombres || '').trim(),
        apellido_paterno: tipo_doc_codigo === '6' ? null : (apellido_paterno || '').trim(),
        apellido_materno: tipo_doc_codigo === '6' ? null : (apellido_materno || '').trim(),
        razon_social: tipo_doc_codigo === '6' ? (razon_social || '').trim() : null,
        telefono: (telefono || '').trim() || null,
        email: (email || '').trim() || null,
        direccion: (direccion || '').trim() || null
      })
      .eq('id', id)
      .eq('taller_id', tallerId)
      .select()
      .single();

    if (error) throw error;

    res.json({ ok: true, mensaje: 'Cliente actualizado', cliente: data });
  } catch (error) {
    res.status(400).json({ ok: false, mensaje: error.message });
  }
};

// 4. Eliminar cliente (solo si no tiene órdenes ni ventas asociadas)
export const eliminarCliente = async (req, res) => {
  try {
    const tallerId = req.user.taller_id;
    const { id } = req.params;

    const { error } = await supabase
      .from('clientes')
      .delete()
      .eq('id', id)
      .eq('taller_id', tallerId);

    if (error) {
      return res.status(400).json({
        ok: false,
        mensaje: 'No se puede eliminar este cliente porque tiene órdenes o ventas registradas.'
      });
    }

    res.json({ ok: true, mensaje: 'Cliente eliminado' });
  } catch (error) {
    res.status(400).json({ ok: false, mensaje: error.message });
  }
};