import { Router } from 'express';
import {
  obtenerMiTaller,
  actualizarMiTaller
} from '../controllers/taller.controller.js';
import { verificarToken } from '../middlewares/auth.middleware.js';

const router = Router();

// Todas las rutas requieren sesión iniciada
router.use(verificarToken);

// Obtener configuración del taller actual
router.get('/', obtenerMiTaller);
router.get('/mi-taller', obtenerMiTaller);

// Actualizar configuración del taller actual
router.put('/', actualizarMiTaller);
router.patch('/', actualizarMiTaller);
router.put('/mi-taller', actualizarMiTaller);
router.patch('/mi-taller', actualizarMiTaller);

export default router;