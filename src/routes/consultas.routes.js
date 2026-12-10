import { Router } from 'express';
import { consultarDocumento } from '../controllers/consultas.controller.js';
import { verificarToken } from '../middlewares/auth.middleware.js';

const router = Router();
router.use(verificarToken);
router.get('/documento/:numero', consultarDocumento);

export default router;