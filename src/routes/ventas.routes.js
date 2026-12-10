import { Router } from 'express';
import {
  emitirTicketVenta,
  obtenerTicketPorId,
  consultarTicketPorQR,
  consultarTicketPublico,
  listarSeries,
  crearSerie,
  actualizarSerie,
  inicializarSeriesDefecto,
  obtenerEstadisticasDashboard,
  listarHistorialVentas
} from '../controllers/ventas.controller.js';
import { verificarToken } from '../middlewares/auth.middleware.js';

const router = Router();

// Rutas públicas (sin token)
router.post('/publico/consultar', consultarTicketPublico);
router.get('/publico/:codigo', consultarTicketPublico);

// Rutas protegidas del taller
router.use(verificarToken);

// Estadísticas e historial de ventas (deben ir ANTES de /:id)
router.get('/estadisticas', obtenerEstadisticasDashboard);
router.get('/historial', listarHistorialVentas);

// Gestión de series de comprobantes
router.get('/series', listarSeries);
router.post('/series', crearSerie);
router.post('/series/inicializar', inicializarSeriesDefecto);
router.put('/series/:id', actualizarSerie);

// Ventas y consulta interna QR
router.post('/', emitirTicketVenta);
router.post('/consultar-qr', consultarTicketPorQR);
router.get('/:id', obtenerTicketPorId);

export default router;