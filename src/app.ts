import express, { type ErrorRequestHandler } from 'express';
import cors from 'cors';
import { ZodError } from 'zod';
import type { DB } from './prisma.js';
import { ErrorHTTP } from './utils/http.js';
import { CARPETA_IMAGENES, RUTA_IMAGENES, urlsDeImagenes } from './utils/imagenes.js';
import { rutasAuth } from './routes/auth.js';
import { rutasCatalogo } from './routes/catalogo.js';
import { rutasPersonales } from './routes/personales.js';
import { rutasItinerarios } from './routes/rutas.js';
import { rutasCalendarios } from './routes/calendarios.js';

//se configura la app de express con las rutas, middlewares y el manejo de errores. Se exporta para que sea usada en src/index.ts y en tests.
export function crearApp(db: DB) {
  const app = express();
  app.disable('x-powered-by');
  app.use(
    cors({
      origin: (origen, cb) =>
        cb(
          null,
          !origen ||
            (process.env.CORS_ORIGINS ?? 'http://localhost:8081,http://localhost:19006')
              .split(',')
              .includes(origen),
        ),
    }),
  );
  app.use(express.json({ limit: '100kb' })); //Middleware, Agarra el JSON que se recibe por HTTP y lo convierte en req.body
  app.get('/api/health', (_req, res) => res.json({ ok: true }));
  //las imagenes son archivos estaticos: express.static las busca en public/imagenes y si no estan cae al 404 de abajo
  app.use(
    RUTA_IMAGENES,
    express.static(CARPETA_IMAGENES, { maxAge: '7d' }),
    (_req, res) =>
      res.status(404).json({ error: { codigo: 'NO_ENCONTRADO', mensaje: 'Imagen inexistente.' } }),
  );
  app.use('/api', urlsDeImagenes);
  app.use('/api', rutasAuth(db), rutasCatalogo(db), rutasPersonales(db));
  app.use('/api/rutas', rutasItinerarios(db)); //Enruta a rutas.ts
  app.use('/api', rutasCalendarios(db));
  app.use((_req, res) =>
    res.status(404).json({ error: { codigo: 'NO_ENCONTRADO', mensaje: 'Endpoint inexistente.' } }),
  );
  const errores: ErrorRequestHandler = (err, _req, res, _next) => {
    //falla validacion de datos de Zod
    if (err instanceof ZodError) {
      const campos: Record<string, string> = {};
      for (const issue of err.issues) {
        const campo = issue.path.join('.');
        if (campo && !campos[campo]) campos[campo] = issue.message;
      }
      res.status(400).json({
        error: {
          codigo: 'DATOS_INVALIDOS',
          mensaje: err.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '),
          campos,
        },
      });
      return;
    }

    //error de tipo ErrorHTTP, que es un error personalizado segun el error --> ejemplo: token invalido, usuario no encontrado, etc.
    if (err instanceof ErrorHTTP) {
      res
        .status(err.status)
        .json({ error: { codigo: err.codigo, mensaje: err.message, campos: err.campos } });
      return;
    }
    const codigo = err?.code;

    //viola las reglas definidas en schema de la base de datos, por ejemplo, un campo unico ya existe en la base de datos.
    if (codigo === 'P2002') {
      res.status(409).json({ error: { codigo: 'DUPLICADO', mensaje: 'El registro ya existe.' } });
      return;
    }
  
    //prisma no encuentra un registro para completar la operacion, por ejemplo, un delete o update de un registro que no existe.
    if (codigo === 'P2025') {
      res
        .status(404)
        .json({ error: { codigo: 'NO_ENCONTRADO', mensaje: 'No se encontró el registro.' } });
      return;
    }

    //no se respeta FK o constraint de la base de datos, por ejemplo, se intenta borrar un registro que tiene registros relacionados.
    if (codigo === 'P2003' || codigo === 'P2004') {
      res.status(400).json({
        error: {
          codigo: 'INTEGRIDAD',
          mensaje: 'La operación no respeta las relaciones o restricciones.',
        },
      });
      return;
    }

    //falla la transaccion
    if (codigo === 'P2034' || codigo === 'P1008') {
      res.status(409).json({
        error: {
          codigo: 'CONFLICTO_CONCURRENTE',
          mensaje: 'Los datos cambiaron. Volvé a intentar.',
        },
      });
      return;
    }
    if (err instanceof SyntaxError && 'body' in err) {
      res
        .status(400)
        .json({ error: { codigo: 'JSON_INVALIDO', mensaje: 'El cuerpo no es JSON válido.' } });
      return;
    }
    console.error('Error de API:', err);
    res
      .status(500)
      .json({ error: { codigo: 'ERROR_INTERNO', mensaje: 'No se pudo completar la operación.' } });
  };
  app.use(errores);
  return app;
}
