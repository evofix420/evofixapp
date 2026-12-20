import { Router } from 'express';
import {
  registrarTallerYAdmin,
  login,
  perfil,
  cambiarPassword
} from '../controllers/auth.controller.js';
import { verificarToken } from '../middlewares/auth.middleware.js';

const router = Router();

router.post('/registro-taller', registrarTallerYAdmin);
router.post('/login', login);
router.get('/perfil', verificarToken, perfil);
router.put('/cambiar-password', verificarToken, cambiarPassword);

export default router;