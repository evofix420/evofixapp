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

const origenesPermitidos = [
  'http://localhost:4200',
  process.env.FRONTEND_URL
].filter(Boolean);

app.use(cors({
  origin: (origin, callback) => {
    if (!origin || !process.env.FRONTEND_URL || origenesPermitidos.includes(origin)) {
      return callback(null, true);
    }
    return callback(new Error('Origen no permitido por CORS'));
  },
  credentials: true
}));

app.use(express.json({ limit: '5mb' }));
app.use(express.urlencoded({ extended: true, limit: '5mb' }));

app.get('/api/health', (req, res) => {
  res.json({ ok: true, servicio: 'API Servicio Técnico Multiplataforma', fecha: new Date() });
});

app.use('/api/auth', authRoutes);
app.use('/api/ordenes', ordenesRoutes);
app.use('/api/productos', productosRoutes);
app.use('/api/ventas', ventasRoutes);
app.use('/api/consultas', consultasRoutes);
app.use('/api/clientes', clientesRoutes);
app.use('/api/taller', tallerRoutes);

const PORT = process.env.PORT || 3000;
app.listen(PORT, '0.0.0.0', () => {
  console.log(`Servidor corriendo en puerto ${PORT}`);
});