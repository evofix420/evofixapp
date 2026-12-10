import { Router } from 'express';
import {
  obtenerMiTaller,
  actualizarMiTaller,
  listarEquipoTaller,
  crearUsuarioEquipo,
  actualizarUsuarioEquipo,
  listarTalleresSuperAdmin,
  crearTallerSuperAdmin,
  actualizarTallerSuperAdmin
} from '../controllers/taller.controller.js';
import { verificarToken, permitirRoles } from '../middlewares/auth.middleware.js';

const router = Router();

// Todas las rutas requieren sesión iniciada
router.use(verificarToken);

// =========================================================
// 1. CONFIGURACIÓN DEL TALLER ACTUAL
// =========================================================
router.get('/', obtenerMiTaller);
router.get('/mi-taller', obtenerMiTaller);

router.put('/', permitirRoles('admin', 'super_admin'), actualizarMiTaller);
router.patch('/', permitirRoles('admin', 'super_admin'), actualizarMiTaller);
router.put('/mi-taller', permitirRoles('admin', 'super_admin'), actualizarMiTaller);
router.patch('/mi-taller', permitirRoles('admin', 'super_admin'), actualizarMiTaller);

// =========================================================
// 2. EQUIPO DEL TALLER (TÉCNICOS Y CAJEROS - ADMIN)
// =========================================================
router.get('/equipo', permitirRoles('admin', 'super_admin'), listarEquipoTaller);
router.post('/equipo', permitirRoles('admin', 'super_admin'), crearUsuarioEquipo);
router.put('/equipo/:id', permitirRoles('admin', 'super_admin'), actualizarUsuarioEquipo);
router.patch('/equipo/:id', permitirRoles('admin', 'super_admin'), actualizarUsuarioEquipo);

// =========================================================
// 3. PANEL SUPER ADMIN (GESTIÓN MULTI-TALLER)
// =========================================================
router.get('/super-admin/talleres', permitirRoles('super_admin'), listarTalleresSuperAdmin);
router.post('/super-admin/talleres', permitirRoles('super_admin'), crearTallerSuperAdmin);
router.put('/super-admin/talleres/:id', permitirRoles('super_admin'), actualizarTallerSuperAdmin);
router.patch('/super-admin/talleres/:id', permitirRoles('super_admin'), actualizarTallerSuperAdmin);

export default router;