import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { crearPrisma, type DB } from '../src/prisma.js';
import { z } from 'zod';
import { dinero, texto, id } from '../src/utils/http.js';
import { CARPETA_IMAGENES, RUTA_IMAGENES } from '../src/utils/imagenes.js';
//las imagenes ya no son links a internet: es la ruta del archivo guardado en public/imagenes
const imagen = z.string().regex(/^\/api\/imagenes\/(bodegas|vinos)\/[a-z0-9-]+\.jpg$/);
const horario = z.object({
  dia: z.number().int().min(1).max(7),
  tipo: z.enum(['FIJO', 'FLEXIBLE']),
  desde: z.number().int(),
  hasta: z.number().int(),
});
const experiencia = z.object({
  id,
  nombre: texto,
  descripcion: z.string(),
  tipoId: id,
  precioCentavos: dinero,
  duracionMin: z.number().int().positive(),
  horarios: z.array(horario),
});
const vino = z.object({
  id,
  nombre: texto,
  descripcion: z.string(),
  precioCentavos: dinero,
  codigoBarras: id.nullable(),
  tipo: texto,
  perfil: texto,
  imagenUrl: imagen.nullable().optional(),
  cepas: z.array(z.object({ cepaId: id, porcentaje: z.number().int().min(1).max(100).nullable() })).min(1),
});
const catalogo = z.object({
  nota: z.string(),
  tiposExperiencia: z.array(z.object({ id, nombre: texto, gastronomia: z.boolean() })),
  cepas: z.array(z.object({ id, nombre: texto })),
  bodegas: z.array(
    z.object({
      id,
      nombre: texto,
      descripcion: z.string(),
      direccion: texto,
      localidad: texto,
      zona: texto,
      latitud: z.number().min(-90).max(90),
      longitud: z.number().min(-180).max(180),
      sitioWeb: z.string(),
      tipo: texto,
      caracteristicas: z.array(texto),
      fotos: z.array(imagen),
      ratingDemostracion: z.number().min(0).max(5).nullable(),
      recomendada: z.boolean(),
      activa: z.boolean(),
      experiencias: z.array(experiencia),
      vinos: z.array(vino),
    }),
  ),
});
//antes de tocar la base se fija que cada imagen exista en el servidor, asi la base nunca apunta a un archivo que no esta
type ConImagenes = { id: string; fotos: string[]; vinos: { id: string; imagenUrl?: string | null }[] };
export function comprobarImagenes(bodegas: ConImagenes[]) {
  const imagenes = bodegas.flatMap((b) => [
    ...b.fotos.map((ruta) => ({ ruta, de: b.id })),
    ...b.vinos.flatMap((v) => (v.imagenUrl ? [{ ruta: v.imagenUrl, de: v.id }] : [])),
  ]);
  for (const { ruta, de } of imagenes) {
    const archivo = ruta.slice(RUTA_IMAGENES.length + 1);
    if (!existsSync(join(CARPETA_IMAGENES, archivo)))
      throw new Error(`Falta la imagen public/imagenes/${archivo} (${de})`);
  }
}
/** El archivo de datos es la única fuente del catálogo precargado. No crea usuarios ficticios. */
export async function seed(db: DB) {
  const datos = catalogo.parse(
    JSON.parse(readFileSync(new URL('./data/catalogo.json', import.meta.url), 'utf8')),
  );
  comprobarImagenes(datos.bodegas);
  await db.$transaction(
    async (tx) => {
      for (const tipo of datos.tiposExperiencia)
        await tx.tipoExperiencia.upsert({ where: { id: tipo.id }, create: tipo, update: tipo });
      for (const cepa of datos.cepas)
        await tx.cepa.upsert({ where: { id: cepa.id }, create: cepa, update: cepa });
      // Los códigos de barras salen solo del archivo. Se vacían antes de cargarlos para que
      // mover un código de un vino a otro no choque con la restricción UNIQUE.
      await tx.vino.updateMany({ data: { codigoBarras: null } });
      for (const { experiencias, vinos, ...bodega } of datos.bodegas) {
        await tx.bodega.upsert({ where: { id: bodega.id }, create: bodega, update: bodega });
        for (const { horarios, ...exp } of experiencias) {
          const data = { ...exp, bodegaId: bodega.id };
          await tx.experiencia.upsert({ where: { id: exp.id }, create: data, update: data });
          await tx.horarioExperiencia.deleteMany({ where: { experienciaId: exp.id } });
          await tx.horarioExperiencia.createMany({
            data: horarios.map((h) => ({ ...h, experienciaId: exp.id })),
          });
        }
        for (const { cepas, ...vino } of vinos) {
          const data = { ...vino, bodegaId: bodega.id };
          await tx.vino.upsert({ where: { id: vino.id }, create: data, update: data });
          await tx.vinoCepa.deleteMany({ where: { vinoId: vino.id } });
          await tx.vinoCepa.createMany({
            data: cepas.map(({ cepaId, porcentaje }) => ({ vinoId: vino.id, cepaId, porcentaje })),
          });
        }
      }
    },
    { timeout: 30000 },
  );
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const db = crearPrisma();
  try {
    await seed(db);
    console.log('Catálogo de demostración cargado. No se modificaron datos personales.');
  } finally {
    await db.$disconnect();
  }
}
