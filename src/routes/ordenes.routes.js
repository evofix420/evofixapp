import { Router } from 'express';
import {
  crearOrden,
  listarOrdenes,
  actualizarEstadoOrden,
  consultarOrdenPublica,
  eliminarOrden
} from '../controllers/ordenes.controller.js';
import { verificarToken } from '../middlewares/auth.middleware.js';
import { uploadFotos } from '../middlewares/upload.middleware.js';

const router = Router();

// Ruta pública para cuando el cliente escanea su QR (no requiere login)
router.get('/publico/:codigo_tracking', consultarOrdenPublica);

// Rutas protegidas del taller
router.post('/', verificarToken, uploadFotos.array('fotos', 5), crearOrden);
router.get('/', verificarToken, listarOrdenes);
router.put('/:id/estado', verificarToken, uploadFotos.array('fotos', 5), actualizarEstadoOrden);
router.delete('/:id', verificarToken, eliminarOrden);

export default router;