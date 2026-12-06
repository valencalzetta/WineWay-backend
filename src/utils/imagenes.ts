//las imagenes del catalogo se guardan en el servidor (public/imagenes) y en la base solo queda su ruta relativa
import { resolve } from 'node:path';
import type { RequestHandler } from 'express';

export const RUTA_IMAGENES = '/api/imagenes';
export const CARPETA_IMAGENES = resolve('public/imagenes');

//recorre la respuesta y a cada ruta de imagen le pega adelante el host. Las fechas se dejan igual porque JSON las convierte solo
function conHost(valor: unknown, host: string): unknown {
  if (typeof valor === 'string') return valor.startsWith(`${RUTA_IMAGENES}/`) ? host + valor : valor;
  if (Array.isArray(valor)) return valor.map((v) => conHost(v, host));
  if (valor && typeof valor === 'object' && !(valor instanceof Date))
    return Object.fromEntries(Object.entries(valor).map(([k, v]) => [k, conHost(v, host)]));
  return valor;
}

//middleware: unico lugar donde se arma la URL completa de las imagenes. Usa el host con el que llego el pedido
//(el mismo de EXPO_PUBLIC_API_URL en la app), asi si cambia la IP no hay que tocar nada en el backend
export const urlsDeImagenes: RequestHandler = (req, res, next) => {
  const json = res.json.bind(res);
  res.json = (cuerpo) => json(conHost(cuerpo, `${req.protocol}://${req.get('host')}`));
  next();
};
