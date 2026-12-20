import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import authRoutes from './routes/auth.routes.js';
import ordenesRoutes from './routes/ordenes.routes.js';
import productosRoutes from './routes/productos.routes.js';
import ventasRoutes from './routes/ventas.routes.js';
import consultasRoutes from './routes/consultas.routes.js';
import clientesRoutes from './routes/clientes.routes.js';
import tallerRoutes from './routes/taller.routes.js';

dotenv.config();

const app = express();

// Configuración básica para despliegue detrás de proxy (Render)
app.disable('x-powered-by');
app.set('trust proxy', 1);

const limpiarOrigen = (url = '') => url.trim().replace(/\/+$/, '');

// Soporta una o varias URLs en FRONTEND_URL separadas por comas
const origenesEnv = (process.env.FRONTEND_URL || '')
  .split(',')
  .map(limpiarOrigen)
  .filter(Boolean);

const origenesPermitidos = new Set([
  'http://localhost:4200',
  'https://evofixapp-ui.vercel.app',
  ...origenesEnv
]);

// Previews de Vercel de tus despliegues de evofixapp (scope evofix)
const regexPreviewVercel = /^https:\/\/evofixapp-[a-z0-9-]+-evofix\.vercel\.app$/;

app.use(cors({
  origin: (origin, callback) => {
    // Permite herramientas sin Origin (Postman, curl, app móvil)
    if (!origin) {
      return callback(null, true);
    }

    const origenLimpio = limpiarOrigen(origin);

    if (origenesPermitidos.has(origenLimpio) || regexPreviewVercel.test(origenLimpio)) {
      return callback(null, true);
    }

    // Evita lanzar Error (que Express convierte en 500 HTML en OPTIONS)
    return callback(null, false);
  },
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization'],
  credentials: true
}));

app.use(express.json({ limit: '5mb' }));
app.use(express.urlencoded({ extended: true, limit: '5mb' }));

// Endpoints de estado
app.get('/', (req, res) => {
  res.json({
    ok: true,
    servicio: 'API EvoFix - Servicio Técnico Multiplataforma',
    health: '/api/health'
  });
});

app.get('/api/health', (req, res) => {
  res.json({
    ok: true,
    servicio: 'API Servicio Técnico Multiplataforma',
    fecha: new Date()
  });
});

// Rutas de la API
app.use('/api/auth', authRoutes);
app.use('/api/ordenes', ordenesRoutes);
app.use('/api/productos', productosRoutes);
app.use('/api/ventas', ventasRoutes);
app.use('/api/consultas', consultasRoutes);
app.use('/api/clientes', clientesRoutes);
app.use('/api/taller', tallerRoutes);

// Manejo de rutas no encontradas (404 siempre en JSON)
app.use((req, res) => {
  res.status(404).json({
    ok: false,
    mensaje: `Ruta no encontrada: ${req.method} ${req.originalUrl}`
  });
});

// Manejador global de errores en JSON (evita respuestas HTML por defecto)
app.use((err, req, res, next) => {
  if (err?.type === 'entity.parse.failed' || (err instanceof SyntaxError && err.status === 400 && 'body' in err)) {
    return res.status(400).json({
      ok: false,
      mensaje: 'El cuerpo JSON enviado no es válido'
    });
  }

  console.error('Error no controlado:', err);
  const status = err.status || err.statusCode || 500;
  res.status(status).json({
    ok: false,
    mensaje: status >= 500 ? 'Error interno del servidor' : (err.message || 'Error en la solicitud')
  });
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, '0.0.0.0', () => {
  console.log(`Servidor corriendo en puerto ${PORT}`);
});