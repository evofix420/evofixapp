import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { supabase } from '../config/supabase.js';

// Registro inicial de Taller + Usuario Admin
export const registrarTallerYAdmin = async (req, res) => {
  try {
    const {
      ruc,
      razon_social,
      nombre_comercial,
      direccion,
      telefono_taller,
      numero_documento,
      nombres,
      apellido_paterno,
      apellido_materno,
      email,
      password
    } = req.body;

    // 1. Obtener ID del rol 'admin'
    const { data: rolData, error: rolError } = await supabase
      .from('roles')
      .select('id')
      .eq('nombre', 'admin')
      .single();

    if (rolError) throw rolError;

    // 2. Crear el Taller
    const { data: taller, error: tallerError } = await supabase
      .from('talleres')
      .insert([{
        ruc,
        razon_social,
        nombre_comercial,
        direccion,
        telefono: telefono_taller
      }])
      .select()
      .single();

    if (tallerError) throw tallerError;

    // 3. Crear series por defecto para Perú (Nota de Venta y Boleta)
    await supabase.from('series_comprobantes').insert([
      { taller_id: taller.id, tipo_comprobante: '00', serie: 'NV01', correlativo_actual: 0 },
      { taller_id: taller.id, tipo_comprobante: '03', serie: 'B001', correlativo_actual: 0 }
    ]);

    // 4. Encriptar contraseña y crear Usuario Admin
    const salt = await bcrypt.genSalt(10);
    const password_hash = await bcrypt.hash(password, salt);

    const { data: usuario, error: userError } = await supabase
      .from('usuarios')
      .insert([{
        taller_id: taller.id,
        rol_id: rolData.id,
        tipo_doc_codigo: '1',
        numero_documento,
        nombres,
        apellido_paterno,
        apellido_materno,
        email: email.toLowerCase().trim(),
        password_hash
      }])
      .select('id, nombres, apellido_paterno, apellido_materno, email, taller_id')
      .single();

    if (userError) throw userError;

    res.status(201).json({
      ok: true,
      mensaje: 'Taller y administrador registrados correctamente',
      taller,
      usuario
    });
  } catch (error) {
    res.status(400).json({ ok: false, mensaje: error.message });
  }
};

// Inicio de Sesión (Login JWT)
export const login = async (req, res) => {
  try {
    const { email, password } = req.body;

    const { data: usuario, error } = await supabase
      .from('usuarios')
      .select(`
        id,
        taller_id,
        nombres,
        apellido_paterno,
        apellido_materno,
        email,
        password_hash,
        activo,
        roles ( nombre ),
        talleres ( nombre_comercial, ruc, logo_url, activo )
      `)
      .eq('email', email.toLowerCase().trim())
      .single();

    if (error || !usuario) {
      return res.status(401).json({ ok: false, mensaje: 'Credenciales incorrectas' });
    }

    if (!usuario.activo || (usuario.talleres && !usuario.talleres.activo)) {
      return res.status(403).json({ ok: false, mensaje: 'Usuario o taller suspendido' });
    }

    const passwordValido = await bcrypt.compare(password, usuario.password_hash);
    if (!passwordValido) {
      return res.status(401).json({ ok: false, mensaje: 'Credenciales incorrectas' });
    }

    const nombreCompleto = `${usuario.nombres} ${usuario.apellido_paterno} ${usuario.apellido_materno}`;
    const rolNombre = usuario.roles.nombre;

    const payload = {
      id: usuario.id,
      taller_id: usuario.taller_id,
      rol: rolNombre,
      nombre_completo: nombreCompleto
    };

    const token = jwt.sign(payload, process.env.JWT_SECRET, {
      expiresIn: process.env.JWT_EXPIRES_IN || '12h'
    });

    res.json({
      ok: true,
      token,
      usuario: {
        id: usuario.id,
        taller_id: usuario.taller_id,
        nombre_completo: nombreCompleto,
        email: usuario.email,
        rol: rolNombre,
        taller: usuario.talleres
      }
    });
  } catch (error) {
    res.status(500).json({ ok: false, mensaje: 'Error interno al iniciar sesión', detalle: error.message });
  }
};

// Obtener perfil del usuario autenticado
export const perfil = async (req, res) => {
  res.json({ ok: true, usuario: req.user });
};

// Cambiar contraseña del usuario autenticado
export const cambiarPassword = async (req, res) => {
  try {
    const { password_actual, password_nueva, confirmar_password } = req.body || {};

    if (!password_actual || !password_nueva) {
      return res.status(400).json({
        ok: false,
        mensaje: 'Debes ingresar tu contraseña actual y la nueva contraseña'
      });
    }

    if (typeof password_actual !== 'string' || typeof password_nueva !== 'string') {
      return res.status(400).json({
        ok: false,
        mensaje: 'Formato de contraseña inválido'
      });
    }

    if (password_nueva.trim().length < 6) {
      return res.status(400).json({
        ok: false,
        mensaje: 'La nueva contraseña debe tener al menos 6 caracteres'
      });
    }

    if (confirmar_password !== undefined && password_nueva !== confirmar_password) {
      return res.status(400).json({
        ok: false,
        mensaje: 'La confirmación no coincide con la nueva contraseña'
      });
    }

    if (password_actual === password_nueva) {
      return res.status(400).json({
        ok: false,
        mensaje: 'La nueva contraseña debe ser diferente a la actual'
      });
    }

    const { data: usuario, error: findError } = await supabase
      .from('usuarios')
      .select('id, password_hash, activo')
      .eq('id', req.user.id)
      .single();

    if (findError || !usuario) {
      return res.status(404).json({
        ok: false,
        mensaje: 'Usuario no encontrado'
      });
    }

    if (!usuario.activo) {
      return res.status(403).json({
        ok: false,
        mensaje: 'Usuario suspendido'
      });
    }

    const passwordValido = await bcrypt.compare(password_actual, usuario.password_hash);
    if (!passwordValido) {
      return res.status(400).json({
        ok: false,
        mensaje: 'La contraseña actual es incorrecta'
      });
    }

    const salt = await bcrypt.genSalt(10);
    const password_hash = await bcrypt.hash(password_nueva, salt);

    const { error: updateError } = await supabase
      .from('usuarios')
      .update({ password_hash })
      .eq('id', req.user.id);

    if (updateError) {
      throw updateError;
    }

    res.json({
      ok: true,
      mensaje: 'Contraseña actualizada correctamente'
    });
  } catch (error) {
    res.status(500).json({
      ok: false,
      mensaje: 'Error interno al cambiar la contraseña',
      detalle: error.message
    });
  }
};