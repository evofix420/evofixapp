import jwt from 'jsonwebtoken';

export const verificarToken = (req, res, next) => {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];

  if (!token) {
    return res.status(401).json({ ok: false, mensaje: 'Token no proporcionado' });
  }

  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    req.user = decoded; // { id, taller_id, rol, nombre_completo }
    next();
  } catch (error) {
    return res.status(403).json({ ok: false, mensaje: 'Token inválido o expirado' });
  }
};

export const permitirRoles = (...rolesPermitidos) => {
  const permitidos = rolesPermitidos.map(r => String(r).toLowerCase());
  return (req, res, next) => {
    const rolUsuario = String(req.user?.rol || '').toLowerCase();
    if (!req.user || !permitidos.includes(rolUsuario)) {
      return res.status(403).json({
        ok: false,
        mensaje: 'No tienes permisos para realizar esta acción'
      });
    }
    next();
  };
};