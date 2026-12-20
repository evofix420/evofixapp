import bcrypt from 'bcryptjs';
import { supabase } from '../config/supabase.js';

function obtenerUsuarioAuth(req) {
  return req.user || req.usuario || {};
}

function esAdminOTaller(rol) {
  const r = String(rol || '').toLowerCase();
  return r === 'admin' || r === 'super_admin';
}

function esSuperAdmin(rol) {
  return String(rol || '').toLowerCase() === 'super_admin';
}

// =========================================================
// 1. DATOS DEL TALLER ACTUAL
// =========================================================

export const obtenerMiTaller = async (req, res) => {
  try {
    const user = obtenerUsuarioAuth(req);
    const tallerId = user.taller_id;
    if (!tallerId) {
      return res.status(401).json({ ok: false, mensaje: 'No se encontró el taller en el token' });
    }

    const { data, error } = await supabase
      .from('talleres')
      .select('id, nombre_comercial, razon_social, ruc, direccion, telefono, logo_url, activo')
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
    const user = obtenerUsuarioAuth(req);
    const tallerId = user.taller_id;
    if (!tallerId) {
      return res.status(401).json({ ok: false, mensaje: 'No se encontró el taller en el token' });
    }

    if (!esAdminOTaller(user.rol)) {
      return res.status(403).json({ ok: false, mensaje: 'Solo el administrador puede modificar el taller' });
    }

    const { nombre_comercial, ruc, direccion, telefono, logo_url } = req.body || {};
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

// =========================================================
// 2. EQUIPO DEL TALLER (TÉCNICOS Y CAJEROS)
// =========================================================

export const listarEquipoTaller = async (req, res) => {
  try {
    const user = obtenerUsuarioAuth(req);
    if (!user.taller_id) {
      return res.status(401).json({ ok: false, mensaje: 'Sesión inválida' });
    }
    if (!esAdminOTaller(user.rol)) {
      return res.status(403).json({ ok: false, mensaje: 'Acceso denegado' });
    }

    const { data, error } = await supabase
      .from('usuarios')
      .select(`
        id,
        taller_id,
        numero_documento,
        nombres,
        apellido_paterno,
        apellido_materno,
        email,
        activo,
        roles ( id, nombre )
      `)
      .eq('taller_id', user.taller_id)
      .order('id', { ascending: true });

    if (error) throw error;

    const equipo = (data || []).map(u => ({
      id: u.id,
      numero_documento: u.numero_documento || '',
      nombres: u.nombres || '',
      apellido_paterno: u.apellido_paterno || '',
      apellido_materno: u.apellido_materno || '',
      nombre_completo: [u.nombres, u.apellido_paterno, u.apellido_materno].filter(Boolean).join(' ').trim(),
      email: u.email,
      activo: Boolean(u.activo),
      rol: u.roles?.nombre || 'tecnico'
    }));

    res.json({ ok: true, equipo });
  } catch (error) {
    res.status(500).json({ ok: false, mensaje: error.message || 'Error al listar el equipo' });
  }
};

export const crearUsuarioEquipo = async (req, res) => {
  try {
    const user = obtenerUsuarioAuth(req);
    if (!user.taller_id || !esAdminOTaller(user.rol)) {
      return res.status(403).json({ ok: false, mensaje: 'No tienes permisos para agregar personal' });
    }

    const {
      nombres,
      apellido_paterno = '',
      apellido_materno = '',
      numero_documento = '',
      email,
      password,
      rol = 'tecnico'
    } = req.body || {};

    const rolLimpio = String(rol || '').toLowerCase().trim();
    if (!['tecnico', 'cajero'].includes(rolLimpio)) {
      return res.status(400).json({ ok: false, mensaje: 'El rol debe ser tecnico o cajero' });
    }

    const nombresLimpio = String(nombres || '').trim();
    const emailLimpio = String(email || '').toLowerCase().trim();
    const passLimpio = String(password || '').trim();

    if (!nombresLimpio || !emailLimpio || passLimpio.length < 6) {
      return res.status(400).json({
        ok: false,
        mensaje: 'Nombre, correo y contraseña (mínimo 6 caracteres) son obligatorios'
      });
    }

    const { data: rolData, error: rolErr } = await supabase
      .from('roles')
      .select('id, nombre')
      .ilike('nombre', rolLimpio)
      .single();

    if (rolErr || !rolData) {
      return res.status(400).json({
        ok: false,
        mensaje: `El rol "${rolLimpio}" no existe en la base de datos. Ejecuta el SQL de roles primero.`
      });
    }

    const salt = await bcrypt.genSalt(10);
    const password_hash = await bcrypt.hash(passLimpio, salt);

    const { data: creado, error: insertErr } = await supabase
      .from('usuarios')
      .insert([{
        taller_id: user.taller_id,
        rol_id: rolData.id,
        tipo_doc_codigo: '1',
        numero_documento: String(numero_documento || '').trim() || '00000000',
        nombres: nombresLimpio,
        apellido_paterno: String(apellido_paterno || '').trim(),
        apellido_materno: String(apellido_materno || '').trim(),
        email: emailLimpio,
        password_hash,
        activo: true
      }])
      .select('id, nombres, apellido_paterno, apellido_materno, email, activo')
      .single();

    if (insertErr) {
      if (insertErr.code === '23505') {
        return res.status(400).json({ ok: false, mensaje: 'Ese correo electrónico ya está registrado' });
      }
      throw insertErr;
    }

    res.status(201).json({
      ok: true,
      mensaje: `${rolLimpio === 'cajero' ? 'Cajero' : 'Técnico'} registrado correctamente`,
      usuario: {
        ...creado,
        rol: rolLimpio
      }
    });
  } catch (error) {
    res.status(400).json({ ok: false, mensaje: error.message || 'Error al crear usuario' });
  }
};

export const actualizarUsuarioEquipo = async (req, res) => {
  try {
    const user = obtenerUsuarioAuth(req);
    const { id } = req.params;

    if (!user.taller_id || !esAdminOTaller(user.rol)) {
      return res.status(403).json({ ok: false, mensaje: 'No tienes permisos para modificar personal' });
    }

    if (Number(id) === Number(user.id)) {
      return res.status(400).json({
        ok: false,
        mensaje: 'No puedes modificar tu propia cuenta aquí; usa "Cambiar contraseña" para tu clave'
      });
    }

    // Verificar que el usuario pertenezca al mismo taller y respetar jerarquía de roles
    const { data: usuarioObjetivo, error: findErr } = await supabase
      .from('usuarios')
      .select('id, taller_id, roles ( nombre )')
      .eq('id', id)
      .eq('taller_id', user.taller_id)
      .single();

    if (findErr || !usuarioObjetivo) {
      return res.status(404).json({ ok: false, mensaje: 'Usuario no encontrado en tu taller' });
    }

    const rolObjetivo = String(usuarioObjetivo.roles?.nombre || '').toLowerCase();
    if (['admin', 'super_admin'].includes(rolObjetivo) && !esSuperAdmin(user.rol)) {
      return res.status(403).json({
        ok: false,
        mensaje: 'No tienes permisos para modificar la cuenta de otro administrador'
      });
    }

    const { activo, rol, nueva_password } = req.body || {};
    const updates = {};

    if (activo !== undefined) {
      updates.activo = Boolean(activo);
    }

    if (rol !== undefined) {
      const rolLimpio = String(rol).toLowerCase().trim();
      if (!['tecnico', 'cajero'].includes(rolLimpio)) {
        return res.status(400).json({ ok: false, mensaje: 'Rol inválido' });
      }
      const { data: rolData, error: rolErr } = await supabase
        .from('roles')
        .select('id')
        .ilike('nombre', rolLimpio)
        .single();

      if (rolErr || !rolData) {
        return res.status(400).json({ ok: false, mensaje: `El rol "${rolLimpio}" no existe` });
      }
      updates.rol_id = rolData.id;
    }

    if (nueva_password !== undefined && nueva_password !== null && String(nueva_password) !== '') {
      const passLimpia = String(nueva_password).trim();
      if (passLimpia.length < 6) {
        return res.status(400).json({
          ok: false,
          mensaje: 'La nueva contraseña debe tener al menos 6 caracteres'
        });
      }
      const salt = await bcrypt.genSalt(10);
      updates.password_hash = await bcrypt.hash(passLimpia, salt);
    }

    if (Object.keys(updates).length === 0) {
      return res.status(400).json({ ok: false, mensaje: 'No se enviaron cambios válidos para actualizar' });
    }

    const { data, error } = await supabase
      .from('usuarios')
      .update(updates)
      .eq('id', id)
      .eq('taller_id', user.taller_id)
      .select('id, nombres, email, activo')
      .single();

    if (error) throw error;

    res.json({
      ok: true,
      mensaje: updates.password_hash
        ? 'Contraseña y datos del usuario actualizados correctamente'
        : 'Usuario actualizado correctamente',
      usuario: data
    });
  } catch (error) {
    res.status(400).json({ ok: false, mensaje: error.message || 'Error al actualizar usuario' });
  }
};

// =========================================================
// 3. PANEL SUPER ADMIN (GESTIÓN MULTI-TALLER SAAS)
// =========================================================

export const listarTalleresSuperAdmin = async (req, res) => {
  try {
    const user = obtenerUsuarioAuth(req);
    if (!esSuperAdmin(user.rol)) {
      return res.status(403).json({ ok: false, mensaje: 'Acceso exclusivo para Super Admin' });
    }

    const { data: talleres, error } = await supabase
      .from('talleres')
      .select(`
        id,
        nombre_comercial,
        razon_social,
        ruc,
        direccion,
        telefono,
        logo_url,
        activo,
        usuarios (
          id,
          nombres,
          apellido_paterno,
          email,
          activo,
          roles ( nombre )
        ),
        ordenes_servicio ( count ),
        comprobantes_venta ( count )
      `)
      .order('id', { ascending: true });

    if (error) throw error;

    const lista = (talleres || []).map(t => {
      const adminUser = (t.usuarios || []).find(u =>
        ['admin', 'super_admin'].includes(String(u.roles?.nombre || '').toLowerCase())
      ) || t.usuarios?.[0] || null;

      return {
        id: t.id,
        nombre_comercial: t.nombre_comercial,
        razon_social: t.razon_social,
        ruc: t.ruc,
        direccion: t.direccion,
        telefono: t.telefono,
        logo_url: t.logo_url,
        activo: Boolean(t.activo),
        total_usuarios: (t.usuarios || []).length,
        total_ordenes: t.ordenes_servicio?.[0]?.count ?? 0,
        total_ventas: t.comprobantes_venta?.[0]?.count ?? 0,
        admin: adminUser
          ? {
              id: adminUser.id,
              nombre: [adminUser.nombres, adminUser.apellido_paterno].filter(Boolean).join(' '),
              email: adminUser.email
            }
          : null
      };
    });

    res.json({ ok: true, talleres: lista });
  } catch (error) {
    res.status(500).json({ ok: false, mensaje: error.message || 'Error al listar talleres' });
  }
};

export const crearTallerSuperAdmin = async (req, res) => {
  try {
    const user = obtenerUsuarioAuth(req);
    if (!esSuperAdmin(user.rol)) {
      return res.status(403).json({ ok: false, mensaje: 'Acceso exclusivo para Super Admin' });
    }

    const {
      nombre_comercial,
      razon_social = '',
      ruc = '',
      direccion = '',
      telefono = '',
      admin_nombres,
      admin_apellidos = '',
      admin_dni = '00000000',
      admin_email,
      admin_password
    } = req.body || {};

    if (!String(nombre_comercial || '').trim() || !String(admin_nombres || '').trim() || !String(admin_email || '').trim() || String(admin_password || '').trim().length < 6) {
      return res.status(400).json({
        ok: false,
        mensaje: 'Nombre del taller, nombre del dueño, correo y contraseña (mín. 6 caracteres) son obligatorios'
      });
    }

    const { data: rolAdmin, error: rolErr } = await supabase
      .from('roles')
      .select('id')
      .ilike('nombre', 'admin')
      .single();

    if (rolErr || !rolAdmin) throw new Error('No se encontró el rol admin en la tabla roles');

    const { data: nuevoTaller, error: tallerErr } = await supabase
      .from('talleres')
      .insert([{
        nombre_comercial: String(nombre_comercial).trim(),
        razon_social: String(razon_social || nombre_comercial).trim(),
        ruc: String(ruc || '').trim() || null,
        direccion: String(direccion || '').trim() || null,
        telefono: String(telefono || '').trim() || null,
        activo: true
      }])
      .select()
      .single();

    if (tallerErr) {
      if (tallerErr.code === '23505') {
        return res.status(400).json({ ok: false, mensaje: 'Ese RUC ya pertenece a otro taller' });
      }
      throw tallerErr;
    }

    await supabase.from('series_comprobantes').insert([
      { taller_id: nuevoTaller.id, tipo_comprobante: '00', serie: 'NV01', correlativo_actual: 0, activo: true },
      { taller_id: nuevoTaller.id, tipo_comprobante: '03', serie: 'B001', correlativo_actual: 0, activo: true },
      { taller_id: nuevoTaller.id, tipo_comprobante: '01', serie: 'F001', correlativo_actual: 0, activo: true }
    ]);

    const salt = await bcrypt.genSalt(10);
    const password_hash = await bcrypt.hash(String(admin_password).trim(), salt);

    const { error: userErr } = await supabase
      .from('usuarios')
      .insert([{
        taller_id: nuevoTaller.id,
        rol_id: rolAdmin.id,
        tipo_doc_codigo: '1',
        numero_documento: String(admin_dni || '00000000').trim(),
        nombres: String(admin_nombres).trim(),
        apellido_paterno: String(admin_apellidos || '').trim(),
        apellido_materno: '',
        email: String(admin_email).toLowerCase().trim(),
        password_hash,
        activo: true
      }]);

    if (userErr) {
      await supabase.from('talleres').delete().eq('id', nuevoTaller.id);
      if (userErr.code === '23505') {
        return res.status(400).json({ ok: false, mensaje: 'El correo del administrador ya está registrado' });
      }
      throw userErr;
    }

    res.status(201).json({
      ok: true,
      mensaje: `Taller "${nuevoTaller.nombre_comercial}" creado con sus series y administrador`,
      taller: nuevoTaller
    });
  } catch (error) {
    res.status(400).json({ ok: false, mensaje: error.message || 'Error al crear taller' });
  }
};

export const actualizarTallerSuperAdmin = async (req, res) => {
  try {
    const user = obtenerUsuarioAuth(req);
    if (!esSuperAdmin(user.rol)) {
      return res.status(403).json({ ok: false, mensaje: 'Acceso exclusivo para Super Admin' });
    }

    const { id } = req.params;
    const { activo, nueva_password_admin, admin_id } = req.body || {};
    const tienePass =
      nueva_password_admin !== undefined &&
      nueva_password_admin !== null &&
      String(nueva_password_admin) !== '';

    if (activo === undefined && !tienePass) {
      return res.status(400).json({ ok: false, mensaje: 'No se enviaron cambios para actualizar' });
    }

    if (Number(id) === Number(user.taller_id) && activo === false) {
      return res.status(400).json({ ok: false, mensaje: 'No puedes suspender tu propio taller principal' });
    }

    // Validar contraseña y existencia del administrador antes de aplicar cambios
    if (tienePass) {
      const passLimpia = String(nueva_password_admin).trim();
      if (passLimpia.length < 6) {
        return res.status(400).json({
          ok: false,
          mensaje: 'La nueva contraseña del administrador debe tener al menos 6 caracteres'
        });
      }
      if (!admin_id) {
        return res.status(400).json({
          ok: false,
          mensaje: 'Falta el ID del administrador para cambiar su contraseña'
        });
      }

      const { data: adminObjetivo, error: adminErr } = await supabase
        .from('usuarios')
        .select('id')
        .eq('id', admin_id)
        .eq('taller_id', id)
        .single();

      if (adminErr || !adminObjetivo) {
        return res.status(404).json({ ok: false, mensaje: 'Administrador no encontrado en ese taller' });
      }

      const salt = await bcrypt.genSalt(10);
      const password_hash = await bcrypt.hash(passLimpia, salt);

      const { error: passErr } = await supabase
        .from('usuarios')
        .update({ password_hash })
        .eq('id', admin_id)
        .eq('taller_id', id);

      if (passErr) throw passErr;
    }

    if (activo !== undefined) {
      const { data: tallerAct, error } = await supabase
        .from('talleres')
        .update({ activo: Boolean(activo) })
        .eq('id', id)
        .select('id')
        .single();

      if (error || !tallerAct) {
        return res.status(404).json({ ok: false, mensaje: 'Taller no encontrado' });
      }
    }

    res.json({
      ok: true,
      mensaje: tienePass
        ? 'Contraseña del administrador y estado del taller actualizados'
        : 'Taller actualizado correctamente'
    });
  } catch (error) {
    res.status(400).json({ ok: false, mensaje: error.message || 'Error al actualizar taller' });
  }
};