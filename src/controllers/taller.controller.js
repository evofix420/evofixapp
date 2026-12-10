import { supabase } from '../config/supabase.js';

export const obtenerMiTaller = async (req, res) => {
  try {
    const tallerId = req.user?.taller_id || req.usuario?.taller_id;
    if (!tallerId) {
      return res.status(401).json({ ok: false, mensaje: 'No se encontró el taller en el token' });
    }

    const { data, error } = await supabase
      .from('talleres')
      .select('id, nombre_comercial, ruc, direccion, telefono, logo_url')
      .eq('id', tallerId)
      .single();

    if (error) throw error;

    res.json({ ok: true, taller: data });
  } catch (error) {
    console.error('Error al obtener taller:', error);
    res.status(500).json({ ok: false, mensaje: error.message || 'Error al obtener los datos del taller' });
  }
};

export const actualizarMiTaller = async (req, res) => {
  try {
    const tallerId = req.user?.taller_id || req.usuario?.taller_id;
    if (!tallerId) {
      return res.status(401).json({ ok: false, mensaje: 'No se encontró el taller en el token' });
    }

    const { nombre_comercial, ruc, direccion, telefono, logo_url } = req.body;
    const nombreLimpio = String(nombre_comercial ?? '').trim();

    if (!nombreLimpio) {
      return res.status(400).json({ ok: false, mensaje: 'El nombre comercial es obligatorio' });
    }

    const rucLimpio = String(ruc ?? '').trim() || null;
    const direccionLimpia = String(direccion ?? '').trim() || null;
    const telefonoLimpio = String(telefono ?? '').trim() || null;

    const { data, error } = await supabase
      .from('talleres')
      .update({
        nombre_comercial: nombreLimpio,
        ruc: rucLimpio,
        direccion: direccionLimpia,
        telefono: telefonoLimpio,
        logo_url: logo_url || null
      })
      .eq('id', tallerId)
      .select('id, nombre_comercial, ruc, direccion, telefono, logo_url')
      .single();

    if (error) {
      if (error.code === '23505') {
        return res.status(400).json({ ok: false, mensaje: 'Ese RUC ya está registrado en otro taller' });
      }
      throw error;
    }

    res.json({
      ok: true,
      mensaje: 'Configuración del taller actualizada correctamente',
      taller: data
    });
  } catch (error) {
    console.error('Error al actualizar taller:', error);
    res.status(400).json({
      ok: false,
      mensaje: error.message || 'Error al guardar la configuración del taller'
    });
  }
};